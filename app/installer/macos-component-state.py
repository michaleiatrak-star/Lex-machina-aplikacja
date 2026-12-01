"""Check installed components against the last successful installation before reusing them.
No networking, imports of ML libraries, or writes to user documents.
"""
import hashlib
import json
from pathlib import Path
import sys


def healthy(root, lock, prefix):
    rows = [r for r in lock.get('files', []) if r['path'].startswith(prefix + '/')]
    if not rows:
        return False
    for row in rows:
        file = root / row['path']
        if not file.is_relative_to(root) or '..' in Path(row['path']).parts:
            return False
        try:
            if file.stat().st_size != row['bytes']:
                return False
            with file.open('rb') as stream:
                if hashlib.file_digest(stream, 'sha256').hexdigest() != row['sha256']:
                    return False
        except OSError:
            return False
    return True


def can_retain_document_tools(root, manifest):
    try:
        lock = json.loads((root / 'component-lock.json').read_text())
    except (OSError, ValueError):
        return False
    if lock.get('setupTier', 'full') != 'full':
        return False
    if any(lock.get('installerInputs', {}).get(name) != manifest['runtime'][name]
           for name in ('node', 'python')):
        return False
    wanted = {key: manifest['models'].get(key) for key in ('paddle', 'stanza')}
    # Legacy installers pinned these Stanza settings implicitly.
    if lock.get('documentModels', {**wanted, 'stanza': {'language': 'pl', 'processors': 'tokenize,ner'}}) != wanted:
        return False
    prefixes = [f'models/paddle/official_models/{name}' for name in wanted['paddle']]
    if not all(healthy(root, lock, prefix) for prefix in [*prefixes, 'models/stanza']):
        return False
    rows = {row['path'] for row in lock.get('files', [])}
    if not all(f'{prefix}/{file}' in rows for prefix in prefixes
               for file in ('inference.pdiparams', 'inference.yml')):
        return False
    return all(any(name.startswith(f'models/stanza/pl/{kind}/') and name.endswith('.pt') for name in rows)
               for kind in ('tokenize', 'ner', 'pretrain'))


def main():
    root, manifest_path, component = Path(sys.argv[1]), Path(sys.argv[2]), sys.argv[3]
    try:
        manifest = json.loads(manifest_path.read_text())
    except (OSError, ValueError):
        return 1
    if component == 'retain-document-tools':
        return 0 if can_retain_document_tools(root, manifest) else 1
    desired = manifest['runtime'].get(component)
    for receipt in ('component-lock.json', 'base-component-lock.json'):
        try:
            lock = json.loads((root / receipt).read_text())
        except (OSError, ValueError):
            continue
        previous = lock.get('installerInputs', {})
        if component in previous and previous[component] != desired:
            continue
        if healthy(root, lock, component):
            return 0
    return 1


if __name__ == '__main__':
    sys.exit(main())
