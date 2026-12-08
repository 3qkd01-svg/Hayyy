"""Replace only the claim engine; freeze all unrelated DMSOL 1.3.1 files."""
from pathlib import Path, PurePosixPath
from zipfile import ZipFile, ZipInfo, ZIP_DEFLATED
import hashlib
import json
import subprocess

root = Path(__file__).resolve().parents[1]
base = root / 'src/dmsol-mo5'
source = root / 'downloads/dmsol-1.3.1.zip'
source_digest = '746c9d8f8def21eef4ff925c4c8cb40a62ff13e62c40e9f7c1bb8c6206a1569e'
assert hashlib.sha256(source.read_bytes()).hexdigest() == source_digest
changed = {'cli.mjs', 'session.mjs', 'package.json', 'package-lock.json', 'HUONG-DAN.txt'}
added = {'api-session.mjs'}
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
assert len(names) == 46
assert sorted(p.relative_to(base).as_posix() for p in base.rglob('*') if p.is_file()) == names
actual = {name for name, content in originals.items() if (base / name).read_bytes() != content}
assert actual == changed, actual ^ changed
protected = {}
for name, content in originals.items():
    if name == 'captcha-gate.mjs' or name.startswith('captcha/'):
        assert (base / name).read_bytes() == content
        protected[name] = hashlib.sha256(content).hexdigest()
assert len(protected) == 8
assert (base / 'session.mjs').read_text() == originals['session.mjs'].decode().replace(
    'if(session.quietMode)return;\n      session.socketStats.frames++',
    'if(session.quietMode&&!session.active?.receiveChatEvents)return;\n      session.socketStats.frames++')
assert (base / 'cli.mjs').read_text() == originals['cli.mjs'].decode().replace(
    "from './ui-session.mjs'", "from './api-session.mjs'").replace('1.3.1', '1.4.0').replace(
    'redbag 100ms; bam redbag va Mo MOT lan.', 'MO5 1.1.1: red ID that tu chat -> toi da 5 API dong thoi.')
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
assert package['version'] == lock['version'] == lock['packages']['']['version'] == '1.4.0'
assert package['dependencies'] == lock['packages']['']['dependencies']
assert {k:v for k,v in lock['packages'].items() if k} == {k:v for k,v in json.loads(originals['package-lock.json'])['packages'].items() if k}
for name in names:
    if name.endswith(('.mjs', '.cjs')):
        subprocess.run(['node', '--check', str(base / name)], check=True, capture_output=True)
target = root / 'downloads/dmsol-1.4.0.zip'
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
verification = {'version': 1, 'build': 'dmsol', 'release': '1.4.0', 'sourceSHA256': source_digest,
    'zipSHA256': digest, 'files': len(names) + 1, 'changedFiles': sorted(changed), 'addedFiles': sorted(added | set(template)),
    'unchangedInheritedFileCount': len(originals) - len(changed), 'captchaFilesUnchanged': protected,
    'credentialTemplateEmpty': True, 'credentialFile': 'dang-nhap.txt', 'savedSessionFirst': True,
    'reloadLeadMs': 300000, 'chatLeadMs': 10000, 'quietEndOffsetMs': 60000, 'reloadAfterRound': False,
    'engine': {'name': 'MO5TRONG1-KETNOI-1.1.1', 'sourceZIP_SHA256': engine_digest,
      'nativeBurstSHA256': hashlib.sha256(native).hexdigest(), 'transmitSHA256': hashlib.sha256(transmit.encode()).hexdigest(),
      'source': 'live-chat-websocket', 'maximumEnvelopes': 1, 'maximumApiCalls': 5, 'uiOpenClicks': 0,
      'maxRetries': 0, 'maxRedirects': 0, 'stopParsingChatAfterSelection': True},
    'tests': {'localSimulationPassed': 30, 'realWindowsOrLiveSiteTested': False}}
(root / 'downloads/dmsol-1.4.0-verification.json').write_text(json.dumps(verification, indent=2) + '\n')
print(json.dumps({'path': str(target), 'files': len(names) + 1, 'bytes': target.stat().st_size,
    'sha256': digest, 'unchangedCaptchaFiles': len(protected), 'unchangedInheritedFiles': len(originals) - len(changed)}))
