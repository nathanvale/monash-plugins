#!/usr/bin/env python3
"""Install a reviewable, user-scoped Monash Foundry launcher snapshot."""

from __future__ import annotations

import argparse
import ast
import datetime as dt
import hashlib
import json
import os
from pathlib import Path
import shlex
import shutil
import sys
import tempfile
from typing import Iterable

try:
    import tomllib
except ModuleNotFoundError:  # Python 3.9 and 3.10 use the restricted fallback.
    tomllib = None


TOOL_NAME = "monash-foundry"
MANIFEST_NAME = "installation-manifest.json"
SOURCE_FILES = ("foundry", "monash-foundry", "config.json", "codex-models.json",
                "CODEX-CATALOG-LICENSE", "CODEX-CATALOG-NOTICE")
COMMANDS = ("foundry", "monash-foundry")
HOST_ROLES = ("laptop", "mini")


class InstallRefusal(RuntimeError):
    """A source or destination is not safely owned by this installer."""


def sha256(path: Path) -> str:
    digest = hashlib.sha256()
    with path.open("rb") as handle:
        for chunk in iter(lambda: handle.read(1024 * 1024), b""):
            digest.update(chunk)
    return digest.hexdigest()


def source_manifest(source: Path, host_role: str) -> dict[str, object]:
    if source.is_symlink() or not source.is_dir():
        raise InstallRefusal(f"invalid source directory: {source}")
    missing = [source / name for name in SOURCE_FILES if not (source / name).is_file()]
    symlinks = [source / name for name in SOURCE_FILES if (source / name).is_symlink()]
    if missing or symlinks:
        details = [f"missing source: {path}" for path in missing]
        details.extend(f"refusing symlinked source: {path}" for path in symlinks)
        raise InstallRefusal("; ".join(details))
    files = {name: sha256(source / name) for name in SOURCE_FILES}
    revision = hashlib.sha256(
        "".join(f"{name}:{files[name]}\n" for name in SOURCE_FILES).encode()
    ).hexdigest()
    return {
        "format": 1,
        "tool": TOOL_NAME,
        "host_role": host_role,
        "revision": revision,
        "files": files,
    }


def read_manifest(target: Path) -> dict[str, object] | None:
    manifest_path = target / MANIFEST_NAME
    if manifest_path.is_symlink():
        raise InstallRefusal(f"refusing symlinked installation manifest: {manifest_path}")
    if not manifest_path.exists():
        return None
    if not manifest_path.is_file():
        raise InstallRefusal(f"invalid installation manifest: {manifest_path}")
    try:
        content = json.loads(manifest_path.read_text(encoding="utf-8"))
    except (OSError, json.JSONDecodeError) as error:
        raise InstallRefusal(f"unreadable installation manifest: {manifest_path}: {error}") from error
    if content.get("tool") != TOOL_NAME or content.get("format") != 1:
        raise InstallRefusal(f"unrecognized installation manifest: {manifest_path}")
    if content.get("host_role") not in HOST_ROLES or not isinstance(content.get("files"), dict):
        raise InstallRefusal(f"incomplete installation manifest: {manifest_path}")
    return content


def safe_existing_parents(paths: Iterable[Path]) -> None:
    """Reject the private destination tree if any existing path component is a link."""
    seen: set[Path] = set()
    for path in paths:
        for parent in (path, *path.parents):
            if parent in seen:
                continue
            seen.add(parent)
            if parent.is_symlink():
                raise InstallRefusal(f"refusing symlinked destination parent: {parent}")
            if parent == parent.parent:
                break


def ensure_owned_target(target: Path) -> dict[str, object] | None:
    if target.is_symlink():
        raise InstallRefusal(f"refusing symlinked installation directory: {target}")
    if not target.exists():
        return None
    if not target.is_dir():
        raise InstallRefusal(f"refusing unmanaged installation directory: {target}")
    manifest = read_manifest(target)
    if manifest is None:
        raise InstallRefusal(f"refusing unmanaged installation directory: {target}")
    return manifest


def expected_link_target(target: Path, command: str) -> Path:
    return target / command


def resolved_link(path: Path) -> Path:
    return path.parent.joinpath(os.readlink(path)).resolve(strict=False)


def command_target_problems(bin_dir: Path, target: Path, required: bool) -> list[str]:
    problems: list[str] = []
    for command in COMMANDS:
        link = bin_dir / command
        if not link.exists() and not link.is_symlink():
            if required:
                problems.append(f"missing managed command link: {link}")
            continue
        if not link.is_symlink() or resolved_link(link) != expected_link_target(target, command):
            problems.append(f"refusing to replace unrelated existing target: {link}")
    return problems


def verify_command_targets(bin_dir: Path, target: Path, required: bool) -> None:
    problems = command_target_problems(bin_dir, target, required)
    if problems:
        raise InstallRefusal(problems[0])


