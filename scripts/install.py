#!/usr/bin/env python3
"""Install the plugins in this checkout on the default Pi. Without flags, only inspect."""
import argparse
import json
import subprocess
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
PLUGINS = ROOT / 'plugins'


def cli(*args):
    subprocess.run(['pi-roam', *args], check=True)


def rows(command, key):
    return json.loads(subprocess.check_output(['pi-roam', 'plugin', command, '--json']))[key]


def sources():
    return {s['source']: s for s in rows('sources', 'sources')}


def local_plugins():
    found = {}
    for meta in sorted(PLUGINS.glob('*/*/plugin.json')):
        name = json.loads(meta.read_text())['name']
        if name in found:
            raise SystemExit(f'Duplicate plugin: {name}')
        found[name] = meta.parent
    if not found:
        raise SystemExit('No plugins found under plugins/<group>/<plugin>/')
    return found


def prepare(folder, clean):
    # Deployments refresh runtime dependencies before starting Pi. A live Apply
    # only bootstraps missing installs; leave a developer's node_modules alone.
    package = folder / 'package.json'
    deps = package.exists() and json.loads(package.read_text()).get('dependencies')
    if deps and (clean or not (folder / 'node_modules').exists()):
        print(f'Install runtime dependencies: {folder.name}', flush=True)
        subprocess.run(['npm', 'ci', '--omit=dev', '--ignore-scripts', '--no-audit', '--no-fund'],
                       cwd=folder, check=True)
    if not clean and (folder / 'setup.sh').is_file():
        subprocess.run(['sh', 'setup.sh'], cwd=folder, check=True)


def link_first(folder, apply):
    # Agent Messages has to sort before Pi's own agent-to-agent card.
    link = Path.home() / '.config/pi/plugins' / folder.name
    if link.is_symlink():
        if link.resolve() == folder:
            return
        if link.resolve().is_relative_to(PLUGINS) and not link.exists():
            if apply:
                link.unlink()
        else:
            raise SystemExit(f'Unexpected link: {link}')
    elif link.exists():
        raise SystemExit(f'Already exists: {link}')
    print(f'Link {link} -> {folder}', flush=True)
    if apply:
        link.parent.mkdir(parents=True, exist_ok=True)
        link.symlink_to(folder)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    mode = parser.add_mutually_exclusive_group()
    mode.add_argument('--prepare', action='store_true', help='refresh dependencies with Pi stopped')
    mode.add_argument('--apply', action='store_true', help='install, update, enable and verify on the running Pi')
    args = parser.parse_args()
    local = local_plugins()
    external = [line.strip() for line in (ROOT / 'external-plugins.txt').read_text().splitlines()
                if line.strip() and not line.lstrip().startswith('#')]
    if args.prepare or args.apply:
        for folder in local.values():
            prepare(folder, args.prepare)
    if args.prepare:
        return

    registered = sources()
    wanted = []
    for name, folder in local.items():
        if name == 'catherder.agent-messages':
            link_first(folder, args.apply)
        else:
            wanted.append(f'dir:{folder}')
    # Pi stores absolute folder paths. Drop a missing path when the same plugin
    # directory moved to a different group; never remove someone else's source.
    names = {folder.name for folder in local.values()}
    for spec, row in registered.items():
        if not spec.startswith('dir:') or row['listing']['layer'] != 'app':
            continue
        old = Path(spec[4:])
        if old.is_relative_to(PLUGINS) and old.name in names and not (old / 'plugin.json').exists():
            print(f'Unregister moved folder: {old}', flush=True)
            if args.apply:
                cli('plugin', 'remove', spec)

    for spec in wanted + external:
        existing = registered.get(spec)
        if existing and spec in external and existing['pinned']:
            print(f'Follow upstream: {spec}', flush=True)
            if args.apply:
                cli('plugin', 'remove', spec)
            existing = None
        if not existing:
            print(f'Install: {spec}', flush=True)
            if args.apply:
                cli('plugin', 'install', spec.removeprefix('dir:'), '--yes')
        elif args.apply and spec in external:
            cli('plugin', 'update', spec)
    if args.apply:
        cli('apply')
        registered = sources()

    expected = set(local)
    problems = []
    for spec in wanted + external:
        source = registered.get(spec)
        if not source or source['state']['kind'] != 'ready' or not source['plugins']:
            problems.append(f'{spec}: missing or not ready')
        elif spec in external:
            expected.update(source['plugins'])
    live = {p['name']: p['state'] for p in rows('list', 'plugins')}
    disabled = sorted(name for name in expected if live.get(name) == 'off')
    if args.apply and disabled:
        cli('plugin', 'on', *disabled, '--only')
        live = {p['name']: p['state'] for p in rows('list', 'plugins')}
    problems.extend(f'{name}: {live.get(name, "missing")}' for name in sorted(expected) if live.get(name) != 'loaded')
    if problems:
        raise SystemExit('Not ready:\n' + '\n'.join(problems))
    print(f'Verified {len(expected)} plugins: installed, enabled and loaded.')


if __name__ == '__main__':
    try:
        main()
    except subprocess.CalledProcessError as error:
        raise SystemExit(f'Failed: {" ".join(error.cmd)}') from None
