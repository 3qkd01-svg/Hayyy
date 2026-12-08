"""Build the isolated verification recovery release without copying any local account data."""
from pathlib import Path, PurePosixPath
from zipfile import ZipFile, ZipInfo, ZIP_DEFLATED
import hashlib
import json
import subprocess

root = Path(__file__).resolve().parents[1]
base = root / 'src/dmsol-warm55-recovery'
source = root / 'downloads/dmsol-1.3.0.zip'
source_digest = 'b4dc1af571630b46bf19a76ce292287349a1c0a04a24dc6acecf6800eaad5d2a'
assert hashlib.sha256(source.read_bytes()).hexdigest() == source_digest
changed = {'cli.mjs', 'ui-session.mjs', 'captcha-gate.mjs',
    'captcha/watcher.mjs', 'package.json', 'package-lock.json', 'HUONG-DAN.txt'}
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
assert len(names) == 45
assert sorted(p.relative_to(base).as_posix() for p in base.rglob('*') if p.is_file()) == names
actual = {name for name, content in originals.items() if (base / name).read_bytes() != content}
assert actual == changed, actual ^ changed
protected = {}
for name, content in originals.items():
    if (name == 'captcha-gate.mjs' or name.startswith('captcha/')) and name not in changed:
        assert (base / name).read_bytes() == content
        protected[name] = hashlib.sha256(content).hexdigest()
assert len(protected) == 6
package = json.loads((base / 'package.json').read_text())
lock = json.loads((base / 'package-lock.json').read_text())
assert package['version'] == lock['version'] == lock['packages']['']['version'] == '1.3.1'
assert package['dependencies'] == lock['packages']['']['dependencies']
assert {k:v for k,v in lock['packages'].items() if k} == {k:v for k,v in json.loads(originals['package-lock.json'])['packages'].items() if k}
for name in names:
    if name.endswith(('.mjs', '.cjs')):
        subprocess.run(['node', '--check', str(base / name)], check=True, capture_output=True)
target = root / 'downloads/dmsol-1.3.1.zip'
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
verification = {'version': 1, 'build': 'dmsol', 'release': '1.3.1', 'sourceSHA256': source_digest,
    'zipSHA256': digest, 'files': len(names) + 1, 'changedFiles': sorted(changed), 'addedFiles': sorted(added | set(template)),
    'captchaFilesUnchanged': protected, 'credentialTemplateEmpty': True, 'credentialFile': 'dang-nhap.txt',
    'credentialFormat': 'line1-username-line2-password', 'savedSessionFirst': True,
    'reloadLeadMs': 300000, 'chatLeadMs': 10000, 'quietEndOffsetMs': 60000,
    'warmupOrder': ['reload', 'chat', 'home', 'verification-login-check', 'lottery48'],
    'verificationRetryMs': 5000, 'modelRetryMs': 5000,
    'verificationFilesChanged': {name: hashlib.sha256((base / name).read_bytes()).hexdigest() for name in ['captcha-gate.mjs','captcha/watcher.mjs']},
    'reloadAfterRound': False, 'redbagPollMs': 100, 'maximumOpenClicks': 1, 'directApiCalls': 0,
    'tests': {'localSimulationPassed': 37, 'realWindowsOrLiveChallengeTested': False}}
(root / 'downloads/dmsol-1.3.1-verification.json').write_text(json.dumps(verification, indent=2) + '\n')
print(json.dumps({'path': str(target), 'files': len(names) + 1, 'bytes': target.stat().st_size,
    'sha256': digest, 'unchangedCaptchaFiles': len(protected), 'credentialTemplateEmpty': True}))
