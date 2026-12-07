"""Package the UI-only change, verifying untouched user-provided files."""
from pathlib import Path, PurePosixPath
from zipfile import ZipFile, ZipInfo, ZIP_DEFLATED
import hashlib
import json

root = Path(__file__).resolve().parents[1]
base = root / 'src/dm-ui5'
original = root / 'downloads/dm.zip'
assert hashlib.sha256(original.read_bytes()).hexdigest() == '745694c95608e7db19cfb453af1acc915d41ff7d16e16477537524b28790cd56'
changed = {'browser-policy.mjs', 'cli.mjs', 'package-lock.json', 'package.json', 'session.mjs', 'HUONG-DAN.txt'}
added = {'redbag-click.mjs', 'ui-session.mjs'}
protected = {}
with ZipFile(original) as archive:
    originals = {}
    for member in archive.infolist():
        if member.is_dir():
            continue
        name = PurePosixPath(member.filename)
        relative = PurePosixPath(*name.parts[1:]).as_posix()
        assert not name.is_absolute() and '..' not in name.parts
        originals[relative] = archive.read(member)
    for name, content in originals.items():
        if name not in changed:
            assert (base / name).read_bytes() == content, 'Unexpected change: ' + name
        if name == 'captcha-gate.mjs' or name.startswith('captcha/'):
            assert (base / name).read_bytes() == content
            protected[name] = hashlib.sha256(content).hexdigest()
names = sorted(set(originals) | added)
assert len(names) == 42
assert sorted(p.relative_to(base).as_posix() for p in base.rglob('*') if p.is_file()) == names
target = root / 'downloads/dm-ui5-20ms.zip'
with ZipFile(target, 'w', ZIP_DEFLATED, compresslevel=9) as archive:
    for name in names:
        assert not set(PurePosixPath(name).parts) & {'private', 'reports', 'node_modules', 'models', 'link-login', 'cookie-tai-khoan'}
        assert not (base / name).is_symlink()
        item = ZipInfo('dm-ui5/' + name, (2026, 12, 7, 0, 0, 0))
        item.compress_type = ZIP_DEFLATED
        archive.writestr(item, (base / name).read_bytes(), compresslevel=9)
with ZipFile(target) as archive:
    assert archive.testzip() is None
    for name in names:
        assert archive.read('dm-ui5/' + name) == (base / name).read_bytes()
digest = hashlib.sha256(target.read_bytes()).hexdigest()
target.with_suffix('.sha256').write_text(digest + '  ' + target.name + '\n')
(root / 'downloads/dm-ui5-unchanged-files.json').write_text(json.dumps({
    'version': 1, 'originalSHA256': hashlib.sha256(original.read_bytes()).hexdigest(),
    'captchaFilesUnchanged': protected, 'changedFiles': sorted(changed), 'addedFiles': sorted(added)
}, indent=2) + '\n')
print(json.dumps({'path': str(target), 'files': len(names), 'bytes': target.stat().st_size, 'sha256': digest,
                  'unchangedCaptchaFiles': len(protected)}))
