#!/usr/bin/env python3
"""Record non-bundled plugin sources for install.py."""
import json, re, subprocess
from pathlib import Path
root = Path(__file__).resolve().parents[1]
def cli(*args):
    return json.loads(subprocess.check_output(['pi-roam', *args, '--json']))
version = subprocess.check_output(['pi-roam','--version'],text=True).strip()
sources = {}
for s in cli('plugin','sources')['sources']:
    a = s['running'] or s['wanted'] or {}
    info = dict(layer=s['listing']['layer'], kind=a.get('kind'))
    if a.get('kind') == 'dir':
        path = Path(a['path'])
        info['path'] = str(path.relative_to(root)) if path.is_relative_to(root) else str(path)
        if (path/'plugin.json').is_file():
            info['version'] = json.loads((path/'plugin.json').read_text()).get('version')
    elif a.get('kind') == 'git':
        if not re.fullmatch(r'https://github\.com/[\w.-]+/[\w.-]+',a['url']):
            raise SystemExit('Review unfamiliar Git URL before exporting')
        info.update(url=a['url'], commit=a['commit'], pinned=s['pinned'])
    elif a.get('kind') == 'npm':
        info.update(package=a['name'], version=a['version'])
    for name in s['plugins']:
        sources[name] = info
# Plugins linked from this checkout into the owner's plugins folder (their folder name decides their order).
for link in sorted((Path.home()/'.config/pi/plugins').glob('*')):
    path = link.resolve()
    if path.parent == root/'plugins' and (path/'plugin.json').is_file():
        meta = json.loads((path/'plugin.json').read_text())
        sources[meta['name']] = dict(layer='folder', kind='dir', path=str(path.relative_to(root)), version=meta.get('version'))
plugins = []
for p in cli('plugin', 'list')['plugins']:
    if p['origin'] == 'earendil':
        continue
    name = p['name']
    if name not in sources:
        raise SystemExit(f'No registered source for {name}; review before refreshing')
    enabled = p['switch'].get('on', p['switch']['kind'] == 'required')
    plugins.append(dict(name=name, enabled=enabled, source=sources[name]))

manifest = root / 'manifests/installed.json'
manifest.write_text(json.dumps(dict(version=version, plugins=plugins), indent=2) + '\n')
