"""Package only the separate CAPTCHA pilot; never include account or model data."""
from pathlib import Path
from zipfile import ZipFile, ZipInfo, ZIP_DEFLATED
import hashlib
import json

root = Path(__file__).resolve().parents[1]
source = root / 'src/mo5verify-test'
names = sorted([
    '.gitignore', 'HUONG-DAN.txt', 'browser-start.mjs', 'cli.mjs', 'files.mjs',
    'model-assets.mjs', 'model-source-manifest.json', 'package.json',
    'package-lock.json', 'selection.mjs', 'start.cmd', 'vision.mjs', 'watcher.mjs',
])
version = json.loads((source / 'package.json').read_text())['version']
assert version == '0.1.0'
target = root / 'dist' / f'mo5verify-test-{version}.zip'
target.parent.mkdir(exist_ok=True)
with ZipFile(target, 'w', ZIP_DEFLATED, compresslevel=9) as archive:
    for name in names:
        assert not set(Path(name).parts) & {'node_modules', 'private', 'models', 'reports', 'corpus', 'samples'}
        info = ZipInfo('mo5verify-test/' + name, date_time=(2026, 12, 5, 0, 0, 0))
        info.compress_type = ZIP_DEFLATED
        archive.writestr(info, (source / name).read_bytes(), compresslevel=9)
with ZipFile(target) as archive:
    assert archive.testzip() is None
    assert len(archive.namelist()) == len(names)
    for name in names:
        assert archive.read('mo5verify-test/' + name) == (source / name).read_bytes()
sha = hashlib.sha256(target.read_bytes()).hexdigest()
target.with_suffix('.sha256').write_text(sha + '  ' + target.name + '\n')
print(json.dumps({'zip': str(target), 'sha256': sha, 'bytes': target.stat().st_size, 'files': len(names)}))
