#!/usr/bin/env python3
"""Reviewable replay of approved app sources, not device policy or secrets."""
import json, re, shlex, subprocess, argparse
from pathlib import Path
args = argparse.ArgumentParser()
args.add_argument('--apply',action='store_true')
root = Path(__file__).resolve().parents[1]
apply = args.parse_args().apply
snapshot = json.loads((root/'manifests/installed.json').read_text())
existing = json.loads(subprocess.check_output(['pi-roam','plugin','sources','--json']))['sources']
installed = {name:s for s in existing for name in s['plugins']}
plan = []
for plugin in snapshot['plugins']:
    name, src = plugin['name'], plugin['source']
    if src.get('layer') != 'app' or not plugin['enabled']:
        continue
    if src['kind']=='dir':
        folder = (root/src['path']).resolve()
        if folder.parent != root/'plugins' or json.loads((folder/'plugin.json').read_text())['name'] != name:
            raise SystemExit('Check plugin directory: '+name)
        spec = str(folder)
    elif src['kind']=='git' and re.fullmatch(r'https://github\.com/[\w.-]+/[\w.-]+',src['url']) and re.fullmatch('[a-f0-9]{40}',src['commit']):
        spec = 'git:'+src['url'][8:]+'@'+src['commit']
    else:
        raise SystemExit('Manual install required: '+name)
    if name in installed:
        current = installed[name]
        actual = current['running'] or {}
        if current['state']['kind']!='ready':
            print(name, current['state']['kind'], '(review in Plugins)')
        if any(src.get(k)!=actual.get(k) for k in ('kind','url','commit')) or (src['kind']=='dir' and actual.get('path')!=spec):
            raise SystemExit('Existing source differs; review '+name)
        continue
    plan.append(['pi-roam','plugin','install',spec,'--yes'])
for cmd in plan:
    print(shlex.join(cmd),flush=True)
    if apply:
        subprocess.run(cmd,check=True)
if not plan:
    print('All enabled app sources already registered at expected paths or revisions.')
