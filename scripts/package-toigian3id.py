"""Package the public program only; preserve the existing toigian release."""
from pathlib import Path
from zipfile import ZipFile, ZipInfo, ZIP_DEFLATED
import hashlib, json

root = Path(__file__).resolve().parents[1]
source, dist = root / 'src/toigian3id', root / 'dist'
names = ['.gitignore', 'HUONG-DAN.txt', 'browser-policy.mjs', 'browser-start.mjs', 'cli.mjs',
         'core.mjs', 'files.mjs', 'minimal-chat.mjs', 'paced-api.mjs', 'prepare-api.mjs',
         'session.mjs', 'package.json', 'package-lock.json', 'start.cmd']
legacy = ['plan1-common.mjs', 'scheduled-reload.mjs', 'browser-peak.mjs', 'chat-recovery.mjs',
          'startup-link120.mjs', 'request-health.mjs', 'session-store.mjs', 'cpu-boost.mjs', 'cpu-priority.ps1']
baseline = dist / 'toigian.zip'
assert hashlib.sha256(baseline.read_bytes()).hexdigest() == '0c4d6cc0c90b3204ca23419490ff42af2f0e843c3892250ad2b65b819a36b518'
with ZipFile(baseline) as old:
    for name in legacy:
        assert (source / 'legacy' / name).read_bytes() == old.read('toigian/legacy/' + name), name
    for name in ['browser-policy.mjs', 'browser-start.mjs', 'files.mjs', 'minimal-chat.mjs', 'start.cmd']:
        assert (source / name).read_bytes() == old.read('toigian/' + name), name
names = sorted(names + ['legacy/' + name for name in legacy])
assert json.loads((source / 'package.json').read_text())['name'] == 'toigian3id'
assert json.loads((source / 'package-lock.json').read_text())['packages']['']['name'] == 'toigian3id'
release = json.loads((source / 'package.json').read_text())['version']
target = dist / ('toigian3id-' + release + '.zip')
with ZipFile(target, 'w', ZIP_DEFLATED, compresslevel=9) as archive:
    for name in names:
        assert not set(Path(name).parts) & {'private', 'reports', 'link-login', 'cookie-tai-khoan', 'node_modules'}
        info = ZipInfo('toigian3id/' + name, date_time=(2026, 12, 1, 0, 0, 0))
        info.compress_type = ZIP_DEFLATED
        archive.writestr(info, (source / name).read_bytes(), compresslevel=9)
with ZipFile(target) as archive:
    assert archive.testzip() is None
    for name in names:
        assert archive.read('toigian3id/' + name) == (source / name).read_bytes()
sha = hashlib.sha256(target.read_bytes()).hexdigest()
(dist / ('toigian3id-' + release + '.sha256')).write_text(sha + '  ' + target.name + '\n')
print(json.dumps({'zip': str(target), 'sha256': sha, 'bytes': target.stat().st_size, 'files': len(names), 'unchangedLegacy': len(legacy)}))
