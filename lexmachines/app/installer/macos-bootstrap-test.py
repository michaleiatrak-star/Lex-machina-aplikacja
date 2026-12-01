"""Synthetic macOS installation tests. No real downloads, Keychain or user data."""
import hashlib
import json
import os
from pathlib import Path
import shutil
import subprocess
import sys
import tarfile
import tempfile
import unittest

INSTALLER = Path(__file__).resolve().parent

class BootstrapTests(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory(prefix='lex-bootstrap-')
        self.base = Path(self.temp.name)
        self.code = self.base / 'code with spaces'
        self.root = self.base / 'components with spaces'
        self.code.mkdir(); self.root.mkdir()
        bootstrap = self.code / 'bootstrap'; bootstrap.mkdir()
        for name in ('macos-online-bootstrap.sh', 'macos-component-state.py', 'macos-model-state.py', 'generate-component-lock.py'):
            shutil.copy(INSTALLER / name, bootstrap / name)
        (bootstrap / 'verify-python-package-set.py').write_text('import os,sys\nsys.exit(int(os.environ.get("TEST_PACKAGES_FAIL", "0")))\n')
        (bootstrap / 'prefetch-release-models.py').write_text('''import os,sys
from pathlib import Path
root=Path(sys.argv[1])
(root/'prefetch-called').write_text(os.environ.get('LEX_PREFETCH_SKIP_STANZA',''))
for file in ('inference.pdiparams','inference.yml'):
 p=root/'paddle/official_models/UVDoc'/file
 p.parent.mkdir(parents=True,exist_ok=True);p.write_text('valid')
''')
        self.executable(self.root / 'node/bin/node', '#!/bin/bash\necho v24.21.0\n')
        self.executable(self.root / 'python/bin/python3', f'''#!/bin/bash
if [ "$1" = --version ]; then echo 'Python 3.13.16'; exit 0; fi
if [ "$1" = -X ]; then shift 2; fi
if [ "$1" = -m ] && [ "$2" = pip ]; then
  if [ "$3" = install ]; then
    printf '%s\n' "$@" > "${{TEST_PIP_LOG:-/dev/null}}"
    exit 1
  fi
  exit 0
fi
exec '{sys.executable}' "$@"
''')
        self.executable(self.root / 'python/bin/uvx', '#!/bin/bash\nexit 0\n')
        self.executable(self.code / 'lex-runtime-sidecar', '#!/bin/bash\nexit "${TEST_HEALTH_FAIL:-0}"\n')
        for top in ('app','corpus','ocr','privacy','storage'):
            (self.code / top).mkdir(); (self.code / top / 'file').write_text('code')
        self.names = ['PP-LCNet_x1_0_doc_ori','UVDoc','PP-LCNet_x1_0_textline_ori','PP-OCRv6_medium_det','PP-OCRv6_medium_rec']
        for name in self.names:
            for file in ('inference.pdiparams','inference.yml'):
                p=self.root/'models/paddle/official_models'/name/file;p.parent.mkdir(parents=True,exist_ok=True);p.write_text('valid')
        for kind in ('tokenize','ner','pretrain'):
            p=self.root/'models/stanza/pl'/kind/'default.pt';p.parent.mkdir(parents=True,exist_ok=True);p.write_text('valid')
        manifest={'applicationVersion':'0.1.70','runtime':{'node':{'version':'24.21.0','sha256':'a'*64,'url':'https://invalid.test/node'},'python':{'version':'3.13.16','sha256':'b'*64,'url':'https://invalid.test/python'}},'models':{'paddle':self.names,'stanza':{'language':'pl','processors':'tokenize,ner'}}}
        (self.code/'release-source.json').write_text(json.dumps(manifest))
        (self.code/'release-requirements.txt').write_text('')
        self.bin=self.base/'bin';self.bin.mkdir()
        self.executable(self.bin/'curl', '#!/bin/bash\necho "UNEXPECTED_DOWNLOAD" >&2\nexit 99\n')
        subprocess.run([sys.executable,str(bootstrap/'generate-component-lock.py'),str(self.code),str(self.root)],check=True,capture_output=True)
    def tearDown(self):
        self.temp.cleanup()
    def executable(self,path,text):
        path.parent.mkdir(parents=True,exist_ok=True);path.write_text(text);path.chmod(0o755)
    def run_bootstrap(self, tier='full', **env):
        return subprocess.run(['/bin/bash',str(self.code/'bootstrap/macos-online-bootstrap.sh'),str(self.code),str(self.root),tier],env={**os.environ,'PATH':str(self.bin)+':'+os.environ['PATH'],**env},capture_output=True,text=True,timeout=30)
    def test_fresh_online_base_uses_only_verified_small_runtimes(self):
        archives = self.base / 'archives'; archives.mkdir()
        manifest_path = self.code / 'release-source.json'
        manifest = json.loads(manifest_path.read_text())
        for component in ('node', 'python'):
            archive = archives / (component + '.tar.gz')
            with tarfile.open(archive, 'w:gz') as tar:
                if component == 'node':
                    tar.add(self.root / 'node/bin/node', arcname='runtime/bin/node')
                else:
                    tar.add(self.root / 'python/bin/python3', arcname='runtime/bin/python3')
            manifest['runtime'][component]['sha256'] = hashlib.sha256(archive.read_bytes()).hexdigest()
        manifest_path.write_text(json.dumps(manifest))
        shutil.rmtree(self.root)
        downloads = self.base / 'downloads.log'
        self.executable(self.bin / 'curl', f'''#!/bin/bash
while [ "$#" -gt 2 ]; do shift; done
component="${{2##*/}}"
echo "$component" >> '{downloads}'
cp '{archives}/'"$component".tar.gz "$1"
''')
        result = self.run_bootstrap('base', TEST_PACKAGES_FAIL='1')
        self.assertEqual(result.returncode, 0, result.stdout + result.stderr)
        self.assertEqual(downloads.read_text().splitlines(), ['node', 'python'])
        self.assertFalse((self.root / 'models').exists())
        self.assertFalse((self.root / 'python/bin/uvx').exists())
        self.assertFalse((self.root / 'component-lock.json').exists())
        base_receipt = json.loads((self.root / 'base-component-lock.json').read_text())
        self.assertEqual(base_receipt['setupTier'], 'base')
        self.assertEqual({c['id'] for c in base_receipt['components']}, {
            'node-runtime', 'python-runtime', 'lex-runtime', 'legal-corpus', 'runtime-sidecar',
        })
        retry = self.run_bootstrap('base', TEST_PACKAGES_FAIL='1')
        self.assertEqual(retry.returncode, 0, retry.stdout + retry.stderr)
        self.assertEqual(downloads.read_text().splitlines(), ['node', 'python'])
        # A failed full installation must leave the base receipt usable.
        before = (self.root / 'base-component-lock.json').read_bytes()
        pip_log = self.base / 'pip.log'
        failed = self.run_bootstrap('full', TEST_PACKAGES_FAIL='1', TEST_PIP_LOG=str(pip_log))
        self.assertNotEqual(failed.returncode, 0)
        self.assertTrue(pip_log.exists())
        self.assertFalse((self.root / 'component-lock.json').exists())
        self.assertEqual((self.root / 'base-component-lock.json').read_bytes(), before)
        self.assertEqual(downloads.read_text().splitlines(), ['node', 'python'])
    def test_offline_bundle_ignores_base_option_and_never_falls_back_to_network(self):
        (self.code / 'offline').mkdir()
        pip_log = self.base / 'pip.log'
        missing = self.run_bootstrap('base', TEST_PACKAGES_FAIL='1', TEST_PIP_LOG=str(pip_log))
        self.assertNotEqual(missing.returncode, 0)
        self.assertIn('OFFLINE_WHEELS_MISSING', missing.stderr)
        self.assertFalse(pip_log.exists())
        (self.code / 'offline/wheels').mkdir()
        corrupt = self.run_bootstrap('base', TEST_PACKAGES_FAIL='1', TEST_PIP_LOG=str(pip_log))
        self.assertNotEqual(corrupt.returncode, 0)
        self.assertIn('--no-index', pip_log.read_text().splitlines())
        self.assertNotIn('UNEXPECTED_DOWNLOAD', corrupt.stderr)
        healthy = self.run_bootstrap('base')
        self.assertEqual(healthy.returncode, 0, healthy.stdout + healthy.stderr)
        self.assertEqual(json.loads((self.root / 'component-lock.json').read_text())['setupTier'], 'full')
        self.assertFalse((self.root / 'base-component-lock.json').exists())
    def test_ready_installation_downloads_nothing_even_without_optional_model(self):
        for _ in range(2):
            result=self.run_bootstrap()
            self.assertEqual(result.returncode,0,result.stdout+result.stderr)
            self.assertNotIn('UNEXPECTED_DOWNLOAD',result.stderr)
            self.assertFalse((self.root/'models/prefetch-called').exists())
        self.assertIn('Wszystko gotowe',json.loads((self.root/'setup-progress.json').read_text())['message'])
    def test_app_only_update_retains_previously_verified_document_tools_without_downloads(self):
        manifest_path = self.code / 'release-source.json'
        manifest = json.loads(manifest_path.read_text())
        manifest['applicationVersion'] = '0.1.71'
        manifest_path.write_text(json.dumps(manifest))
        receipt = self.root / 'component-lock.json'
        previous = json.loads(receipt.read_text())
        del previous['documentModels']  # A receipt from a release before setup tiers.
        del previous['setupTier']
        receipt.write_text(json.dumps(previous))
        result = self.run_bootstrap('base')
        self.assertEqual(result.returncode, 0, result.stdout + result.stderr)
        self.assertNotIn('UNEXPECTED_DOWNLOAD', result.stderr)
        self.assertFalse((self.root / 'models/prefetch-called').exists())
        self.assertEqual(json.loads(receipt.read_text())['applicationVersion'], '0.1.71')
        self.assertFalse((self.root / 'component-lock.candidate.json').exists())

    def test_app_only_update_never_promotes_a_damaged_full_receipt(self):
        manifest_path = self.code / 'release-source.json'
        manifest = json.loads(manifest_path.read_text())
        manifest['applicationVersion'] = '0.1.71'
        manifest_path.write_text(json.dumps(manifest))
        receipt = self.root / 'component-lock.json'
        before = receipt.read_bytes()
        damaged = self.root / 'models/paddle/official_models/UVDoc/inference.yml'
        damaged.write_text('corrupt')
        result = self.run_bootstrap('base')
        self.assertEqual(result.returncode, 0, result.stdout + result.stderr)
        self.assertEqual(receipt.read_bytes(), before)
        self.assertEqual(damaged.read_text(), 'corrupt')
        self.assertEqual(json.loads((self.root / 'base-component-lock.json').read_text())['applicationVersion'], '0.1.71')
        self.assertNotIn('UNEXPECTED_DOWNLOAD', result.stderr)
        self.assertFalse((self.root / 'models/prefetch-called').exists())

    def test_damaged_ocr_model_keeps_other_models_and_skips_stanza(self):
        damaged=self.root/'models/paddle/official_models/UVDoc/inference.yml';damaged.write_text('bad')
        untouched=self.root/'models/paddle/official_models/PP-OCRv6_medium_rec/inference.pdiparams';before=untouched.stat().st_mtime_ns
        result=self.run_bootstrap()
        self.assertEqual(result.returncode,0,result.stdout+result.stderr)
        self.assertEqual((self.root/'models/prefetch-called').read_text(),'1')
        self.assertEqual(untouched.stat().st_mtime_ns,before)
        self.assertEqual(damaged.read_text(),'valid')
    def test_package_failure_restores_previous_environment_and_receipt(self):
        old=(self.root/'component-lock.json').read_bytes()
        result=self.run_bootstrap(TEST_PACKAGES_FAIL='1')
        self.assertNotEqual(result.returncode,0)
        self.assertTrue((self.root/'python/bin/python3').exists())
        self.assertEqual((self.root/'component-lock.json').read_bytes(),old)
        self.assertFalse((self.root/'.setup-lock').exists())
    def test_incomplete_backup_never_replaces_healthy_environment(self):
        self.executable(self.bin/'ditto', '#!/bin/bash\nmkdir -p "$2"\necho partial > "$2/partial"\nexit 1\n')
        original=(self.root/'python/bin/python3').read_bytes()
        result=self.run_bootstrap(TEST_PACKAGES_FAIL='1')
        self.assertNotEqual(result.returncode,0)
        self.assertEqual((self.root/'python/bin/python3').read_bytes(),original)
        self.assertFalse((self.root/'python.previous').exists())
    def test_failed_health_check_does_not_commit_new_receipt(self):
        old=(self.root/'component-lock.json').read_bytes()
        result=self.run_bootstrap(TEST_HEALTH_FAIL='1')
        self.assertNotEqual(result.returncode,0)
        self.assertEqual((self.root/'component-lock.json').read_bytes(),old)
    def test_live_preparation_cannot_be_started_twice(self):
        lock=self.root/'.setup-lock';lock.mkdir();(lock/'pid').write_text(str(os.getpid()))
        result=self.run_bootstrap()
        self.assertNotEqual(result.returncode,0)
        self.assertIn('SETUP_ALREADY_RUNNING',result.stdout+result.stderr)
        self.assertTrue(lock.exists())

if __name__ == '__main__': unittest.main()
