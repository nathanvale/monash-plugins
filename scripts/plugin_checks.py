#!/usr/bin/env python3
"""Release metadata checks and read-only installation verification for native plugins."""
import argparse
import json
from pathlib import Path
import re
import subprocess
import sys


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
        old_file = f'{relative}/.{next(iter(manifests))}-plugin/plugin.json'
        exists = subprocess.run(['git', '-C', str(root), 'cat-file', '-e', f'{base}:{old_file}'], capture_output=True).returncode == 0
        if exists:
            old = json.loads(git(root, 'show', f'{base}:{old_file}'))['version']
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
                match = bool(expected.stat().st_mode & 0o111) == bool(target.stat().st_mode & 0o111)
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


def update(source, installed, harness, marketplace):
    # Native managers own install state. The verifier owns the success condition.
    _, name, _ = metadata(source)
    if git(source, 'status', '--porcelain', '--', '.'):
        raise ValueError('Expected source has uncommitted changes; commit or use a clean checkout')
    expected_commit = git(source, 'rev-parse', 'HEAD')
    selector = f'{name}@{marketplace}'
    commands = ([['claude', 'plugin', 'marketplace', 'update', marketplace],
                 ['claude', 'plugin', 'update', selector, '--scope', 'user', '--json']]
                if harness == 'claude' else
                [['codex', 'plugin', 'marketplace', 'upgrade', marketplace, '--json'],
                 ['codex', 'plugin', 'add', selector, '--json']])
    for command in commands:
        result = subprocess.run(command, stdin=subprocess.DEVNULL, capture_output=True, text=True)
        if result.returncode:
            raise ValueError(f'Native update failed: {command[0]} {command[1]} {command[2]}; inspect it using the native CLI')
    if git(source, 'rev-parse', 'HEAD') != expected_commit:
        raise ValueError('Expected source changed during update; use a clean checkout of the intended release')
    return verify(source, installed, harness)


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
    args = parser.parse_args()
    try:
        if args.command == 'release':
            result = release(args.repo.resolve(), args.base)
        elif args.command == 'update':
            result = update(args.source.resolve(), args.installed.resolve(), args.harness, args.marketplace)
        else:
            result = verify(args.source.resolve(), args.installed.resolve(), args.harness)
        print(json.dumps(result))
        return 0
    except (ValueError, OSError, KeyError, subprocess.CalledProcessError) as error:
        print(json.dumps({'status': 'failed', 'error': str(error), 'repair': 'Reconcile source metadata, bump a changed release, or refresh and reinstall the named plugin using native commands. Then rerun this check.'}))
        return 1


if __name__ == '__main__':
    sys.exit(main())
