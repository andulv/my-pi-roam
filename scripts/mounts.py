"""Manage the optional host-only Compose override for one Pi."""
import argparse
import os
import re
import tempfile
from pathlib import Path

try:
    import yaml
except ImportError:
    raise SystemExit('Mount commands require PyYAML (Fedora: sudo dnf install python3-pyyaml)')

cli = argparse.ArgumentParser(prog='./deploy.sh')
commands = cli.add_subparsers(dest='action', required=True)
for command in ('mount', 'mounts', 'unmount'):
    parser = commands.add_parser(command)
    parser.add_argument('instance')
    if command == 'mount':
        parser.add_argument('source', type=Path)
        parser.add_argument('--as', dest='folder')
        parser.add_argument('--ro', action='store_true')
    if command == 'unmount':
        parser.add_argument('folder')
args = cli.parse_args()
root = Path(__file__).resolve().parents[1]
instance = root / 'instances' / args.instance
file = instance / 'mounts.yaml'
if (not re.fullmatch('[a-z0-9][a-z0-9_-]{0,47}', args.instance)
        or instance.resolve() != instance or not (instance / '.env').is_file() or file.is_symlink()):
    cli.error('Invalid instance or symlinked mount configuration')

volumes = []
doc = {'services': {'pi-roam': {'volumes': volumes}}}
if file.exists():
    try:
        current = yaml.safe_load(file.read_text())
        existing = current['services']['pi-roam']['volumes']
        if not isinstance(existing, list) or not all(isinstance(v, dict) and v.get('type') == 'bind'
                and 'source' in v and 'target' in v for v in existing):
            raise ValueError
        volumes.extend(existing)
        if doc != current:
            raise ValueError
    except (yaml.YAMLError, TypeError, KeyError, ValueError):
        cli.error('Expected a mounts-only Compose file using long bind syntax; edit it manually')

if args.action == 'mounts':
    for v in volumes:
        print(f"{'ro' if v.get('read_only') else 'rw'}  {v['source']} -> {v['target']}")
    if not volumes:
        print('No extra mounts configured.')
    raise SystemExit

folder = args.folder if args.folder is not None else args.source.name
if not re.fullmatch('[A-Za-z0-9_][A-Za-z0-9_.-]*', folder):
    cli.error('Use a simple folder name (use --as for spaces or hidden paths)')
target = '/work/' + folder
matches = [v for v in volumes if v['target'] == target]
if args.action == 'mount':
    source = args.source.resolve()
    if not args.source.is_absolute() or not source.is_dir() or any(c in str(source) for c in '$\n\r'):
        cli.error('Provide an existing absolute host directory without $ or line breaks')
    if source == root or root in source.parents or source in root.parents:
        cli.error('Do not share the deployment directory, its parents or its contents')
    path = instance / 'work' / folder
    if matches or path.is_symlink() or (path.exists() and (not path.is_dir() or any(path.iterdir()))):
        cli.error(f'{target} is occupied; choose a different --as name')
    # An empty placeholder avoids a root-owned mount point created by Docker.
    path.mkdir(exist_ok=True)
    volumes.append({'type': 'bind', 'source': str(source), 'target': target,
                        'read_only': args.ro, 'bind': {'create_host_path': False}})
else:
    if not matches:
        cli.error(f'No extra mount configured at {target}')
    volumes.remove(matches[0])

if volumes:
    with tempfile.NamedTemporaryFile(mode='w', dir=instance, delete=False) as tmp:
        yaml.safe_dump(doc, tmp, sort_keys=False)
    os.replace(tmp.name, file)
else:
    file.unlink()
print(f'Configuration changed. Apply with: ./deploy.sh restart {args.instance}')
