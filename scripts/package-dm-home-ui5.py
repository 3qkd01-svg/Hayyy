"""Build the separate home-page watcher without a saved browser session."""
from pathlib import Path
from zipfile import ZipFile, ZipInfo, ZIP_DEFLATED
import hashlib

root = Path(__file__).resolve().parents[1]
source = root / 'src/dm-home-ui5'
names = ['.gitignore', 'CHO-PHUT-55.cmd', 'HUONG-DAN.txt', 'MO-NGAY.cmd',
         'browser.mjs', 'cli.mjs', 'home-session.mjs', 'home-watch.mjs',
         'instance.mjs', 'link.txt', 'nguon-ban-cu.txt', 'package-lock.json',
         'package.json', 'redbag-selector.txt', 'saved-data.mjs', 'schedule.mjs',
         'start.cmd', 'start.ps1']
for name in ('link.txt', 'nguon-ban-cu.txt', 'redbag-selector.txt'):
    assert not (source / name).read_text().strip(), f'Clear {name} before publishing'
target = root / 'downloads/dm-home-ui5-0.1.0.zip'
with ZipFile(target, 'w', ZIP_DEFLATED, compresslevel=9) as archive:
    for name in names:
        path = source / name
        assert not path.is_symlink()
        entry = ZipInfo(f'dm-home-ui5/{name}', (2026, 12, 7, 0, 0, 0))
        entry.compress_type = ZIP_DEFLATED
        archive.writestr(entry, path.read_bytes(), compresslevel=9)
with ZipFile(target) as archive:
    assert archive.testzip() is None
    for name in names:
        assert archive.read(f'dm-home-ui5/{name}') == (source / name).read_bytes()
digest = hashlib.sha256(target.read_bytes()).hexdigest()
target.with_suffix('.sha256').write_text(f'{digest}  {target.name}\n')
print(f'{len(names)} files, SHA256 {digest}')