def fallback_command_bindings(text: str) -> list[dict[str, str]]:
    """Read the only TOML shape this installer writes, ignoring comments."""
    bindings: list[dict[str, str]] = []
    current: dict[str, str] | None = None
    for raw in text.splitlines():
        line = raw.strip()
        if not line or line.startswith("#"):
            continue
        if line == "[[keys.command]]":
            if current is not None:
                bindings.append(current)
            current = {}
            continue
        if line.startswith("["):
            if current is not None:
                bindings.append(current)
            current = None
            continue
        if current is None or "=" not in line:
            continue
        name, value = (part.strip() for part in line.split("=", 1))
        if name not in {"key", "type", "command"}:
            continue
        try:
            parsed = ast.literal_eval(value.split("#", 1)[0].strip())
        except (SyntaxError, ValueError):
            continue
        if isinstance(parsed, str):
            current[name] = parsed
    if current is not None:
        bindings.append(current)
    return bindings


def command_bindings(config: Path) -> list[dict[str, str]]:
    if config.is_symlink() or not config.is_file():
        raise InstallRefusal(f"refusing non-file private Herdr config: {config}")
    try:
        text = config.read_text(encoding="utf-8")
        if tomllib is None:
            return fallback_command_bindings(text)
        parsed = tomllib.loads(text)
    except (OSError, ValueError) as error:
        raise InstallRefusal(f"cannot parse private Herdr config: {config}: {error}") from error
    commands = parsed.get("keys", {}).get("command", [])
    if not isinstance(commands, list) or not all(isinstance(item, dict) for item in commands):
        raise InstallRefusal(f"invalid keys.command configuration: {config}")
    return [
        {name: value for name, value in item.items() if isinstance(value, str)}
        for item in commands
    ]


def binding_command(target: Path) -> str:
    return f"exec {shlex.quote(str(target / 'foundry'))} --menu"


def binding_block(target: Path) -> str:
    command = binding_command(target)
    return "\n".join(
        (
            "",
            "# Monash Foundry private provider menu. Managed by tools/foundry/install.py.",
            "[[keys.command]]",
            'key = "prefix+f"',
            'type = "pane"',
            f"command = {json.dumps(command)}",
            'description = "Monash Foundry (Codex or Claude)"',
            "",
        )
    )


def binding_state(config: Path, target: Path) -> str:
    bindings = [item for item in command_bindings(config) if item.get("key") == "prefix+f"]
    if not bindings:
        return "missing"
    if len(bindings) != 1:
        return "duplicate"
    expected = {"key": "prefix+f", "type": "pane", "command": binding_command(target)}
    return "owned" if all(bindings[0].get(key) == value for key, value in expected.items()) else "foreign"


def assert_prior_files_match(target: Path, manifest: dict[str, object]) -> None:
    files = manifest["files"]
    assert isinstance(files, dict)
    for name in SOURCE_FILES:
        installed = target / name
        expected = files.get(name)
        if not isinstance(expected, str) or installed.is_symlink() or not installed.is_file():
            raise InstallRefusal(f"managed installed file is missing or invalid: {installed}")
        if sha256(installed) != expected:
            raise InstallRefusal(f"refusing to overwrite edited managed file: {installed}")


def atomic_copy(source: Path, destination: Path, mode: int) -> None:
    with tempfile.NamedTemporaryFile(dir=destination.parent, delete=False) as handle:
        temporary = Path(handle.name)
    try:
        shutil.copyfile(source, temporary)
        os.chmod(temporary, mode)
        os.replace(temporary, destination)
    finally:
        temporary.unlink(missing_ok=True)


def atomic_text(destination: Path, text: str, mode: int) -> None:
    with tempfile.NamedTemporaryFile("w", dir=destination.parent, encoding="utf-8", delete=False) as handle:
        handle.write(text)
        temporary = Path(handle.name)
    try:
        os.chmod(temporary, mode)
        os.replace(temporary, destination)
    finally:
        temporary.unlink(missing_ok=True)


def backup(target: Path, config: Path) -> Path:
    stamp = dt.datetime.now(dt.timezone.utc).strftime("%Y%m%dT%H%M%S%fZ")
    backup_dir = target / "backups" / stamp
    backup_dir.mkdir(parents=True, exist_ok=False)
    for name in (*SOURCE_FILES, MANIFEST_NAME):
        path = target / name
        if path.is_file() and not path.is_symlink():
            shutil.copy2(path, backup_dir / name)
    if config.is_file() and not config.is_symlink():
        shutil.copy2(config, backup_dir / "herdr.toml")
    return backup_dir


