"""Package the Start3 ten-request update without changing other launch modes."""
from hashlib import sha256
from pathlib import Path, PurePosixPath
from zipfile import ZipFile, ZipInfo, ZIP_DEFLATED
import json
import posixpath
import re

root = Path(__file__).resolve().parents[1]
base = root / 'downloads/dmsol-start2-api2-full.zip'
assert sha256(base.read_bytes()).hexdigest() == '1981b2ffafa0797e94d0e2f718abb5ef0fff9201937c9d27d03e6e8d75aeb7a3'
with ZipFile(base) as archive:
    old = {item.filename.removeprefix('dmsol/'): archive.read(item)
           for item in archive.infolist() if not item.is_dir()}
assert len(old) == 70
files = dict(old)
updated = ['start3/native-burst.mjs', 'start3/api-session.mjs', 'start3/cli.mjs']
for name in updated:
    files[name] = (root / 'src/dmsol-lockfix' / name).read_bytes()
assert b'length:10' in files['start3/native-burst.mjs']
assert b'plannedAttempts:10' in files['start3/api-session.mjs']
assert b'perId:10,maximum:10' in files['start3/api-session.mjs']
assert b'START3-NATIVE-10' in files['start3/api-session.mjs']
instructions = '''START3 API10 - GOI DAY DU
Mo start3.cmd. Doi rieng bo gui Start3 tu3 thanh TOI DA10 API dong thoi
cho CUNG red ID that tu chat. Chi MOT dot moi phien; khong gui lap.
Giu kiem tra ID that, ID/khung gio da thu, cua so thoi gian va gioi han tan suat.
Chi can MOT phan hoi applicationCode=1: bao thanh cong NGAY, du cac phan hoi
khac bao loi. Khong ghi de thanh cong bang loi. Bao cao engine START3-NATIVE-10.

Start3: 11/13/15/17/19/21 gio Ha Noi; mo Chrome truoc12 phut, tai phut48.
F5 loto48 MOT lan luc55:00 va MOT lan luc59:20; vao chat59:50.
Cho ID that tu gio phat den phut01; sau do ghi bao cao va dong Chrome.
Moi phien dang nhap lai tu dang-nhap.txt, khong nap/ghi session.json.
Huy context/cookie/du lieu phien Start3 khi dong. Giu TXT/link/ID/reports.
Khoi dong lan dau: kiem tra KHONG mo that; neu qua phut49 thi tiep tuc
phien that trong cung Chrome. Lich va cac tinh nang khac khong thay doi.

start.cmd van toi da5 API. start2.cmd van toi da2 API, lich moi gio10-22h
va chu ky45 giay. Cac bo xac minh/dang nhap/STOP-TAT-CA.cmd giu nguyen.
Goi nay day du, khong can thu muc1.7.2 cu. Can Windows x64/Chrome da cai.
Node/npm/thu vien duoc chuan bi khi thieu. TXT: dong1 tai khoan, dong2 mat khau.
Enter de dung link da luu; Enter trong cua so lich de luu/dung.

HUONG DAN CAC CHE DO KE THUA
Thong so Start3=3 trong huong dan ban cu ben duoi da duoc thay bang10.

'''
files['HUONG-DAN.txt'] = instructions.encode() + old['HUONG-DAN.txt']
for name, data in old.items():
    if name not in {*updated, 'HUONG-DAN.txt'}:
        assert files[name] == data, name
assert files['dang-nhap.txt'].strip() == b''
for name, data in files.items():
    parts = PurePosixPath(name).parts
    assert '..' not in parts and not PurePosixPath(name).is_absolute()
    assert not set(parts) & {'private', 'reports', 'node_modules', 'models', 'link-login', 'cookie-tai-khoan'}
    if name.endswith(('.mjs', '.cjs')):
        for relative in re.findall(r'''(?:from\s+|import\s*\()\s*['"](\.[^'"]+)['"]''', data.decode()):
            target = posixpath.normpath(posixpath.join(posixpath.dirname(name), relative))
            assert target in files, (name, relative, target)
target = root / 'downloads/dmsol-start3-api10-full.zip'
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
manifest = {'version': 1, 'build': 'dmsol-start3-api10-full', 'zipSHA256': digest,
            'files': len(files), 'requiresPreviousInstall': False, 'entry': 'dmsol/start3.cmd',
            'claimSource': 'verified-live-chat-websocket', 'requestsPerId': 10, 'batchesPerSlot': 1,
            'scheduleUnchanged': True, 'startAndStart2Unchanged': True,
            'oldVerificationFilesUnchanged': True, 'relativeImportsComplete': True,
            'emptyAccountTemplate': True, 'containsUserSessions': False,
            'tests': {'simulationPassed': 24, 'realWindowsTested': False}}
target.with_name('dmsol-start3-api10-full-verification.json').write_text(json.dumps(manifest, indent=2) + '\n')
print(json.dumps({'path': str(target), 'bytes': target.stat().st_size, **manifest}))
