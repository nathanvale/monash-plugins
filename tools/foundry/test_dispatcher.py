"""Public dispatcher checks, with process-boundary observations and no SSH."""
import json
import os
from pathlib import Path
import shutil
import subprocess
import sys
import tempfile
import unittest


class DispatcherProcessTests(unittest.TestCase):
    def setUp(self):
        temporary = tempfile.TemporaryDirectory(prefix="foundry dispatcher ")
        self.addCleanup(temporary.cleanup)
        self.root = Path(temporary.name).resolve()
        self.capture = self.root / "observed.json"
        self.entry = self.root / "foundry"
        shutil.copyfile(Path(__file__).with_name("foundry"), self.entry)
        self.config = self.root / "herdr.toml"
        self.config.write_text('theme = "terminal"\n')
        self.manifest = self.root / "installation-manifest.json"
        self.manifest.write_text(json.dumps({"host_role": "laptop"}))
        for name in ("ssh", "herdr", "monash-foundry"):
            executable = self.root / name
            executable.write_text(f'''#!{sys.executable}
import json, os, sys
from pathlib import Path
Path({str(self.capture)!r}).write_text(json.dumps({{
    "executable": Path(sys.argv[0]).name, "argv": sys.argv[1:],
    "config": os.environ.get("HERDR_CONFIG_PATH"), "cwd": os.getcwd()
}}))
''')
            executable.chmod(0o700)
        self.env = dict(os.environ, PATH=str(self.root) + os.pathsep + os.environ["PATH"])
        self.env.pop("HERDR_ENV", None)
        self.env.pop("HERDR_CONFIG_PATH", None)

    def run_entry(self, *args):
        return subprocess.run([sys.executable, str(self.entry), *args], env=self.env,
                              cwd=self.root, input="", capture_output=True, text=True, timeout=5)

    def observed(self):
        return json.loads(self.capture.read_text())

    def test_laptop_default_selects_only_dedicated_mini_session(self):
        result = self.run_entry()
        self.assertEqual(result.returncode, 0, result.stderr)
        child = self.observed()
        self.assertEqual(child["executable"], "ssh")
        self.assertEqual(child["argv"], ["-tt", "mac-mini",
            'HERDR_CONFIG_PATH="$HOME/.local/share/monash-foundry/herdr.toml" '
            'exec /opt/homebrew/bin/herdr --session monash-foundry'])

    def test_mini_default_selects_local_private_session(self):
        self.manifest.write_text(json.dumps({"host_role": "mini"}))
        result = self.run_entry()
        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertEqual(self.observed()["executable"], "herdr")
        self.assertEqual(self.observed()["argv"], ["--session", "monash-foundry"])
        self.assertEqual(self.observed()["config"], str(self.config))

    def test_explicit_local_preserves_working_directory(self):
        self.assertEqual(self.run_entry("--local").returncode, 0)
        self.assertEqual(self.observed()["executable"], "herdr")
        self.assertTrue(Path(self.observed()["cwd"]).samefile(self.root))

    def test_inside_herdr_runs_adjacent_menu_without_native_flags(self):
        self.env["HERDR_ENV"] = "1"
        self.assertEqual(self.run_entry().returncode, 0)
        self.assertEqual(self.observed()["executable"], "monash-foundry")
        self.assertEqual(self.observed()["argv"], [])

    def test_inside_herdr_refuses_nested_local_session(self):
        self.env["HERDR_ENV"] = "1"
        self.assertEqual(self.run_entry("--local").returncode, 2)
        self.assertFalse(self.capture.exists())

    def test_missing_config_does_not_fall_back_to_default_session(self):
        self.config.unlink()
        self.assertEqual(self.run_entry().returncode, 2)
        self.assertFalse(self.capture.exists())

    def test_invalid_host_role_does_not_launch(self):
        self.manifest.write_text(json.dumps({"host_role": "unknown"}))
        self.assertEqual(self.run_entry().returncode, 2)
        self.assertFalse(self.capture.exists())

    def test_help_never_launches(self):
        self.assertEqual(self.run_entry("--help").returncode, 0)
        self.assertFalse(self.capture.exists())


if __name__ == "__main__":
    unittest.main()
