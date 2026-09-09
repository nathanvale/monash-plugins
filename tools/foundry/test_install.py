"""Public-process tests for the Terra Monash Foundry installer.

These tests exercise install.py as a real process. Their expected values are
test-owned literals and filesystem observations; they do not import the
installer implementation.

Run:
    python3 -m unittest discover -s tools/foundry -p 'test_install.py' -v
"""

from __future__ import annotations

import ast
import hashlib
import json
import os
from pathlib import Path
import shlex
import shutil
import subprocess
import sys
import tempfile
import textwrap
import unittest


INSTALLER = Path(__file__).resolve().with_name("install.py")
SOURCE_DIR = INSTALLER.parent
REPO_ROOT = SOURCE_DIR.parent.parent

# Independent oracle. Do not import these vocabularies from install.py.
EXPECTED_SOURCE_FILES = ("foundry", "monash-foundry", "config.json", "codex-models.json",
                         "CODEX-CATALOG-LICENSE", "CODEX-CATALOG-NOTICE")
EXPECTED_COMMANDS = ("foundry", "monash-foundry")

BASELINE_TEXT = textwrap.dedent(
    """
    # Test-owned Herdr baseline.
    theme = "terra-dark"
    prefix = "ctrl+g"

    [[keys.command]]
    key = "prefix+g"
    type = "pane"
    command = "echo existing-pane"
    description = "Existing pane"
    """
).lstrip()


def sha256(path: Path) -> str:
    digest = hashlib.sha256()
    with path.open("rb") as handle:
        for chunk in iter(lambda: handle.read(1024 * 1024), b""):
            digest.update(chunk)
    return digest.hexdigest()


def tree_snapshot(root: Path) -> tuple[object, ...]:
    """Read a path tree without following symlink directories."""

    if root.is_symlink():
        return ("symlink", os.readlink(root))
    if not root.exists():
        return ("missing",)
    if not root.is_dir():
        return ("file", root.read_bytes())

    entries: list[tuple[object, ...]] = []
    for current, directories, files in os.walk(root, topdown=True, followlinks=False):
        current_path = Path(current)
        for name in sorted(tuple(directories)):
            path = current_path / name
            relative = str(path.relative_to(root))
            if path.is_symlink():
                entries.append((relative, "symlink", os.readlink(path)))
                directories.remove(name)
            else:
                entries.append((relative, "directory"))
        for name in sorted(files):
            path = current_path / name
            relative = str(path.relative_to(root))
            if path.is_symlink():
                entries.append((relative, "symlink", os.readlink(path)))
            else:
                entries.append((relative, "file", path.read_bytes()))
    return ("directory", *entries)


def command_bindings(config: Path) -> list[dict[str, str]]:
    """Read only the command records used by this test-owned fixture."""

    bindings: list[dict[str, str]] = []
    current: dict[str, str] | None = None
    for raw_line in config.read_text(encoding="utf-8").splitlines():
        line = raw_line.strip()
        if not line or line.startswith("#"):
            continue
        if line == "[[keys.command]]":
            current = {}
            bindings.append(current)
            continue
        if line.startswith("["):
            current = None
            continue
        if current is None or "=" not in line:
            continue
        name, value = (part.strip() for part in line.split("=", 1))
        if name not in {"key", "type", "command", "description"}:
            continue
        try:
            parsed = ast.literal_eval(value.split("#", 1)[0].strip())
        except (SyntaxError, ValueError):
            continue
        if isinstance(parsed, str):
            current[name] = parsed
    return bindings


