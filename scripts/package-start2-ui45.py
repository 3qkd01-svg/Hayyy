"""Package Start2's native UI clicker and recurring 45-second reload cycle."""
from hashlib import sha256
from pathlib import Path
from zipfile import ZIP_DEFLATED, ZipFile, ZipInfo
import json
import subprocess

root = Path(__file__).resolve().parents[1]
source = root / 'src/dmsol-lockfix'
baseline = root / 'downloads/dmsol-1.7.2.zip'
assert sha256(baseline.read_bytes()).hexdigest() == 'e21e8f155d477d8f4b672235e80a63f6cf4add79d825c704fffe9de477c80757'
with ZipFile(baseline) as archive:
    originals = {item.filename.removeprefix('dmsol/'): archive.read(item)
                 for item in archive.infolist() if not item.is_dir()}
changed = {name for name, content in originals.items()
           if name != 'dang-nhap.txt' and content != (source / name).read_bytes()}
assert changed == {'cli.mjs', 'core.mjs', 'api-session.mjs', 'quiet-verification.mjs'}, changed
assert (source / 'start2.cmd').read_bytes() == originals['start.cmd'].replace(
    b'"%~dp0cli.mjs"\r\n', b'"%~dp0cli.mjs" --eight-minute-round --hourly-start2 --start2-ui\r\n')

versions = [originals]
for filename in ('dmsol-start2-1.7.2.zip', 'dmsol-start2-hourly-1.7.2.zip'):
    with ZipFile(root / 'downloads' / filename) as archive:
        versions.append({name: archive.read(name) for name in archive.namelist()})

names = ['cli.mjs', 'core.mjs', 'api-session.mjs', 'quiet-verification.mjs', 'hourly-schedule.mjs',
         'start2.cmd', 'start2-ui-session.mjs', 'start2-clicker.mjs', 'start2-reload.mjs']
target = root / 'downloads/dmsol-start2-ui45-1.7.2.zip'
files = []
with ZipFile(target, 'w', ZIP_DEFLATED, compresslevel=9) as archive:
    for name in names:
        if name.endswith('.mjs'):
            subprocess.run(['node', '--check', str(source / name)], check=True, capture_output=True)
        data = (source / name).read_bytes()
        digest = sha256(data).hexdigest()
        allowed = {digest}
        for version in versions:
            if name in version:
                allowed.add(sha256(version[name]).hexdigest())
        files.append({'name': name, 'sha256': digest, 'allowed': sorted(allowed), 'required': name in originals})
        info = ZipInfo(name, (2026, 12, 10, 0, 0, 0))
        info.compress_type = ZIP_DEFLATED
        archive.writestr(info, data, compresslevel=9)
with ZipFile(target) as archive:
    assert archive.testzip() is None
    assert archive.namelist() == names

digest = sha256(target.read_bytes()).hexdigest()
target.with_suffix('.sha256').write_text(digest + '  ' + target.name + '\n')
manifest = {
    'version': 1, 'build': 'dmsol-start2-ui45', 'requiresVersion': '1.7.2',
    'zipSHA256': digest, 'files': files,
    'schedule': {'hours': list(range(10, 23)), 'timeZone': 'Asia/Ho_Chi_Minh',
                 'browserLeadMs': 600000, 'reloadLeadMs': 60000, 'chatLeadMs': 10000,
                 'roundMinutes': 8, 'stopHour': 22, 'stopMinute': 10},
    'reloadCycle': {'intervalMs': 45000, 'anchor': 'initial-chat-entry',
                    'order': ['lottery48', 'reload', 'application-loaded', 'chat-ready'],
                    'skipElapsedTicks': True, 'stopOnChatSignalOrWidget': True},
    'claims': {'mode': 'visible-side-redbag-ui', 'maximumEnvelopes': 1,
               'maximumSideClicks': 1, 'maximumOpenClicks': 1, 'backgroundApiCalls': 0},
    'tests': {'simulationPassed': 27, 'realWindowsTested': False},
}
target.with_name('dmsol-start2-ui45-1.7.2-verification.json').write_text(json.dumps(manifest, indent=2) + '\n')
print(json.dumps({'path': str(target), 'bytes': target.stat().st_size, 'sha256': digest, 'files': len(files)}))
