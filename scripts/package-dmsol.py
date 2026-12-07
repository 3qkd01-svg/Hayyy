"""Package DMSOL and verify the source archive and unchanged inherited files."""
from pathlib import Path, PurePosixPath
from zipfile import ZipFile, ZipInfo, ZIP_DEFLATED
import hashlib
import json

root = Path(__file__).resolve().parents[1]
base = root / 'src/dmsol'
source = root / 'downloads/dm-ui5-20ms.zip'
source_digest = '04e45c44efd03eb0e23f739bd994a78d6a842af039607e7929a2ab4ee787f7a7'
assert hashlib.sha256(source.read_bytes()).hexdigest() == source_digest
changed = {'cli.mjs', 'redbag-click.mjs', 'ui-session.mjs', 'package.json',
           'package-lock.json', 'HUONG-DAN.txt'}
originals = {}
with ZipFile(source) as archive:
    for member in archive.infolist():
        if member.is_dir():
            continue
        parts = PurePosixPath(member.filename).parts
        assert parts[0] == 'dm-ui5' and len(parts) > 1 and '..' not in parts
        name = PurePosixPath(*parts[1:]).as_posix()
        assert name not in originals
        originals[name] = archive.read(member)
names = sorted(originals)
assert len(names) == 42
assert sorted(p.relative_to(base).as_posix() for p in base.rglob('*') if p.is_file()) == names
protected = {}
actual_changed = set()
for name, before in originals.items():
    after = (base / name).read_bytes()
    if before != after:
        actual_changed.add(name)
    if name not in changed:
        assert before == after, 'Unexpected change: ' + name
    if name == 'captcha-gate.mjs' or name.startswith('captcha/'):
        assert before == after, 'Protected file changed: ' + name
        protected[name] = hashlib.sha256(after).hexdigest()
assert actual_changed == changed
assert len(protected) == 8
target = root / 'downloads/dmsol.zip'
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
target.with_suffix('.sha256').write_text(digest + '  dmsol.zip\n')
verification = {'version': 1, 'build': 'dmsol', 'release': '1.0.0',
    'sourceArchive': source.name, 'sourceSHA256': source_digest,
    'zipSHA256': digest, 'files': len(names), 'changedFiles': sorted(changed),
    'captchaFilesUnchanged': protected, 'viewport': {'width': 500, 'height': 1200},
    'redbagPollMs': 100, 'maximumOpenClicks': 1, 'directApiCalls': 0}
(root / 'downloads/dmsol-verification.json').write_text(json.dumps(verification, indent=2) + '\n')
print(json.dumps({'path': str(target), 'files': len(names), 'bytes': target.stat().st_size,
                  'sha256': digest, 'unchangedCaptchaFiles': len(protected)}))
