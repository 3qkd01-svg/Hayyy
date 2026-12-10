"""Package Start4 as a separate application-entry launcher of Start3 Proxy."""
from hashlib import sha256
from pathlib import Path, PurePosixPath
from zipfile import ZipFile, ZipInfo, ZIP_DEFLATED
import json
import posixpath
import re

root = Path(__file__).resolve().parents[1]
base = root / 'downloads/dmsol-start3-api10-proxy-full.zip'
assert sha256(base.read_bytes()).hexdigest() == '3a8c23cd4c0d8900d61802ede85d5622e2f9e8b550f4a36ffe1f967879d2d741'
with ZipFile(base) as archive:
    old = {item.filename.removeprefix('dmsol/'): archive.read(item)
           for item in archive.infolist() if not item.is_dir()}
assert len(old) == 73
files = dict(old)
source = root / 'src/dmsol-lockfix'
for name in ['cli.mjs', 'start4.cmd', 'start4/cli.mjs']:
    files[name] = (source / name).read_bytes()
expected = old['start3/cli.mjs'].decode().replace('START3', 'START4').replace('start3', 'start4')
expected = expected.replace('{applicationUrls, verificationEntryUrl}', '{applicationUrls}')
expected = expected.replace("from './api-session.mjs'", "from '../start3/api-session.mjs'")
expected = expected.replace("from './schedule.mjs'", "from '../start3/schedule.mjs'")
expected = expected.replace('const entryUrl = verificationEntryUrl(target);', 'const entryUrl = target;')
expected = expected.replace("await recorder.completed('verification-link-opened');", "await recorder.completed('saved-link-opened');")
expected = expected.replace("      if (signal.aborted || schedule.state === 'stopped') break;", "      if (schedule.mode === 'start3-48') schedule.mode = 'start4-48';\n      if (signal.aborted || schedule.state === 'stopped') break;")
expected = expected.replace("knownIds: ledger.known, reserve: ledger.reserve, cancelled: () => signal.aborted});", "knownIds: ledger.known, reserve: ledger.reserve, cancelled: () => signal.aborted,\n            log: message => console.log(String(message).replace(/^START3(?=\\s)/, 'START4'))});")
assert files['start4/cli.mjs'] == expected.encode()
assert files['start4.cmd'] == old['start3.cmd'].replace(b'--start3', b'--start4')
old_dispatch = """  const result=process.argv.includes('--start3')
    ?await (await import('./start3/cli.mjs')).run({base:root})
    :await run();"""
new_dispatch = """  const result=process.argv.includes('--start4')
    ?await (await import('./start4/cli.mjs')).run({base:root})
    :process.argv.includes('--start3')
      ?await (await import('./start3/cli.mjs')).run({base:root})
      :await run();"""
assert files['cli.mjs'] == old['cli.mjs'].decode().replace(old_dispatch, new_dispatch).encode()
instructions = '''START4 - MO THANG TRANG UNG DUNG, GIU CHUC NANG START3 PROXY
Mo start4.cmd. Chrome mo link ung dung /mobile/ va loto48 da luu.
KHONG chu dong mo /__verify/check khi khoi dong hay mo phien theo lich.
Neu link da luu truoc day la /__verify/check, chuyen ve /mobile/ de mo.
Neu CHINH website chuyen sang xac minh, bo xu ly cu van giu nguyen.

Giu Chrome500x1200; TXT dang nhap; proxy.txt hai dong link xoay/endpoint
IP:PORT:USER:PASS; moi lan mo Chrome goi xoay mot lan va cho2 giay.
Giu lich11/13/15/17/19/21 gio Ha Noi: chuan bi48, F5 55:00 va59:20,
vao chat59:50; cho ID that den phut01. Moi ID toi da10 API dong thoi,
mot dot/phien; chi can MOT phan hoi applicationCode=1 la bao thanh cong.
Giu luot thu ban dau, dang nhap lai moi phien, huy du lieu phien Chrome,
link/ID/reports duoc giu, Enter de dung va STOP-TAT-CA.cmd nhu cu.

Bao cao moi: reports/start4-*.json. start.cmd/start2.cmd/start3.cmd giu nguyen.
Goi DAY DU, khong can cai ban cu. Can Windows x64/Chrome da cai; Node va
thu vien duoc chuan bi khi thieu. Dien proxy.txt truoc khi Enter o cau hoi link.
HUONG-DAN-PROXY.txt mo ta dinh dang proxy duoc ke thua tu Start3.

HUONG DAN CAC CHE DO CU (DUOC GIU NGUYEN)

'''
files['HUONG-DAN.txt'] = instructions.encode() + old['HUONG-DAN.txt']
for name, data in old.items():
    if name not in {'cli.mjs', 'HUONG-DAN.txt'}:
        assert files[name] == data, name
assert not files['proxy.txt'].strip() and not files['dang-nhap.txt'].strip()
for name, data in files.items():
    parts = PurePosixPath(name).parts
    assert '..' not in parts and not PurePosixPath(name).is_absolute()
    assert not set(parts) & {'private', 'reports', 'node_modules', 'models', 'link-login', 'cookie-tai-khoan'}
    if name.endswith(('.mjs', '.cjs')):
        for relative in re.findall(r'''(?:from\s+|import\s*\()\s*['"](\.[^'"]+)['"]''', data.decode()):
            target = posixpath.normpath(posixpath.join(posixpath.dirname(name), relative))
            assert target in files, (name, relative, target)
assert len(files) == 75
target = root / 'downloads/dmsol-start4-full.zip'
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
manifest = {'version': 1, 'build': 'dmsol-start4-full', 'zipSHA256': digest,
            'files': len(files), 'requiresPreviousInstall': False, 'entry': 'dmsol/start4.cmd',
            'initialNavigation': 'saved application /mobile/ lottery/48', 'opensVerifyInitially': False,
            'requestsPerId': 10, 'batchesPerSlot': 1, 'proxyConfiguration': 'proxy.txt',
            'start3SourceUnchanged': True, 'nativeClaimEngineUnchanged': True,
            'oldVerificationFilesUnchanged': True, 'relativeImportsComplete': True,
            'emptyAccountAndProxyTemplates': True, 'containsUserSessions': False,
            'tests': {'localPassed': 42, 'realWindowsTested': False}}
target.with_name('dmsol-start4-full-verification.json').write_text(json.dumps(manifest, indent=2) + '\n')
print(json.dumps({'path': str(target), 'bytes': target.stat().st_size, **manifest}))
