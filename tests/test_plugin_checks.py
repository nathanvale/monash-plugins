"""Process proofs using independent fixture metadata and installed bytes."""
import json
import os
from pathlib import Path
import shutil
import subprocess
import sys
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
        code, result = self.verify()
        self.assertEqual(code, 1)
        self.assertIn('uncommitted', result['error'])

    def native(self, harness, steps):
        bin_dir = Path(self.tmp.name) / 'bin'
        bin_dir.mkdir(exist_ok=True)
        plan = Path(self.tmp.name) / 'native-plan.json'
        plan.write_text(json.dumps(steps))
        log = Path(self.tmp.name) / 'native-log.jsonl'
        log.write_text('')
        fake = bin_dir / harness
        fake.write_text(f'#!{sys.executable}\n' + r"""
import json
import os
from pathlib import Path
import sys
import time
plan = json.loads(Path(os.environ['NATIVE_PLAN']).read_text())
log = Path(os.environ['NATIVE_LOG'])
index = len(log.read_text().splitlines())
with log.open('a') as output:
    output.write(json.dumps(sys.argv[1:]) + '\n')
if index >= len(plan) or sys.argv[1:] != plan[index]['args']:
    sys.exit(97)
step = plan[index]
time.sleep(step.get('sleep', 0))
print(step.get('stdout', ''))
sys.exit(step.get('code', 0))
""")
        fake.chmod(0o755)
        self.native_env = {**os.environ, 'PATH': str(bin_dir) + os.pathsep + os.environ['PATH'],
                           'NATIVE_PLAN': str(plan), 'NATIVE_LOG': str(log)}
        self.native_log = log

    def update(self, harness, *extra):
        argv = [sys.executable, str(CLI), 'update', '--source', str(self.source),
                '--installed', str(self.installed), '--harness', harness, '--marketplace', 'fixture', *extra]
        result = subprocess.run(argv, env=self.native_env, capture_output=True, text=True, timeout=3)
        self.assertEqual(result.stderr, '')
        return result.returncode, json.loads(result.stdout)

    def recorded_commands(self):
        return [json.loads(line) for line in self.native_log.read_text().splitlines()]

    def native_steps(self, harness, target=None):
        target = target or self.installed
        if harness == 'codex':
            return [
                {'args': ['plugin', 'marketplace', 'upgrade', 'fixture', '--json']},
                {'args': ['plugin', 'add', 'sample@fixture', '--json'],
                 'stdout': json.dumps({'pluginId': 'sample@fixture', 'name': 'sample', 'marketplaceName': 'fixture',
                                       'version': '1.0.0', 'installedPath': str(target)})},
            ]
        inventory = {'id': 'sample@fixture', 'version': '1.0.0', 'scope': 'user',
                     'installPath': str(self.installed)}
        return [
            {'args': ['plugin', 'list', '--json'], 'stdout': json.dumps([inventory])},
            {'args': ['plugin', 'marketplace', 'update', 'fixture']},
            {'args': ['plugin', 'update', 'sample@fixture', '--scope', 'user', '--json']},
            {'args': ['plugin', 'list', '--json'],
             'stdout': json.dumps([{**inventory, 'installPath': str(target)}])},
        ]

    def check_added_harness_version(self, added):
        manifest = self.source / f'.{added}-plugin/plugin.json'
        catalog = self.repo / ('.claude-plugin/marketplace.json' if added == 'claude'
                               else '.agents/plugins/marketplace.json')
        manifest.unlink()
        catalog.write_text(json.dumps({'plugins': []}))
        self.commit()
        self.base = self.git('rev-parse', 'HEAD').strip()
        manifest.write_text(json.dumps({'name': 'sample', 'version': '1.0.0'}))
        spec = './plugins/sample' if added == 'claude' else {'source': 'local', 'path': './plugins/sample'}
        catalog.write_text(json.dumps({'plugins': [{'name': 'sample', 'source': spec}]}))
        self.commit()
        code, result = self.release()
        self.assertEqual(code, 1)
        self.assertIn('bump version above 1.0.0', result['error'])
        for harness in ('claude', 'codex'):
            (self.source / f'.{harness}-plugin/plugin.json').write_text(
                json.dumps({'name': 'sample', 'version': '1.0.1'}))
        self.assertEqual(self.release()[0], 0)

    def test_adding_claude_to_codex_plugin_requires_version_increase(self):
        self.check_added_harness_version('claude')

    def test_adding_codex_to_claude_plugin_requires_version_increase(self):
        self.check_added_harness_version('codex')

    def test_release_must_exceed_highest_previous_native_version(self):
        (self.source / '.codex-plugin/plugin.json').write_text(
            json.dumps({'name': 'sample', 'version': '2.0.0'}))
        self.commit()
        self.base = self.git('rev-parse', 'HEAD').strip()
        for harness in ('claude', 'codex'):
            (self.source / f'.{harness}-plugin/plugin.json').write_text(
                json.dumps({'name': 'sample', 'version': '1.0.1'}))
        code, result = self.release()
        self.assertEqual(code, 1)
        self.assertIn('bump version above 2.0.0', result['error'])

    def test_missing_one_executable_bit_fails(self):
        (self.source / 'tool.txt').chmod(0o755)
        self.commit()
        (self.installed / 'tool.txt').chmod(0o744)
        code, result = self.verify()
        self.assertEqual(code, 1)
        self.assertIn('tool.txt', result['error'])

    def test_update_fails_when_native_success_leaves_stale_files(self):
        for harness in ('codex', 'claude'):
            with self.subTest(harness=harness):
                steps = self.native_steps(harness)
                self.native(harness, steps)
                (self.installed / 'tool.txt').write_text('stale despite native success')
                code, result = self.update(harness)
                self.assertEqual(code, 1)
                self.assertIn('installed files differ', result['error'])
                self.assertEqual(self.recorded_commands(), [step['args'] for step in steps])
                shutil.copy2(self.source / 'tool.txt', self.installed / 'tool.txt')
                self.native(harness, steps)
                self.assertEqual(self.update(harness)[0], 0)
                self.assertEqual(self.recorded_commands(), [step['args'] for step in steps])

    def test_update_verifies_new_version_cache_path_with_old_cache_retained(self):
        for native in ('claude', 'codex'):
            (self.source / f'.{native}-plugin/plugin.json').write_text(
                json.dumps({'name': 'sample', 'version': '1.0.1'}))
        self.commit()
        target = Path(self.tmp.name) / 'cache/1.0.1'
        shutil.copytree(self.source, target)
        for harness in ('codex', 'claude'):
            with self.subTest(harness=harness):
                steps = self.native_steps(harness, target)
                data = json.loads(steps[-1]['stdout'])
                if harness == 'codex':
                    data['version'] = '1.0.1'
                else:
                    data[0]['version'] = '1.0.1'
                steps[-1]['stdout'] = json.dumps(data)
                self.native(harness, steps)
                code, result = self.update(harness)
                self.assertEqual(code, 0, result)
                self.assertEqual(result['installed'], str(target.resolve()))
                self.assertEqual(result['version'], '1.0.1')
                self.assertTrue(self.installed.is_dir())
                self.assertEqual(json.loads((self.installed / f'.{harness}-plugin/plugin.json').read_text())['version'], '1.0.0')
                self.assertEqual(self.recorded_commands(), [step['args'] for step in steps])

    def test_claude_preflight_rejects_missing_ambiguous_or_other_scope_install(self):
        user = {'id': 'sample@fixture', 'version': '1.0.0', 'scope': 'user',
                'installPath': str(self.installed)}
        cases = [[], [user, user], [{**user, 'scope': 'project'}],
                 [{**user, 'installPath': str(self.installed / 'elsewhere')}],
                 [{**user, 'readFromFolder': str(self.source), 'folderVersion': '1.0.0'}],
                 [{**user, 'installPath': ''}]]
        for inventory in cases:
            with self.subTest(inventory=inventory):
                steps = self.native_steps('claude')
                steps[0]['stdout'] = json.dumps(inventory)
                self.native('claude', steps)
                code, result = self.update('claude')
                self.assertEqual(code, 1)
                self.assertIn('user installation', result['error'])
                self.assertEqual(self.recorded_commands(), [steps[0]['args']])

    def test_claude_selects_exact_user_identity_among_other_installs(self):
        steps = self.native_steps('claude')
        for step in (steps[0], steps[-1]):
            user = json.loads(step['stdout'])[0]
            step['stdout'] = json.dumps([{**user, 'scope': 'project'},
                                         {**user, 'id': 'other@fixture'}, user])
        self.native('claude', steps)
        self.assertEqual(self.update('claude')[0], 0)
        self.assertEqual(self.recorded_commands(), [step['args'] for step in steps])

    def test_native_command_failure_stops_before_next_command(self):
        for harness in ('codex', 'claude'):
            steps = self.native_steps(harness)
            for index in range(len(steps)):
                with self.subTest(harness=harness, stage=index):
                    failed_steps = [dict(step) for step in steps]
                    failed_steps[index]['code'] = 23
                    self.native(harness, failed_steps)
                    code, result = self.update(harness)
                    self.assertEqual(code, 1)
                    self.assertIn('Native update failed', result['error'])
                    self.assertIn(' '.join(steps[index]['args'][:3]), result['error'])
                    self.assertEqual(self.recorded_commands(), [step['args'] for step in steps[:index + 1]])

    def test_native_timeout_reports_unknown_outcome_and_stops_next_command(self):
        for harness in ('codex', 'claude'):
            steps = self.native_steps(harness)
            for index in range(len(steps)):
                with self.subTest(harness=harness, stage=index):
                    slow_steps = [dict(step) for step in steps]
                    slow_steps[index]['sleep'] = 2
                    self.native(harness, slow_steps)
                    code, result = self.update(harness, '--timeout-seconds', '0.5')
                    self.assertEqual(code, 1)
                    self.assertEqual(result['status'], 'failed')
                    self.assertIn('Native update timed out', result['error'])
                    self.assertIn(' '.join([harness, *steps[index]['args']]), result['error'])
                    self.assertIn('outcome is unknown', result['error'])
                    self.assertIn('Inspect native state before retrying', result['error'])
                    self.assertEqual(self.recorded_commands(), [step['args'] for step in steps[:index + 1]])

    def test_update_rejects_nonfinite_or_nonpositive_timeout_before_native_commands(self):
        self.native('codex', self.native_steps('codex'))
        for value in ('nan', 'inf', '-inf', '0', '-1', 'not-a-number'):
            with self.subTest(timeout=value):
                result = subprocess.run(
                    [sys.executable, str(CLI), 'update', '--source', str(self.source),
                     '--installed', str(self.installed), '--harness', 'codex',
                     '--marketplace', 'fixture', f'--timeout-seconds={value}'],
                    env=self.native_env, capture_output=True, text=True, timeout=3)
                self.assertEqual(result.returncode, 2)
                self.assertIn('timeout must be a positive finite number', result.stderr)
                self.assertEqual(result.stdout, '')
                self.assertEqual(self.recorded_commands(), [])

    def test_update_rejects_invalid_native_json_and_identity(self):
        codex = json.loads(self.native_steps('codex')[-1]['stdout'])
        cases = [('codex', 1, 'not JSON', 'not valid JSON'),
                 ('codex', 1, '[]', 'native add identity/version'),
                 ('claude', 0, 'not JSON', 'not valid JSON'),
                 ('claude', 0, '{}', 'must be a JSON array'),
                 ('claude', 0, '[null]', 'must be a JSON array'),
                 ('claude', 3, 'not JSON', 'not valid JSON'),
                 ('claude', 3, '[]', 'expected exactly one user installation')]
        for field, value in [('pluginId', 'wrong@fixture'), ('name', 'wrong'),
                             ('marketplaceName', 'wrong'), ('version', '0.9.0')]:
            cases.append(('codex', 1, json.dumps({**codex, field: value}), 'native add identity/version'))
        for path in ('', 'relative/cache'):
            cases.append(('codex', 1, json.dumps({**codex, 'installedPath': path}), 'absolute installedPath'))
        user = json.loads(self.native_steps('claude')[-1]['stdout'])[0]
        for field, value, cause in [('id', 'sample@other', 'expected exactly one user installation'),
                                    ('scope', 'project', 'expected exactly one user installation'),
                                    ('version', '0.9.0', 'user installation version differs'),
                                    ('readFromFolder', str(self.source), 'folder-backed user installation')]:
            cases.append(('claude', 3, json.dumps([{**user, field: value}]), cause))
        for harness, index, response, cause in cases:
            with self.subTest(harness=harness, index=index, response=response):
                steps = self.native_steps(harness)
                steps[index]['stdout'] = response
                self.native(harness, steps)
                code, result = self.update(harness)
                self.assertEqual(code, 1)
                self.assertEqual(result['status'], 'failed')
                self.assertIn(cause, result['error'])
                self.assertTrue(result['repair'])
                self.assertEqual(self.recorded_commands(), [step['args'] for step in steps[:index + 1]])

    def test_missing_base_fails(self):
        code, _ = self.run_cli('release', '--repo', str(self.repo), '--base', 'missing')
        self.assertEqual(code, 1)


if __name__ == '__main__':
    unittest.main()
