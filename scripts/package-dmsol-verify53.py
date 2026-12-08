"""Start scheduled Chrome at the saved origin verification path; retain1.7 engines."""
from pathlib import Path, PurePosixPath
from zipfile import ZipFile, ZipInfo, ZIP_DEFLATED
import hashlib
import json
import subprocess

root = Path(__file__).resolve().parents[1]
base = root / 'src/dmsol-verify53'
source = root / 'downloads/dmsol-1.7.0.zip'
source_digest = '63c4fda4e72036e360177e48750f542328775ee2a63588e775f72c83fe9274ce'
assert hashlib.sha256(source.read_bytes()).hexdigest() == source_digest
changed = {'cli.mjs', 'api-session.mjs', 'preparation.mjs', 'browser-only.mjs', 'app-routes.mjs', 'package.json', 'package-lock.json', 'HUONG-DAN.txt'}
added = set()
template = {'dang-nhap.txt': b'\r\n\r\n'}
originals = {}
with ZipFile(source) as archive:
    for item in archive.infolist():
        if item.is_dir():
            continue
        parts = PurePosixPath(item.filename).parts
        assert parts[0] == 'dmsol' and '..' not in parts and len(parts) > 1
        if item.filename == 'dmsol/dang-nhap.txt':
            assert archive.read(item) == template['dang-nhap.txt']
            continue
        originals[PurePosixPath(*parts[1:]).as_posix()] = archive.read(item)
names = sorted(set(originals) | added)
assert len(names) == 52
assert sorted(p.relative_to(base).as_posix() for p in base.rglob('*') if p.is_file()) == names
actual = {name for name, content in originals.items() if (base / name).read_bytes() != content}
assert actual == changed, actual ^ changed
protected = {}
for name, content in originals.items():
    if name == 'captcha-gate.mjs' or name.startswith('captcha/'):
        assert (base / name).read_bytes() == content
        protected[name] = hashlib.sha256(content).hexdigest()
assert len(protected) == 8
for name in ('api-session.mjs', 'browser-only.mjs'):
    assert (base / name).read_text() == originals[name].decode().replace('1.7.0', '1.7.1')
assert (base / 'mo-chrome.cmd').read_bytes() == originals['mo-chrome.cmd']
package = json.loads((base / 'package.json').read_text())
lock = json.loads((base / 'package-lock.json').read_text())
assert package['version'] == lock['version'] == lock['packages']['']['version'] == '1.7.1'
assert package['scripts']['browse'] == 'node browser-only.mjs'
assert package['dependencies'] == lock['packages']['']['dependencies']
assert {k:v for k,v in lock['packages'].items() if k} == {k:v for k,v in json.loads(originals['package-lock.json'])['packages'].items() if k}
for name in names:
    if name.endswith(('.mjs', '.cjs')):
        subprocess.run(['node', '--check', str(base / name)], check=True, capture_output=True)
target = root / 'downloads/dmsol-1.7.1.zip'
with ZipFile(target, 'w', ZIP_DEFLATED, compresslevel=9) as archive:
    for name in names + list(template):
        assert not set(PurePosixPath(name).parts) & {'private', 'reports', 'node_modules', 'models', 'link-login', 'cookie-tai-khoan'}
        assert name in template or not (base / name).is_symlink()
        data = template[name] if name in template else (base / name).read_bytes()
        info = ZipInfo('dmsol/' + name, (2026, 12, 8, 0, 0, 0))
        info.compress_type = ZIP_DEFLATED
        archive.writestr(info, data, compresslevel=9)
with ZipFile(target) as archive:
    assert archive.testzip() is None
    for name in names:
        assert archive.read('dmsol/' + name) == (base / name).read_bytes()
    assert archive.read('dmsol/dang-nhap.txt') == template['dang-nhap.txt']
digest = hashlib.sha256(target.read_bytes()).hexdigest()
target.with_suffix('.sha256').write_text(digest + '  ' + target.name + '\n')
verification = {'version': 1, 'build': 'dmsol', 'release': '1.7.1', 'sourceSHA256': source_digest,
    'zipSHA256': digest, 'files': len(names) + 1, 'changedFiles': sorted(changed), 'addedFiles': sorted(added | set(template)),
    'unchangedInheritedFileCount': len(originals) - len(changed), 'captchaFilesUnchanged': protected,
    'credentialTemplateEmpty': True, 'credentialFile': 'dang-nhap.txt', 'savedSessionFirst': True,
    'browserOnly': {'launcher': 'mo-chrome.cmd', 'entry': 'browser-only.mjs', 'opensImmediately': True,
      'viewport': {'width': 500, 'height': 1200}, 'trafficFiltering': False, 'chatFiltering': False,
      'claimDispatcherInstalled': False, 'claimRequests': 0, 'schedule': False, 'startupTrial': False,
      'continuousVerification': True, 'lazyModelLoad': True, 'autoLogin': True,
      'saveEveryMs': 15000, 'loginTimeoutClosesBrowser': False, 'sameAccountLock': True},
    'browserOnlyBehaviorUnchanged': True,
    'scheduledPreparation': {'browserOpenLeadMs': 420000, 'entryPath': '/__verify/check',
      'preserveSavedOriginAndQuery': True, 'persistApplicationURL': True,
      'order': ['verification-link', 'application-ready', 'login', 'chat-mounted', 'lottery48'],
      'reloadLeadMs': 60000, 'chatLeadMs': 10000, 'closeAtOffsetMs': 60000, 'claimEngineUnchanged': True},
    'tests': {'localSimulationPassed': 9, 'realWindowsOrLiveSiteTested': False}}
(root / 'downloads/dmsol-1.7.1-verification.json').write_text(json.dumps(verification, indent=2) + '\n')
print(json.dumps({'path': str(target), 'files': len(names) + 1, 'bytes': target.stat().st_size,
    'sha256': digest, 'unchangedCaptchaFiles': len(protected), 'unchangedInheritedFiles': len(originals) - len(changed)}))
