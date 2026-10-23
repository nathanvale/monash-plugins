"""Process proofs using independent fixture metadata and installed bytes."""
import json
import os
from pathlib import Path
import shutil
import subprocess
import tempfile
import unittest

CLI = Path(__file__).resolve().parents[1] / 'scripts/plugin_checks.py'


class PluginChecks(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.addCleanup(self.tmp.cleanup)
        self.repo = Path(self.tmp.name) / 'repo'
        self.repo.mkdir()
        self.source = self.repo / 'plugins/sample'
        for harness in ('claude', 'codex'):
            p = self.source / f'.{harness}-plugin/plugin.json'
            p.parent.mkdir(parents=True)
            p.write_text(json.dumps({'name': 'sample', 'version': '1.0.0'}))
        for file, spec in [('.claude-plugin/marketplace.json', './plugins/sample'),
                           ('.agents/plugins/marketplace.json', {'source': 'local', 'path': './plugins/sample'})]:
            p = self.repo / file
            p.parent.mkdir(parents=True)
            p.write_text(json.dumps({'plugins': [{'name': 'sample', 'source': spec}]}))
        (self.source / 'tool.txt').write_text('original payload')
        self.git('init', '-q')
        self.git('config', 'user.name', 'Fixture')
        self.git('config', 'user.email', 'fixture@example.test')
        self.commit()
        self.base = self.git('rev-parse', 'HEAD').strip()
        self.installed = Path(self.tmp.name) / 'installed'
        shutil.copytree(self.source, self.installed)

    def git(self, *args):
        return subprocess.check_output(['git', '-C', str(self.repo), *args], text=True)

    def commit(self):
        self.git('add', 'plugins', '.claude-plugin', '.agents')
        self.git('commit', '-qm', 'fixture state')

    def run_cli(self, *args):
        r = subprocess.run(['python3', str(CLI), *args], capture_output=True, text=True)
        self.assertEqual(r.stderr, '')
        return r.returncode, json.loads(r.stdout)

    def release(self):
        return self.run_cli('release', '--repo', str(self.repo), '--base', self.base)

    def verify(self, harness='codex'):
        return self.run_cli('verify', '--source', str(self.source), '--installed', str(self.installed), '--harness', harness)

    def test_unchanged_release_and_both_installs_pass(self):
        self.assertEqual(self.release()[0], 0)
        for harness in ('claude', 'codex'):
            code, result = self.verify(harness)
            self.assertEqual(code, 0)
            self.assertEqual(result['version'], '1.0.0')
            self.assertEqual(result['files_checked'], 3)
            self.assertEqual(result['activation'], 'not_verified')

    def test_payload_change_requires_version_increase(self):
        (self.source / 'tool.txt').write_text('new payload')
        self.assertEqual(self.release()[0], 1)
        for harness in ('claude', 'codex'):
            p = self.source / f'.{harness}-plugin/plugin.json'
            p.write_text(json.dumps({'name': 'sample', 'version': '1.0.1'}))
        self.assertEqual(self.release()[0], 0)

    def test_metadata_disagreement_fails(self):
        p = self.source / '.codex-plugin/plugin.json'
        p.write_text(json.dumps({'name': 'sample', 'version': '2.0.0'}))
        self.assertEqual(self.release()[0], 1)

    def test_catalog_identity_mismatch_fails(self):
        p = self.repo / '.claude-plugin/marketplace.json'
        p.write_text(json.dumps({'plugins': [{'name': 'wrong', 'source': './plugins/sample'}]}))
        self.assertEqual(self.release()[0], 1)

    def test_same_version_stale_file_fails(self):
        (self.installed / 'tool.txt').write_text('stale bytes')
        code, result = self.verify()
        self.assertEqual(code, 1)
        self.assertIn('tool.txt', result['error'])

    def test_old_installed_version_fails(self):
        p = self.installed / '.codex-plugin/plugin.json'
        p.write_text(json.dumps({'name': 'sample', 'version': '0.9.0'}))
        self.assertEqual(self.verify()[0], 1)

    def test_missing_file_and_dirty_source_fail(self):
        (self.installed / 'tool.txt').unlink()
        self.assertEqual(self.verify()[0], 1)
        shutil.copy2(self.source / 'tool.txt', self.installed / 'tool.txt')
        (self.source / 'tool.txt').write_text('dirty')
        self.assertEqual(self.verify()[0], 1)

    def test_update_fails_when_native_success_leaves_stale_files(self):
        bin_dir = Path(self.tmp.name) / 'bin'
        bin_dir.mkdir()
        fake = bin_dir / 'codex'
        fake.write_text('#!/bin/sh\nexit 0\n')
        fake.chmod(0o755)
        (self.installed / 'tool.txt').write_text('stale despite native success')
        argv = ['python3', str(CLI), 'update', '--source', str(self.source),
                '--installed', str(self.installed), '--harness', 'codex', '--marketplace', 'fixture']
        env = {**os.environ, 'PATH': str(bin_dir) + os.pathsep + os.environ['PATH']}
        result = subprocess.run(argv, env=env, capture_output=True, text=True)
        self.assertEqual(result.returncode, 1)
        self.assertIn('installed files differ', json.loads(result.stdout)['error'])
        shutil.copy2(self.source / 'tool.txt', self.installed / 'tool.txt')
        result = subprocess.run(argv, env=env, capture_output=True, text=True)
        self.assertEqual(result.returncode, 0)

    def test_missing_base_fails(self):
        code, _ = self.run_cli('release', '--repo', str(self.repo), '--base', 'missing')
        self.assertEqual(code, 1)


if __name__ == '__main__':
    unittest.main()
