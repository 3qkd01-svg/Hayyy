"""Build the separate 1.1.0 release, retaining all eight image-engine files."""
from pathlib import Path, PurePosixPath
from zipfile import ZipFile, ZipInfo, ZIP_DEFLATED
import hashlib
import json
import subprocess

root = Path(__file__).resolve().parents[1]
base = root / 'src/dmsol-quiet'
source = root / 'downloads/dmsol.zip'
source_digest = 'd1025f0c6f34f4d1d4e16892ccd51e2dd09ea6b842a126ed1e52ad260d2150c9'
assert hashlib.sha256(source.read_bytes()).hexdigest() == source_digest
changed = {'cli.mjs', 'ui-session.mjs', 'session.mjs', 'round-preparation.mjs', 'site-navigation.mjs',
    'legacy/request-health.mjs', 'legacy/chat-light.mjs', 'legacy/scheduled-reload.mjs',
    'package.json', 'package-lock.json', 'HUONG-DAN.txt'}
added = {'quiet-verification.mjs'}
originals = {}
with ZipFile(source) as archive:
    for item in archive.infolist():
        if item.is_dir():
            continue
        parts = PurePosixPath(item.filename).parts
        assert parts[0] == 'dmsol' and '..' not in parts and len(parts) > 1
        originals[PurePosixPath(*parts[1:]).as_posix()] = archive.read(item)
names = sorted(set(originals) | added)
assert len(names) == 43
assert sorted(p.relative_to(base).as_posix() for p in base.rglob('*') if p.is_file()) == names
actual = {name for name, content in originals.items() if (base / name).read_bytes() != content}
assert actual == changed, actual ^ changed
protected = {}
for name, content in originals.items():
    if name == 'captcha-gate.mjs' or name.startswith('captcha/'):
        assert (base / name).read_bytes() == content
        protected[name] = hashlib.sha256(content).hexdigest()
assert len(protected) == 8
for name in names:
    if name.endswith(('.mjs', '.cjs')):
        subprocess.run(['node', '--check', str(base / name)], check=True, capture_output=True)
target = root / 'downloads/dmsol-1.1.0.zip'
with ZipFile(target, 'w', ZIP_DEFLATED, compresslevel=9) as archive:
    for name in names:
        assert not set(PurePosixPath(name).parts) & {'private', 'reports', 'node_modules', 'models', 'link-login', 'cookie-tai-khoan'}
        assert not (base / name).is_symlink()
        info = ZipInfo('dmsol/' + name, (2026, 12, 7, 0, 0, 0))
        info.compress_type = ZIP_DEFLATED
        archive.writestr(info, (base / name).read_bytes(), compresslevel=9)
with ZipFile(target) as archive:
    assert archive.testzip() is None
    for name in names:
        assert archive.read('dmsol/' + name) == (base / name).read_bytes()
digest = hashlib.sha256(target.read_bytes()).hexdigest()
target.with_suffix('.sha256').write_text(digest + '  ' + target.name + '\n')
verification = {'version': 1, 'build': 'dmsol', 'release': '1.1.0', 'sourceSHA256': source_digest,
    'zipSHA256': digest, 'files': len(names), 'changedFiles': sorted(changed), 'addedFiles': sorted(added),
    'captchaFilesUnchanged': protected, 'reloadLeadMs': 180000, 'chatLeadMs': 10000,
    'quietEndOffsetMs': 60000, 'redbagPollMs': 100, 'maximumOpenClicks': 1, 'directApiCalls': 0,
    'tests': {'localSimulationPassed': 17, 'realWindowsOrLiveChallengeTested': False}}
(root / 'downloads/dmsol-1.1.0-verification.json').write_text(json.dumps(verification, indent=2) + '\n')
print(json.dumps({'path': str(target), 'files': len(names), 'bytes': target.stat().st_size,
    'sha256': digest, 'unchangedCaptchaFiles': len(protected)}))