class TerraInstallerProcessTests(unittest.TestCase):
    def setUp(self) -> None:
        self.temp = tempfile.TemporaryDirectory(prefix="terra installer test ")
        self.addCleanup(self.temp.cleanup)
        # macOS may expose the temporary root through /var -> /private/var.
        # Pass the canonical path to the installer because it refuses any
        # symlinked destination parent by design.
        self.root = Path(self.temp.name).resolve()
        self.prefix = self.root / "private prefix with spaces"
        self.baseline = self.root / "baseline herdr config with spaces.toml"
        self.baseline.write_text(BASELINE_TEXT, encoding="utf-8")
        self.real_home = os.environ.get("HOME")

    def target(self, prefix: Path | None = None) -> Path:
        return (prefix or self.prefix) / "share" / "monash-foundry"

    def run_installer(
        self,
        *args: str,
        installer: Path = INSTALLER,
        prefix: Path | None = None,
        baseline: Path | None = None,
    ) -> subprocess.CompletedProcess[str]:
        selected_prefix = prefix or self.prefix
        selected_baseline = baseline or self.baseline
        environment = os.environ.copy()
        self.assertEqual(environment.get("HOME"), self.real_home)
        return subprocess.run(
            [
                sys.executable,
                str(installer),
                "--prefix",
                str(selected_prefix),
                "--herdr-config",
                str(selected_baseline),
                *args,
            ],
            cwd=REPO_ROOT,
            env=environment,
            input="",
            text=True,
            capture_output=True,
            timeout=20,
        )

    def assert_success(self, result: subprocess.CompletedProcess[str]) -> None:
        self.assertEqual(
            result.returncode,
            0,
            f"unexpected success failure; stdout={result.stdout!r} stderr={result.stderr!r}",
        )
        self.assertEqual(result.stderr, "")

    def assert_refusal(self, result: subprocess.CompletedProcess[str]) -> None:
        self.assertEqual(
            result.returncode,
            2,
            f"unexpected refusal status; stdout={result.stdout!r} stderr={result.stderr!r}",
        )
        self.assertEqual(result.stdout, "")
        self.assertIn("Installation refused:", result.stderr)

    def assert_check_failure(self, result: subprocess.CompletedProcess[str]) -> None:
        self.assertEqual(
            result.returncode,
            1,
            f"unexpected check status; stdout={result.stdout!r} stderr={result.stderr!r}",
        )
        self.assertEqual(result.stdout, "")
        self.assertIn("Installation check failed:", result.stderr)

    def assert_same_path(self, actual: Path, expected: Path) -> None:
        actual_resolved = actual.resolve(strict=False)
        expected_resolved = expected.resolve(strict=False)
        self.assertEqual(actual_resolved, expected_resolved)
        if actual.exists() and expected.exists():
            self.assertTrue(actual.samefile(expected))

    def assert_managed_binding(self, config: Path, target: Path) -> None:
        managed = [item for item in command_bindings(config) if item.get("key") == "prefix+f"]
        self.assertEqual(len(managed), 1)
        binding = managed[0]
        self.assertEqual(binding.get("type"), "pane")
        self.assertEqual(binding.get("description"), "Monash Foundry (Codex or Claude)")
        command = shlex.split(binding.get("command", ""))
        self.assertEqual(command[0:1], ["exec"])
        self.assertEqual(command[2:], ["--menu"])
        self.assert_same_path(Path(command[1]), target / "foundry")

    def install_initial(self, host_role: str = "mini") -> Path:
        result = self.run_installer("--host-role", host_role)
        self.assert_success(result)
        self.assertIn("Installed monash-foundry revision ", result.stdout)
        return self.target()

    def assert_managed_links(self, target: Path, prefix: Path | None = None) -> None:
        bin_dir = (prefix or self.prefix) / "bin"
        for command in EXPECTED_COMMANDS:
            link = bin_dir / command
            self.assertTrue(link.is_symlink(), f"missing managed link: {link}")
            self.assert_same_path(link, target / command)

    def test_initial_install_check_manifest_baseline_and_binding(self) -> None:
        target = self.install_initial("mini")
        manifest_path = target / "installation-manifest.json"
        manifest = json.loads(manifest_path.read_text(encoding="utf-8"))

        self.assertEqual(manifest["format"], 1)
        self.assertEqual(manifest["tool"], "monash-foundry")
        self.assertEqual(manifest["host_role"], "mini")
        self.assertEqual(set(manifest["files"]), set(EXPECTED_SOURCE_FILES))
        for name in EXPECTED_SOURCE_FILES:
            self.assertEqual(manifest["files"][name], sha256(SOURCE_DIR / name))
        self.assertRegex(manifest["revision"], r"^[0-9a-f]{64}$")

        self.assert_managed_links(target)
        private_config = target / "herdr.toml"
        installed_text = private_config.read_text(encoding="utf-8")
        self.assertTrue(installed_text.startswith(BASELINE_TEXT.rstrip() + "\n"))
        self.assertIn('theme = "terra-dark"', installed_text)
        baseline_binding = [item for item in command_bindings(private_config) if item.get("key") == "prefix+g"]
        self.assertEqual(baseline_binding, [{
            "key": "prefix+g",
            "type": "pane",
            "command": "echo existing-pane",
            "description": "Existing pane",
        }])
        self.assert_managed_binding(private_config, target)

        checked = self.run_installer("--check", "--host-role", "mini")
        self.assert_success(checked)
        self.assertIn("Installation check passed:", checked.stdout)

    def test_reinstall_is_idempotent_and_preserves_private_customizations(self) -> None:
        target = self.install_initial("laptop")
        private_config = target / "herdr.toml"
        custom_text = textwrap.dedent(
            """

            [[keys.command]]
            key = "prefix+x"
            type = "pane"
            command = "echo private-customization"
            description = "Private customization"
            """
        )
        private_config.write_text(private_config.read_text(encoding="utf-8") + custom_text, encoding="utf-8")
        before = tree_snapshot(self.prefix)

        repeated = self.run_installer("--host-role", "laptop")
        self.assert_success(repeated)
        self.assertNotIn("Previous managed snapshot backed up", repeated.stdout)
        self.assertEqual(tree_snapshot(self.prefix), before)
        self.assertTrue((target / "herdr.toml").read_text(encoding="utf-8").endswith(custom_text))
        self.assertEqual(
            len([item for item in command_bindings(private_config) if item.get("key") == "prefix+f"]),
            1,
        )
        self.assertEqual(
            len([item for item in command_bindings(private_config) if item.get("key") == "prefix+x"]),
            1,
        )
        self.assertFalse((target / "backups").exists())

        checked = self.run_installer("--check", "--host-role", "laptop")
        self.assert_success(checked)

    def test_edited_managed_file_refuses_without_mutation(self) -> None:
        target = self.install_initial()
        edited = target / "monash-foundry"
        edited.chmod(0o600)
        edited.write_bytes(edited.read_bytes() + b"\n# disposable edit\n")
        before = tree_snapshot(self.prefix)
        baseline_before = self.baseline.read_bytes()

        refused = self.run_installer()
        self.assert_refusal(refused)
        self.assertIn("edited managed file", refused.stderr)
        self.assertEqual(tree_snapshot(self.prefix), before)
        self.assertEqual(self.baseline.read_bytes(), baseline_before)
        self.assertFalse((target / "backups").exists())

    def test_unrelated_bin_link_refuses_before_mutation(self) -> None:
        bin_dir = self.prefix / "bin"
        bin_dir.mkdir(parents=True)
        unrelated = self.root / "unrelated command with spaces"
        unrelated.write_text("unrelated", encoding="utf-8")
        link = bin_dir / "foundry"
        link.symlink_to(unrelated)
        before = tree_snapshot(self.prefix)
        baseline_before = self.baseline.read_bytes()

        refused = self.run_installer()
        self.assert_refusal(refused)
        self.assertIn("unrelated existing target", refused.stderr)
        self.assertEqual(tree_snapshot(self.prefix), before)
        self.assertEqual(self.baseline.read_bytes(), baseline_before)
        self.assertFalse(self.target().exists())
        self.assert_same_path(link, unrelated)

    def test_symlinked_destination_parent_refuses_before_mutation(self) -> None:
        self.prefix.mkdir(parents=True)
        outside = self.root / "outside destination"
        outside.mkdir()
        share = self.prefix / "share"
        share.symlink_to(outside, target_is_directory=True)
        before = tree_snapshot(self.prefix)
        baseline_before = self.baseline.read_bytes()

        refused = self.run_installer()
        self.assert_refusal(refused)
        self.assertIn("symlinked destination parent", refused.stderr)
        self.assertEqual(tree_snapshot(self.prefix), before)
        self.assertEqual(self.baseline.read_bytes(), baseline_before)
        self.assertFalse((outside / "monash-foundry").exists())

    def test_baseline_prefix_f_conflict_refuses_before_mutation(self) -> None:
        conflict = textwrap.dedent(
            """

            [[keys.command]]
            key = "prefix+f"
            type = "pane"
            command = "echo foreign-prefix-f"
            description = "Foreign prefix F"
            """
        )
        self.baseline.write_text(BASELINE_TEXT + conflict, encoding="utf-8")
        before = tree_snapshot(self.prefix)
        baseline_before = self.baseline.read_bytes()

        refused = self.run_installer()
        self.assert_refusal(refused)
        self.assertIn("Ctrl+G F already exists in Herdr baseline", refused.stderr)
        self.assertEqual(tree_snapshot(self.prefix), before)
        self.assertEqual(self.baseline.read_bytes(), baseline_before)

    def test_check_reports_missing_link_and_missing_binding(self) -> None:
        target = self.install_initial()
        missing_link = self.prefix / "bin" / "monash-foundry"
        missing_link.unlink()
        before_link_check = tree_snapshot(self.prefix)

        missing_link_result = self.run_installer("--check")
        self.assert_check_failure(missing_link_result)
        self.assertIn("missing managed command link", missing_link_result.stderr)
        self.assertEqual(tree_snapshot(self.prefix), before_link_check)

        missing_link.symlink_to(target / "monash-foundry")
        private_config = target / "herdr.toml"
        private_config.write_text(BASELINE_TEXT, encoding="utf-8")
        before_binding_check = tree_snapshot(self.prefix)

        missing_binding_result = self.run_installer("--check")
        self.assert_check_failure(missing_binding_result)
        self.assertIn("lacks exactly one owned Ctrl+G F binding", missing_binding_result.stderr)
        self.assertEqual(tree_snapshot(self.prefix), before_binding_check)

    def test_incomplete_disposable_source_snapshot_refuses_before_mutation(self) -> None:
        source_snapshot = self.root / "source snapshot with spaces"
        source_snapshot.mkdir()
        for name in EXPECTED_SOURCE_FILES:
            shutil.copy2(SOURCE_DIR / name, source_snapshot / name)
        shutil.copy2(INSTALLER, source_snapshot / "install.py")
        (source_snapshot / "config.json").unlink()
        isolated_prefix = self.root / "incomplete prefix with spaces"
        before = tree_snapshot(isolated_prefix)
        baseline_before = self.baseline.read_bytes()

        refused = self.run_installer(
            installer=source_snapshot / "install.py",
            prefix=isolated_prefix,
        )
        self.assert_refusal(refused)
        self.assertIn("missing source", refused.stderr)
        self.assertEqual(tree_snapshot(isolated_prefix), before)
        self.assertEqual(self.baseline.read_bytes(), baseline_before)


if __name__ == "__main__":
    unittest.main()
