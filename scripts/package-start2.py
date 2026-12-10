"""Package the two-file eight-minute round update for an existing DMSOL 1.7.2."""
from hashlib import sha256
from pathlib import Path
from zipfile import ZIP_DEFLATED, ZipFile, ZipInfo
import json

root = Path(__file__).resolve().parents[1]
source = root / 'src/dmsol-lockfix'
original_zip = root / 'downloads/dmsol-1.7.2.zip'
assert sha256(original_zip.read_bytes()).hexdigest() == 'e21e8f155d477d8f4b672235e80a63f6cf4add79d825c704fffe9de477c80757'

with ZipFile(original_zip) as archive:
    changed = []
    for item in archive.infolist():
        if item.is_dir() or item.filename == 'dmsol/dang-nhap.txt':
            continue
        name = item.filename.removeprefix('dmsol/')
        if archive.read(item) != (source / name).read_bytes():
            changed.append(name)
    assert changed == ['cli.mjs'], changed
    original_cli_sha256 = sha256(archive.read('dmsol/cli.mjs')).hexdigest()
    original_launcher = archive.read('dmsol/start.cmd')
    assert (source / 'start2.cmd').read_bytes() == original_launcher.replace(
        b'"%~dp0cli.mjs"\r\n', b'"%~dp0cli.mjs" --eight-minute-round\r\n')

target = root / 'downloads/dmsol-start2-1.7.2.zip'
file_hashes = {}
with ZipFile(target, 'w', ZIP_DEFLATED, compresslevel=9) as archive:
    for name in ('cli.mjs', 'start2.cmd'):
        data = (source / name).read_bytes()
        info = ZipInfo(name, (2026, 12, 10, 0, 0, 0))
        info.compress_type = ZIP_DEFLATED
        archive.writestr(info, data, compresslevel=9)
        file_hashes[name] = sha256(data).hexdigest()
with ZipFile(target) as archive:
    assert archive.testzip() is None
    assert set(archive.namelist()) == set(file_hashes)

digest = sha256(target.read_bytes()).hexdigest()
target.with_suffix('.sha256').write_text(digest + '  ' + target.name + '\n')
manifest = {
    'version': 1,
    'build': 'dmsol-start2',
    'requiresVersion': '1.7.2',
    'zipSHA256': digest,
    'originalCliSHA256': original_cli_sha256,
    'files': file_hashes,
    'roundMinutes': {'start.cmd': 1, 'start2.cmd': 8},
    'browserLeadMs': 420000,
    'reloadLeadMs': 60000,
    'chatLeadMs': 10000,
    'tests': {'simulationOnly': True, 'realWindowsTested': False},
}
target.with_name('dmsol-start2-1.7.2-verification.json').write_text(json.dumps(manifest, indent=2) + '\n')
print(json.dumps({'path': str(target), 'bytes': target.stat().st_size, **manifest}))
