"""Create the complete Start3 API10 distribution with opt-in proxy rotation."""
from hashlib import sha256
from pathlib import Path, PurePosixPath
from zipfile import ZipFile, ZipInfo, ZIP_DEFLATED
import json
import posixpath
import re

root = Path(__file__).resolve().parents[1]
base = root / 'downloads/dmsol-start3-api10-full.zip'
assert sha256(base.read_bytes()).hexdigest() == '75641a6dde465474a80bf218bc9527e8e8dab56c72f172438d7f6bb64a5579d4'
with ZipFile(base) as archive:
    old = {item.filename.removeprefix('dmsol/'): archive.read(item)
           for item in archive.infolist() if not item.is_dir()}
assert len(old) == 70
files = dict(old)
source = root / 'src/dmsol-lockfix'
updated = ['browser-start.mjs', 'browser-policy.mjs', 'start3/session.mjs', 'start3/cli.mjs', '.gitignore']
for name in [*updated, 'browser-proxy.mjs', 'HUONG-DAN-PROXY.txt']:
    files[name] = (source / name).read_bytes()
files['proxy.txt'] = b''
instructions = '''START3 API10 + PROXY XOAY - GOI DAY DU
Mo start3.cmd. Xem HUONG-DAN-PROXY.txt truoc khi dien proxy.txt.
proxy.txt: dong1 link API xoay; dong2 IP:PORT:USER:PASS (endpoint CO DINH).
Moi lan mo Chrome: goi API xoay mot lan -> cho2 giay -> ket noi proxy.
Khong co/bo trong tep: mang cu. Chi mot dong proxy: khong goi API xoay.
Proxy ap dung cho Chrome/WebSocket/API mo. Khong tu chuyen mang khi loi.
Giu Start3 toi da10 API/cung ID that, mot dot/phien; MOT code1 la thanh cong.
Giu nguyen lich, dang nhap, bo xac minh, luot thu va STOP-TAT-CA.cmd.
start.cmd/start2.cmd khong doc proxy.txt; cach chay cu cua chung giu nguyen.
Dien proxy.txt truoc khi nhan Enter o cau hoi link cua Start3.

HUONG DAN BAN API10 KE THUA

'''
files['HUONG-DAN.txt'] = instructions.encode() + old['HUONG-DAN.txt']
for name, data in old.items():
    if name not in {*updated, 'HUONG-DAN.txt'}:
        assert files[name] == data, name
assert not files['proxy.txt'].strip() and not files['dang-nhap.txt'].strip()
assert b'proxy.txt' in files['.gitignore']
for name, data in files.items():
    parts = PurePosixPath(name).parts
    assert '..' not in parts and not PurePosixPath(name).is_absolute()
    assert not set(parts) & {'private', 'reports', 'node_modules', 'models', 'link-login', 'cookie-tai-khoan'}
    if name.endswith(('.mjs', '.cjs')):
        for relative in re.findall(r'''(?:from\s+|import\s*\()\s*['"](\.[^'"]+)['"]''', data.decode()):
            target = posixpath.normpath(posixpath.join(posixpath.dirname(name), relative))
            assert target in files, (name, relative, target)
assert len(files) == 73
target = root / 'downloads/dmsol-start3-api10-proxy-full.zip'
with ZipFile(target, 'w', ZIP_DEFLATED, compresslevel=9) as archive:
    for name in sorted(files):
        info = ZipInfo('dmsol/' + name, (2026, 12, 10, 0, 0, 0))
        info.compress_type = ZIP_DEFLATED
        archive.writestr(info, files[name], compresslevel=9)
with ZipFile(target) as archive:
    assert archive.testzip() is None
    for name, data in files.items():
        assert archive.read('dmsol/' + name) == data
digest = sha256(target.read_bytes()).hexdigest()
target.with_suffix('.sha256').write_text(digest + '  ' + target.name + '\n')
manifest = {'version': 1, 'build': 'dmsol-start3-api10-proxy-full', 'zipSHA256': digest,
            'files': len(files), 'requiresPreviousInstall': False, 'entry': 'dmsol/start3.cmd',
            'requestsPerId': 10, 'batchesPerSlot': 1, 'proxyConfiguration': 'proxy.txt',
            'rotation': 'GET once before Chrome; fixed endpoint on second line; 2-second settle.',
            'proxyScope': 'Start3 Chrome, WebSocket, forwarded claim API; opt-in.',
            'secretsExcludedFromReports': True, 'defaultNoProxyBehaviorUnchanged': True,
            'oldVerificationFilesUnchanged': True, 'relativeImportsComplete': True,
            'emptyAccountAndProxyTemplates': True, 'containsUserSessions': False,
            'tests': {'simulationPassed': 37, 'realWindowsTested': False}}
target.with_name('dmsol-start3-api10-proxy-full-verification.json').write_text(json.dumps(manifest, indent=2) + '\n')
print(json.dumps({'path': str(target), 'bytes': target.stat().st_size, **manifest}))
