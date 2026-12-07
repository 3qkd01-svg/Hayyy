"""Package the homepage edition from the verified DM UI5 source baseline."""
from pathlib import Path
from zipfile import ZipFile, ZipInfo, ZIP_DEFLATED
import hashlib

root = Path(__file__).resolve().parents[1]
base = root / 'src/dm-ui5-trangchu'
original = root / 'downloads/dm-ui5-20ms.zip'
assert hashlib.sha256(original.read_bytes()).hexdigest() == '04e45c44efd03eb0e23f739bd994a78d6a842af039607e7929a2ab4ee787f7a7'
unchanged = ['.gitignore', 'app-routes.mjs', 'browser-start.mjs', 'connection-diagnostics.mjs',
             'connection-state.mjs', 'files.mjs', 'legacy/chat-light.mjs', 'legacy/cpu-boost.mjs',
             'legacy/cpu-priority.ps1', 'legacy/scheduled-reload.mjs', 'legacy/session-store.mjs',
             'legacy/startup-link120.mjs', 'npm-health.cjs']
changed = ['cli.mjs', 'core.mjs', 'legacy/browser-peak.mjs', 'legacy/plan1-common.mjs', 'legacy/request-health.mjs',
           'package.json', 'package-lock.json', 'setup-runtime.ps1', 'site-navigation.mjs', 'start.cmd', 'ui-session.mjs']
added = ['home-watch.mjs', 'verification.mjs', 'redbag-selector.txt', 'HUONG-DAN.txt']
names = sorted(unchanged + changed + added)
assert len(names) == len(set(names)) == 28
with ZipFile(original) as archive:
    for name in unchanged:
        assert (base / name).read_bytes() == archive.read('dm-ui5/' + name), name
assert not (base / 'redbag-selector.txt').read_text().strip()
target = root / 'downloads/dm-ui5-trangchu-1.2.5-home.1.zip'
with ZipFile(target, 'w', ZIP_DEFLATED, compresslevel=9) as archive:
    for name in names:
        path = base / name
        assert not path.is_symlink()
        entry = ZipInfo(f'dm-ui5-trangchu/{name}', (2026, 12, 7, 0, 0, 0))
        entry.compress_type = ZIP_DEFLATED
        archive.writestr(entry, path.read_bytes(), compresslevel=9)
with ZipFile(target) as archive:
    assert archive.testzip() is None
    for name in names:
        assert archive.read('dm-ui5-trangchu/' + name) == (base / name).read_bytes()
digest = hashlib.sha256(target.read_bytes()).hexdigest()
target.with_suffix('.sha256').write_text(f'{digest}  {target.name}\n')
print(f'{len(names)} files. {len(unchanged)} exact matches to the original. SHA256 {digest}')