def install(source: Path, target: Path, bin_dir: Path, baseline: Path, host_role: str, dry_run: bool) -> int:
    manifest = source_manifest(source, host_role)
    config = target / "herdr.toml"
    safe_existing_parents((target, target / "backups", config, target / MANIFEST_NAME, bin_dir))
    prior = ensure_owned_target(target)
    verify_command_targets(bin_dir, target, required=False)
    if config.is_symlink():
        raise InstallRefusal(f"refusing symlinked private Herdr config: {config}")
    create_config = not config.exists()
    if create_config:
        if not baseline.is_file() or baseline.is_symlink():
            raise InstallRefusal(f"invalid Herdr baseline config: {baseline}")
        if any(item.get("key") == "prefix+f" for item in command_bindings(baseline)):
            raise InstallRefusal(f"Ctrl+G F already exists in Herdr baseline: {baseline}")
        binding_update = True
    else:
        state = binding_state(config, target)
        if state == "duplicate":
            raise InstallRefusal(f"duplicate Ctrl+G F bindings in private Herdr config: {config}")
        if state == "foreign":
            raise InstallRefusal(f"Ctrl+G F is owned by another command in: {config}")
        binding_update = state == "missing"
    if prior is not None:
        assert_prior_files_match(target, prior)

    update_snapshot = prior is not None and (prior != manifest or binding_update)
    changes = [f"copy {name} to {target / name}" for name in SOURCE_FILES]
    changes.extend(f"link {bin_dir / command} to {target / command}" for command in COMMANDS)
    if create_config:
        changes.append(f"copy baseline and add Ctrl+G F binding to {config}")
    elif binding_update:
        changes.append(f"add missing managed Ctrl+G F binding to {config}")
    changes.append(f"write revision manifest to {target / MANIFEST_NAME}")
    if dry_run:
        print("Dry run. No files changed:")
        print("\n".join(f"  {change}" for change in changes))
        return 0

    target.mkdir(parents=True, exist_ok=True, mode=0o700)
    if prior is None:
        os.chmod(target, 0o700)
    bin_dir.mkdir(parents=True, exist_ok=True)
    backup_dir = backup(target, config) if update_snapshot else None
    for name in SOURCE_FILES:
        atomic_copy(source / name, target / name, 0o500 if name in COMMANDS else 0o600)
    if create_config:
        baseline_text = baseline.read_text(encoding="utf-8")
        atomic_text(config, baseline_text.rstrip() + "\n" + binding_block(target), 0o600)
    elif binding_update:
        existing = config.read_text(encoding="utf-8")
        atomic_text(config, existing.rstrip() + "\n" + binding_block(target), 0o600)
    atomic_text(target / MANIFEST_NAME, json.dumps(manifest, indent=2, sort_keys=True) + "\n", 0o600)
    for command in COMMANDS:
        link = bin_dir / command
        if link.is_symlink():
            link.unlink()
        link.symlink_to(expected_link_target(target, command))
    print(f"Installed {TOOL_NAME} revision {manifest['revision']} at {target}")
    if backup_dir:
        print(f"Previous managed snapshot backed up at {backup_dir}")
    return 0


def check(source: Path, target: Path, bin_dir: Path, host_role: str) -> int:
    expected = source_manifest(source, host_role)
    problems: list[str] = []
    try:
        config = target / "herdr.toml"
        safe_existing_parents((target, target / "backups", config, target / MANIFEST_NAME, bin_dir))
        actual = ensure_owned_target(target)
        if actual is None:
            problems.append(f"missing installation manifest: {target / MANIFEST_NAME}")
        else:
            assert_prior_files_match(target, actual)
            if actual != expected:
                problems.append("installed manifest differs from selected source or host role")
        problems.extend(command_target_problems(bin_dir, target, required=True))
        if binding_state(config, target) != "owned":
            problems.append(f"private Herdr config lacks exactly one owned Ctrl+G F binding: {config}")
    except InstallRefusal as error:
        problems.append(str(error))
    if problems:
        print("Installation check failed:", file=sys.stderr)
        print("\n".join(f"  {problem}" for problem in problems), file=sys.stderr)
        return 1
    print(f"Installation check passed: {target}")
    return 0


def parse_args(argv: Iterable[str]) -> argparse.Namespace:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--dry-run", action="store_true", help="report installation actions only")
    parser.add_argument("--check", action="store_true", help="verify the installed snapshot")
    parser.add_argument("--host-role", choices=HOST_ROLES, default="laptop", help="record host launch default")
    parser.add_argument("--prefix", type=Path, default=Path.home() / ".local", help="installation prefix")
    parser.add_argument(
        "--herdr-config",
        type=Path,
        default=Path.home() / ".config/herdr/config.toml",
        help="baseline Herdr config used only on first install",
    )
    return parser.parse_args(argv)


def main(argv: list[str]) -> int:
    args = parse_args(argv)
    source = Path(__file__).resolve().parent
    prefix = args.prefix.expanduser()
    if not prefix.is_absolute():
        prefix = Path.cwd() / prefix
    target = prefix / "share/monash-foundry"
    bin_dir = prefix / "bin"
    baseline = args.herdr_config.expanduser()
    if not baseline.is_absolute():
        baseline = Path.cwd() / baseline
    try:
        if args.check:
            return check(source, target, bin_dir, args.host_role)
        return install(source, target, bin_dir, baseline, args.host_role, args.dry_run)
    except InstallRefusal as error:
        print(f"Installation refused: {error}", file=sys.stderr)
        return 2


if __name__ == "__main__":
    raise SystemExit(main(sys.argv[1:]))
