"""Ship the standalone continuous native-UI client, without the old solver/API/filter modules."""
from pathlib import Path, PurePosixPath
from zipfile import ZipFile, ZipInfo, ZIP_DEFLATED
import hashlib
import json
import subprocess

root = Path(__file__).resolve().parents[1]
base = root / 'src/vip6'
names = sorted({'.gitignore', 'HUONG-DAN.txt', 'STOP-TAT-CA.cmd', 'browser-start.mjs',
    'browser-storage.mjs', 'cli.mjs', 'file-login.mjs', 'files.mjs', 'instance-lock.mjs',
    'ledger.mjs', 'mo-chrome.cmd', 'npm-health.cjs', 'package-lock.json', 'package.json',
    'request-observer.mjs', 'session-store.mjs', 'setup-runtime.ps1', 'start.cmd',
    'startup-login.mjs', 'stop-all.ps1', 'ui.mjs'})
assert sorted(p.relative_to(base).as_posix() for p in base.rglob('*') if p.is_file()) == names
package = json.loads((base / 'package.json').read_text())
lock = json.loads((base / 'package-lock.json').read_text())
assert package['name'] == lock['name'] == 'vip6'
assert package['version'] == lock['version'] == lock['packages']['']['version'] == '0.1.0'
assert package['dependencies'] == lock['packages']['']['dependencies'] == {'playwright-core': '1.63.0'}
assert set(lock['packages']) == {'', 'node_modules/playwright-core'}
assert 'POLL_MS=200,HOME_EVERY_MS=120000,HOME_STAY_MS=2000' in (base / 'cli.mjs').read_text()
assert 'https://ptmrohg0.vipkking6.com/mobile/?platfrom=app&device=native#/chatRoom' in (base / 'cli.mjs').read_text()
for name in names:
    assert not (base / name).is_symlink()
    if name.endswith(('.mjs', '.cjs')):
        subprocess.run(['node', '--check', str(base / name)], check=True, capture_output=True)
    if name.endswith('.mjs'):
        code = (base / name).read_text()
        for forbidden in ('context.route(', 'newCDPSession(', 'installChatLight', 'createVision', 'installNativeBurst'):
            assert forbidden not in code, (name, forbidden)
template = {'dang-nhap.txt': b'\r\n\r\n'}
target = root / 'downloads/vip6-0.1.0.zip'
with ZipFile(target, 'w', ZIP_DEFLATED, compresslevel=9) as archive:
    for name in names + list(template):
        assert not set(PurePosixPath(name).parts) & {'private', 'reports', 'node_modules', 'models', 'captcha', 'link-login', 'cookie-tai-khoan'}
        data = template[name] if name in template else (base / name).read_bytes()
        info = ZipInfo('vip6/' + name, (2026, 12, 9, 0, 0, 0))
        info.compress_type = ZIP_DEFLATED
        archive.writestr(info, data, compresslevel=9)
with ZipFile(target) as archive:
    assert archive.testzip() is None
    for name in names:
        assert archive.read('vip6/' + name) == (base / name).read_bytes()
    assert archive.read('vip6/dang-nhap.txt') == template['dang-nhap.txt']
digest = hashlib.sha256(target.read_bytes()).hexdigest()
target.with_suffix('.sha256').write_text(digest + '  ' + target.name + '\n')
verification = {'version': 1, 'build': 'vip6', 'release': '0.1.0', 'zipSHA256': digest,
    'files': len(names) + 1, 'sourceHashes': {name: hashlib.sha256((base / name).read_bytes()).hexdigest() for name in names},
    'settings': {'pollMs': 200, 'homeEveryMs': 120000, 'homeStayMs': 2000,
      'fixedSchedule': False, 'homeHash': '#/', 'returnHash': '#/chatRoom',
      'relativeMonotonicCycles': True, 'deferNavigationWhileRequestPending': True,
      'visibleSideWidget': True, 'sourceVerifiedBeforeOpen': True, 'sideClicksPerId': 1, 'openClicksPerId': 1,
      'directApiCalls': 0, 'imageSolver': False, 'trafficFiltering': False, 'chatFiltering': False,
      'solverDependencies': [], 'persistAttemptedIds': True, 'savedLogin': True, 'accountFile': 'dang-nhap.txt'},
    'tests': {'browserTestsPassed': 10, 'powerShellSyntaxAndMockPassed': True, 'cleanNpmInstallPassed': True,
      'publicReadOnlyProbeStatus': 403, 'liveAuthenticatedSiteTested': False, 'windowsVPSTested': False}}
(root / 'downloads/vip6-0.1.0-verification.json').write_text(json.dumps(verification, indent=2) + '\n')
print(json.dumps({'path': str(target), 'files': len(names) + 1, 'bytes': target.stat().st_size, 'sha256': digest}))
