#!/usr/bin/env python3
"""Release metadata checks and read-only installation verification for native plugins."""
import argparse
import json
import math
from pathlib import Path
import re
import subprocess
import sys

DEFAULT_NATIVE_TIMEOUT_SECONDS = 300


def git(root, *args):
    return subprocess.check_output(['git', '-C', str(root), *args], text=True, stderr=subprocess.PIPE).strip()


def metadata(source):
    result = {}
    for harness in ('claude', 'codex'):
        path = source / f'.{harness}-plugin/plugin.json'
        if path.exists():
            result[harness] = json.loads(path.read_text())
    if not result:
        raise ValueError(f'No native plugin manifests in {source}')
    identities = {(m['name'], m['version']) for m in result.values()}
    if len(identities) != 1:
        raise ValueError(f'Native manifests disagree in {source}')
    name, version = identities.pop()
    if not re.fullmatch(r'(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)', version):
        raise ValueError(f'{name}: version must be a stable major.minor.patch')
    return result, name, version


def version_tuple(version):
    return tuple(map(int, version.split('.')))


def release(root, base):
    git(root, 'rev-parse', '--verify', base + '^{commit}')
    catalogs = {'claude': '.claude-plugin/marketplace.json', 'codex': '.agents/plugins/marketplace.json'}
    published = {}
    for harness, file in catalogs.items():
        catalog = json.loads((root / file).read_text())
        names = set()
        for entry in catalog['plugins']:
            name = entry['name']
            if name in names:
                raise ValueError(f'{file}: duplicate plugin {name}')
            names.add(name)
            spec = entry['source']
            if isinstance(spec, dict):
                if spec.get('source') != 'local':
                    raise ValueError(f'{file}: unsupported source for {name}')
                spec = spec['path']
            source = (root / spec).resolve()
            if not source.is_relative_to(root):
                raise ValueError('Catalog source escapes repository')
            manifests, actual_name, version = metadata(source)
            if actual_name != name or harness not in manifests:
                raise ValueError(f'{file}: {name} lacks matching {harness} metadata')
            if 'version' in entry and entry['version'] != version:
                raise ValueError(f'{file}: catalog version disagrees for {name}')
            published.setdefault(source, set()).add(harness)
    if not published:
        raise ValueError('No published plugins')
    rows = []
    for source, harnesses in published.items():
        manifests, name, version = metadata(source)
        if set(manifests) != harnesses:
            raise ValueError(f'{name}: native manifest has no matching catalog entry')
        relative = source.relative_to(root).as_posix()
        changed = bool(git(root, 'diff', base, '--', relative))
        # A newly published plugin has no previous version to increment.
        previous_versions = []
        for harness in ('claude', 'codex'):
            old_file = f'{relative}/.{harness}-plugin/plugin.json'
            exists = subprocess.run(['git', '-C', str(root), 'cat-file', '-e', f'{base}:{old_file}'], capture_output=True).returncode == 0
            if exists:
                previous_versions.append(json.loads(git(root, 'show', f'{base}:{old_file}'))['version'])
        if previous_versions:
            old = max(previous_versions, key=version_tuple)
            if changed and version_tuple(version) <= version_tuple(old):
                raise ValueError(f'{name}: shipped files changed; bump version above {old}')
        rows.append({'plugin': name, 'version': version, 'changed': changed})
    return {'status': 'passed', 'base': git(root, 'rev-parse', base), 'plugins': rows}


def verify(source, installed, harness):
    manifests, name, version = metadata(source)
    if harness not in manifests:
        raise ValueError(f'{name}: no {harness} manifest')
    actual = json.loads((installed / f'.{harness}-plugin/plugin.json').read_text())
    if (actual['name'], actual['version']) != (name, version):
        raise ValueError(f'{name}: installed name/version differs from source {version}')
    repo = Path(git(source, 'rev-parse', '--show-toplevel')).resolve()
    relative = source.relative_to(repo)
    if git(repo, 'status', '--porcelain', '--', str(relative)):
        raise ValueError('Expected source has uncommitted changes; commit or use a clean checkout')
    files = subprocess.check_output(['git', '-C', str(repo), 'ls-files', '-z', '--', str(relative)]).decode().split('\0')
    checked = 0
    mismatches = []
    for file in filter(None, files):
        expected = repo / file
        target = installed / expected.relative_to(source)
        if expected.is_symlink():
            match = target.is_symlink() and expected.readlink() == target.readlink()
        else:
            match = target.is_file() and not target.is_symlink() and expected.read_bytes() == target.read_bytes()
            if match:
                match = (expected.stat().st_mode & 0o111) == (target.stat().st_mode & 0o111)
        if not match:
            mismatches.append(expected.relative_to(source).as_posix())
        checked += 1
    if not checked:
        raise ValueError('Expected source has no tracked files')
    if mismatches:
        raise ValueError(f'{name}: installed files differ: ' + ', '.join(mismatches[:10]))
    return {'status': 'passed', 'plugin': name, 'harness': harness, 'version': version,
            'source_commit': git(repo, 'rev-parse', 'HEAD'), 'files_checked': checked,
            'installed': str(installed), 'activation': 'not_verified'}


