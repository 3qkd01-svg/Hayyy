"""Build the independent Chrome opener using an explicit source-only allowlist."""
from pathlib import Path
from zipfile import ZipFile, ZipInfo, ZIP_DEFLATED
import hashlib
import json

root = Path(__file__).resolve().parents[1]
base = root / 'src/mo5chap2'
names = ['.gitignore', 'package.json', 'package-lock.json', 'start.cmd', 'start.ps1',
         'MO-NGAY.cmd', 'CHO-PHUT-55.cmd', 'HUONG-DAN.txt', 'link.txt', 'nguon-ban-cu.txt',
         'cli.mjs', 'browser.mjs', 'saved-data.mjs', 'schedule.mjs', 'instance.mjs']
assert len(names) == len(set(names)) == 15
assert not (base / 'link.txt').read_text().strip()
assert not (base / 'nguon-ban-cu.txt').read_text().strip()
target = root / 'downloads/mo5chap2-0.1.0.zip'
target.parent.mkdir(exist_ok=True)
with ZipFile(target, 'w', ZIP_DEFLATED, compresslevel=9) as archive:
    for name in names:
        assert (base / name).is_file() and not (base / name).is_symlink()
        item = ZipInfo('mo5chap2/' + name, (2026, 12, 7, 0, 0, 0))
        item.compress_type = ZIP_DEFLATED
        archive.writestr(item, (base / name).read_bytes(), compresslevel=9)
with ZipFile(target) as archive:
    assert archive.testzip() is None
    for name in names:
        assert archive.read('mo5chap2/' + name) == (base / name).read_bytes()
digest = hashlib.sha256(target.read_bytes()).hexdigest()
target.with_suffix('.sha256').write_text(digest + '  ' + target.name + '\n')
print(json.dumps({'path': str(target), 'files': len(names), 'bytes': target.stat().st_size, 'sha256': digest}))
