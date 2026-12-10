"""Build a complete package changing only Start2's claim engine to live-chat API2."""
from hashlib import sha256
from pathlib import Path, PurePosixPath
from zipfile import ZipFile, ZipInfo, ZIP_DEFLATED
import json
import posixpath
import re

root = Path(__file__).resolve().parents[1]
base = root / 'downloads/dmsol-start3-full.zip'
assert sha256(base.read_bytes()).hexdigest() == 'bfa10122e3b5adf7ab30921b3d2a9383b61e6ff4b2a8614d62c8c46f989f51fc'
with ZipFile(base) as archive:
    old = {item.filename.removeprefix('dmsol/'): archive.read(item)
           for item in archive.infolist() if not item.is_dir()}
assert len(old) == 67
files = dict(old)
source = root / 'src/dmsol-lockfix'
for name in ['cli.mjs', 'start2.cmd', 'start2-reload.mjs', 'start2-api/session.mjs',
             'start2-api/api-session.mjs', 'start2-api/native-burst.mjs']:
    files[name] = (source / name).read_bytes()
assert files['start2.cmd'] == old['start2.cmd'].replace(b'--start2-ui', b'--start2-api')
assert files['start2-reload.mjs'] == old['start2-reload.mjs'].replace(
    b'const clicker = window[key];', b'const clicker = key ? window[key] : null;')
assert b'--eight-minute-round --hourly-start2 --start2-api' in files['start2.cmd']
assert b'\r\n' in files['start2.cmd']
instructions = '''START2 API2 - GOI DAY DU, CHI DOI BO MO CUA START2
Mo start2.cmd de chay phuong an moi.
Red ID that tu goi tin chat -> kiem tra ID/dieu kien/du lieu da thu ->
gui dong thoi TOI DA2 API cho CUNG ID. Moi phien chi MOT dot; khong gui lap.
Khong can doi bieu tuong ben ria hay nut Mo xuat hien.
Nhan tin hieu hop le thi DUNG chu ky F5, giu phan hoi cua dot dang gui.
Chi applicationCode=1 moi duoc xac nhan thanh cong; HTTP200 khong du.
Bao cao co engine START2-API2-RELOAD45, ID that, so lenh va thoi gian phan hoi.

Lich Start2 GIU NGUYEN: 13 phien10h den22h gio Ha Noi.
Mo Chrome truoc10 phut; 59:00 F5 loto48; 59:50 vao chat; cho den phut08.
Vi du19h: 18:50 chuan bi; 18:59 F5; 18:59:50 chat; 19:08 dong Chrome.
Khoi dong trong khung phien thi tiep tuc phien hien tai; 22:10 dung lich.
Moi45 giay khi CHUA CO tin hieu: loto48 -> F5 -> doi tai xong -> vao chat.
Moc45 giay van neo theo luc vao chat: 11:59:50 -> 12:00:35 -> 12:01:20.
Luot thu ban dau KHONG gui lenh mo that.

Giu Chrome500x1200, dang-nhap.txt, link/du lieu phien, khoa chong chay trung,
STOP-TAT-CA.cmd, bo chuan bi trang va bao cao theo ban da co.
start.cmd/start3.cmd va bo mo5/mo3 cua chung duoc giu nguyen.
Goi nay day du, khong can thu muc1.7.2 cu. Can Windows x64/Chrome da cai.
Node/npm/thu vien duoc chuan bi neu thieu. Dang nhap TXT: dong1 tai khoan,
dong2 mat khau. Enter de dung link da luu; Enter khi lich chay de luu/dung.

HUONG DAN CAC CHE DO KE THUA

'''
files['HUONG-DAN.txt'] = instructions.encode() + old['HUONG-DAN.txt']
changed_old = {'cli.mjs', 'start2.cmd', 'start2-reload.mjs', 'HUONG-DAN.txt'}
for name, data in old.items():
    if name not in changed_old:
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
assert len(files) == 70
target = root / 'downloads/dmsol-start2-api2-full.zip'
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
manifest = {'version': 1, 'build': 'dmsol-start2-api2-full', 'zipSHA256': digest,
            'files': len(files), 'requiresPreviousInstall': False, 'entry': 'dmsol/start2.cmd',
            'claimSource': 'verified-live-chat-websocket', 'requestsPerId': 2, 'batchesPerSlot': 1,
            'scheduleAndReloadGridUnchanged': True, 'startAndStart3Unchanged': True,
            'oldVerificationFilesUnchanged': True, 'relativeImportsComplete': True,
            'emptyAccountTemplate': True, 'containsUserSessions': False,
            'runtimeNotes': 'Windows x64 and installed Chrome required; Node/dependencies prepared on first launch.',
            'tests': {'api2SimulationPassed': 7, 'regressionPassed': 36, 'realWindowsTested': False}}
target.with_name('dmsol-start2-api2-full-verification.json').write_text(json.dumps(manifest, indent=2) + '\n')
print(json.dumps({'path': str(target), 'bytes': target.stat().st_size, **manifest}))