def run_native(command, json_output=False, timeout_seconds=DEFAULT_NATIVE_TIMEOUT_SECONDS):
    label = ' '.join(command)
    try:
        result = subprocess.run(command, stdin=subprocess.DEVNULL, capture_output=True, text=True,
                                timeout=timeout_seconds)
    except subprocess.TimeoutExpired:
        raise ValueError(f'Native update timed out after {timeout_seconds:g} seconds: {label}; '
                         'outcome is unknown. Inspect native state before retrying.') from None
    if result.returncode:
        raise ValueError(f'Native update failed: {label}; inspect it using the native CLI')
    if json_output:
        try:
            return json.loads(result.stdout)
        except ValueError:
            raise ValueError(f'Native response is not valid JSON: {label}; inspect it using the native CLI') from None


def claude_user_install(selector, timeout_seconds):
    records = run_native(['claude', 'plugin', 'list', '--json'], json_output=True, timeout_seconds=timeout_seconds)
    if not isinstance(records, list) or any(not isinstance(row, dict) for row in records):
        raise ValueError('Native Claude inventory must be a JSON array; inspect claude plugin list --json')
    matches = [row for row in records if row.get('id') == selector and row.get('scope') == 'user']
    if len(matches) != 1:
        raise ValueError(f'{selector}: expected exactly one user installation; inspect claude plugin list --json')
    record = matches[0]
    if record.get('readFromFolder'):
        raise ValueError(f'{selector}: folder-backed user installation is unsupported; use its native folder refresh route')
    path = record.get('installPath')
    if not isinstance(path, str) or not path or not Path(path).is_absolute():
        raise ValueError(f'{selector}: user installation lacks an absolute installPath; inspect claude plugin list --json')
    return record


def update(source, installed, harness, marketplace, timeout_seconds=DEFAULT_NATIVE_TIMEOUT_SECONDS):
    # Native managers own install state. The verifier owns the success condition.
    _, name, version = metadata(source)
    if git(source, 'status', '--porcelain', '--', '.'):
        raise ValueError('Expected source has uncommitted changes; commit or use a clean checkout')
    expected_commit = git(source, 'rev-parse', 'HEAD')
    selector = f'{name}@{marketplace}'
    if harness == 'claude':
        before = claude_user_install(selector, timeout_seconds)
        if Path(before['installPath']).resolve() != installed:
            raise ValueError(f'{selector}: user installation does not match --installed; supply its user-scoped installPath')
        run_native(['claude', 'plugin', 'marketplace', 'update', marketplace], timeout_seconds=timeout_seconds)
        run_native(['claude', 'plugin', 'update', selector, '--scope', 'user', '--json'], timeout_seconds=timeout_seconds)
        current = claude_user_install(selector, timeout_seconds)
        if current.get('version') != version:
            raise ValueError(f'{selector}: user installation version differs from source {version}; inspect the native inventory')
        current_path = Path(current['installPath']).resolve()
    else:
        run_native(['codex', 'plugin', 'marketplace', 'upgrade', marketplace, '--json'], timeout_seconds=timeout_seconds)
        current = run_native(['codex', 'plugin', 'add', selector, '--json'], json_output=True, timeout_seconds=timeout_seconds)
        if (not isinstance(current, dict) or current.get('pluginId') != selector
                or current.get('name') != name or current.get('marketplaceName') != marketplace
                or current.get('version') != version):
            raise ValueError(f'{selector}: native add identity/version differs from source; inspect codex plugin add output')
        path = current.get('installedPath')
        if not isinstance(path, str) or not path or not Path(path).is_absolute():
            raise ValueError(f'{selector}: native add lacks an absolute installedPath; inspect codex plugin add output')
        current_path = Path(path).resolve()
    if git(source, 'rev-parse', 'HEAD') != expected_commit:
        raise ValueError('Expected source changed during update; use a clean checkout of the intended release')
    return verify(source, current_path, harness)


def positive_timeout(value):
    try:
        seconds = float(value)
    except ValueError:
        raise argparse.ArgumentTypeError('timeout must be a positive finite number') from None
    if not math.isfinite(seconds) or seconds <= 0:
        raise argparse.ArgumentTypeError('timeout must be a positive finite number')
    return seconds


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    sub = parser.add_subparsers(dest='command', required=True)
    check = sub.add_parser('release')
    check.add_argument('--repo', type=Path, default=Path.cwd())
    check.add_argument('--base', required=True)
    for mode in ('verify', 'update'):
        install = sub.add_parser(mode)
        install.add_argument('--source', type=Path, required=True)
        install.add_argument('--installed', type=Path, required=True)
        install.add_argument('--harness', choices=['claude', 'codex'], required=True)
        if mode == 'update':
            install.add_argument('--marketplace', required=True)
            install.add_argument('--timeout-seconds', type=positive_timeout, default=DEFAULT_NATIVE_TIMEOUT_SECONDS,
                                 help='per-native-command timeout in seconds (default: %(default)s)')
    args = parser.parse_args()
    try:
        if args.command == 'release':
            result = release(args.repo.resolve(), args.base)
        elif args.command == 'update':
            result = update(args.source.resolve(), args.installed.resolve(), args.harness, args.marketplace, args.timeout_seconds)
        else:
            result = verify(args.source.resolve(), args.installed.resolve(), args.harness)
        print(json.dumps(result))
        return 0
    except (ValueError, OSError, KeyError, subprocess.CalledProcessError) as error:
        print(json.dumps({'status': 'failed', 'error': str(error), 'repair': 'Reconcile source metadata, bump a changed release, or refresh and reinstall the named plugin using native commands. Then rerun this check.'}))
        return 1


if __name__ == '__main__':
    sys.exit(main())
