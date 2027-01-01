#!/usr/bin/env python3
"""Preview or install, enable and verify the plugins in the trusted checkout."""
import argparse
import json
import re
import subprocess
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
FOLDER = Path.home() / '.config/pi/plugins'


def cli(*args):
    return subprocess.check_output(['pi-roam', *args], text=True).strip()


def sources():
    rows = json.loads(cli('plugin', 'sources', '--json'))['sources']
    return {name: row for row in rows for name in row['plugins']}


def plugins():
    return {p['name']: p for p in json.loads(cli('plugin', 'list', '--json'))['plugins']}


def enabled(p):
    switch = p['switch']
    return switch.get('on', switch['kind'] == 'required')


def source_spec(name, src):
    if src['kind'] == 'dir':
        folder = (ROOT / src['path']).resolve()
        if folder.parent != ROOT / 'plugins':
            raise SystemExit(f'{name}: expected a directory under plugins/')
        meta = json.loads((folder / 'plugin.json').read_text())
        if meta['name'] != name or meta.get('version') != src['version']:
            raise SystemExit(f'{name}: plugin.json does not match the manifest')
        return str(folder), {'kind': 'dir', 'path': str(folder)}
    if (src['kind'] == 'git' and re.fullmatch(r'https://github\.com/[\w.-]+/[\w.-]+', src['url'])
            and re.fullmatch('[a-f0-9]{40}', src['commit'])):
        return f"git:{src['url'][8:]}@{src['commit']}", {k: src[k] for k in ('kind', 'url', 'commit')}
    raise SystemExit(f'{name}: unsupported source, review manually')


def check_source(name, row, expected):
    actual = row['running'] or {}
    if row['state']['kind'] != 'ready' or not expected.items() <= actual.items():
        raise SystemExit(f'{name}: conflicting or unready source; review pi-roam plugin sources')


def prepare_dependencies(folder, apply):
    deps = json.loads((folder / 'package.json').read_text()).get('dependencies', {})
    modules = folder / 'node_modules'
    if all((modules / name / 'package.json').is_file() for name in deps):
        return
    if modules.exists():
        raise SystemExit(f'Incomplete dependencies in {folder}; review node_modules before running npm ci')
    print(f'Install locked runtime dependencies: {folder.name}', flush=True)
    if apply:
        subprocess.run(['npm', 'ci', '--omit=dev', '--ignore-scripts', '--no-audit', '--no-fund'],
                       cwd=folder, check=True)


def link_plugins(rows, installed, apply):
    """Link plugins whose bare folder name decides their order; a plugin source would load them as dir-<name>-<hash>."""
    missing = []
    for p in rows:
        folder = Path(source_spec(p['name'], p['source'])[0])
        link = FOLDER / folder.name
        if p['name'] in installed:
            raise SystemExit(f"{p['name']}: remove its plugin source first; it must be linked from {FOLDER}")
        if link.resolve() == folder and link.exists():
            continue
        if link.exists() or link.is_symlink():
            raise SystemExit(f'{link}: already exists; review it first')
        missing.append((link, folder))
    for link, folder in missing:
        print(f'Link: {link} -> {folder}', flush=True)
        if apply:
            FOLDER.mkdir(parents=True, exist_ok=True)
            link.symlink_to(folder)
    if apply and missing:
        subprocess.run(['pi-roam', 'apply'], check=True)
    return bool(missing)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--apply', action='store_true', help='install missing plugins and enable them')
    apply = parser.parse_args().apply
    manifest = json.loads((ROOT / 'manifests/installed.json').read_text())
    version = cli('--version')
    if version != manifest['version']:
        print(f"Warning: Pi Roam {version}; setup recorded on {manifest['version']}")
    wanted = {p['name']: source_spec(p['name'], p['source']) for p in manifest['plugins']
              if p['enabled'] and p['source']['layer'] == 'app'}
    linked = [p for p in manifest['plugins'] if p['enabled'] and p['source']['layer'] == 'folder']
    installed = sources()
    unlinked = link_plugins(linked, installed, apply)
    live = plugins()
    missing = set()
    for name, (spec, expected) in wanted.items():
        if name in installed:
            check_source(name, installed[name], expected)
        elif name in live:
            raise SystemExit(f'{name}: already provided by a different source')
        else:
            missing.add(spec)
    for spec in sorted(missing):
        if spec.startswith('/'):
            prepare_dependencies(Path(spec), apply)
    for spec in sorted(missing):
        print('Install:', spec, flush=True)
        if apply:
            subprocess.run(['pi-roam', 'plugin', 'install', spec, '--yes'], check=True)
    if apply and missing:
        installed, live = sources(), plugins()
    disabled = []
    for name, (_, expected) in wanted.items():
        if name in installed:
            check_source(name, installed[name], expected)
            if name in live and not enabled(live[name]):
                disabled.append(name)
    disabled += [p['name'] for p in linked if p['name'] in live and not enabled(live[p['name']])]
    if disabled:
        print('Enable:', ', '.join(disabled), flush=True)
        if apply:
            subprocess.run(['pi-roam', 'plugin', 'on', *disabled, '--only'], check=True)
            live = plugins()
    if not apply and (missing or unlinked or disabled):
        print('Preview only. Run with --apply to install, enable and verify.')
        return
    failures = []
    names = [*wanted, *(p['name'] for p in linked)]
    for name in names:
        p = live.get(name)
        if (name in wanted and name not in installed) or not p or not enabled(p) or p['state'] != 'loaded':
            failures.append(f"{name}: {p['state'] if p else 'missing'}")
    if failures:
        raise SystemExit('Not ready:\n' + '\n'.join(failures))
    print(f'Verified {len(names)} plugins: installed, enabled and loaded.')


if __name__ == '__main__':
    try:
        main()
    except subprocess.CalledProcessError as error:
        raise SystemExit(f'Failed: {" ".join(error.cmd)}') from None
