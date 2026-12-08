"""Package the startup read-only trial and53 preflight without changing the MO5 or image engines."""
from pathlib import Path, PurePosixPath
from zipfile import ZipFile, ZipInfo, ZIP_DEFLATED
import hashlib
import json
import subprocess

root = Path(__file__).resolve().parents[1]
base = root / 'src/dmsol-autotrial'
source = root / 'downloads/dmsol-1.5.0.zip'
source_digest = 'c3bc4906b0221f8befbede47173a5ab9c80f0a6668143bf1dc4d51743a2162a1'
assert hashlib.sha256(source.read_bytes()).hexdigest() == source_digest
changed = {'cli.mjs', 'api-session.mjs', 'mo-ngay.cmd', 'package.json', 'package-lock.json', 'HUONG-DAN.txt'}
added = {'preparation.mjs'}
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
assert len(names) == 49
assert sorted(p.relative_to(base).as_posix() for p in base.rglob('*') if p.is_file()) == names
actual = {name for name, content in originals.items() if (base / name).read_bytes() != content}
assert actual == changed, actual ^ changed
protected = {}
for name, content in originals.items():
    if name == 'captcha-gate.mjs' or name.startswith('captcha/'):
        assert (base / name).read_bytes() == content
        protected[name] = hashlib.sha256(content).hexdigest()
assert len(protected) == 8
assert (base / 'api-session.mjs').read_text() == originals['api-session.mjs'].decode().replace("release:'1.5.0'", "release:'1.6.0'")
engine = root / 'downloads/mo5trong1-ketnoi-1.1.1.zip'
engine_digest = '7b4ac72d9f357e52af4c7458643c86a4ad24e80eaf5c56a1ef3ec35168a89447'
assert hashlib.sha256(engine.read_bytes()).hexdigest() == engine_digest
with ZipFile(engine) as archive:
    native = archive.read('mo5trong1-ketnoi/native-burst.mjs')
    assert (base / 'native-burst.mjs').read_bytes() == native
    old_policy = archive.read('mo5trong1-ketnoi/browser-policy.mjs').decode()
    policy = (base / 'browser-policy.mjs').read_text()
    begin, end = '  async function transmit', '  async function fallback'
    transmit = old_policy[old_policy.index(begin):old_policy.index(end)]
    assert policy[policy.index(begin):policy.index(end)] == transmit
package = json.loads((base / 'package.json').read_text())
lock = json.loads((base / 'package-lock.json').read_text())
assert package['version'] == lock['version'] == lock['packages']['']['version'] == '1.6.0'
assert package['dependencies'] == lock['packages']['']['dependencies']
assert {k:v for k,v in lock['packages'].items() if k} == {k:v for k,v in json.loads(originals['package-lock.json'])['packages'].items() if k}
for name in names:
    if name.endswith(('.mjs', '.cjs')):
        subprocess.run(['node', '--check', str(base / name)], check=True, capture_output=True)
target = root / 'downloads/dmsol-1.6.0.zip'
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
verification = {'version': 1, 'build': 'dmsol', 'release': '1.6.0', 'sourceSHA256': source_digest,
    'zipSHA256': digest, 'files': len(names) + 1, 'changedFiles': sorted(changed), 'addedFiles': sorted(added | set(template)),
    'unchangedInheritedFileCount': len(originals) - len(changed), 'captchaFilesUnchanged': protected,
    'credentialTemplateEmpty': True, 'credentialFile': 'dang-nhap.txt', 'savedSessionFirst': True,
    'startupTrial': {'enabled': True, 'gapMs': 2000, 'maximumOpenRequests': 0, 'oncePerActivation': True},
    'preflight': ['saved-link', 'verification-login', 'chat', 'lottery48'],
    'browserOpenLeadMs': 420000, 'closeBrowserAfterRound': True, 'reloadLeadMs': 60000, 'chatLeadMs': 10000, 'quietEndOffsetMs': 60000, 'reloadAfterRound': False,
    'engine': {'name': 'MO5TRONG1-KETNOI-1.1.1', 'sourceZIP_SHA256': engine_digest,
      'nativeBurstSHA256': hashlib.sha256(native).hexdigest(), 'transmitSHA256': hashlib.sha256(transmit.encode()).hexdigest(),
      'source': 'live-chat-websocket', 'maximumEnvelopes': 1, 'maximumApiCalls': 5, 'uiOpenClicks': 0,
      'maxRetries': 0, 'maxRedirects': 0, 'stopParsingChatAfterSelection': True},
    'tests': {'localSimulationPassed': 37, 'realWindowsOrLiveSiteTested': False}}
(root / 'downloads/dmsol-1.6.0-verification.json').write_text(json.dumps(verification, indent=2) + '\n')
print(json.dumps({'path': str(target), 'files': len(names) + 1, 'bytes': target.stat().st_size,
    'sha256': digest, 'unchangedCaptchaFiles': len(protected), 'unchangedInheritedFiles': len(originals) - len(changed)}))
