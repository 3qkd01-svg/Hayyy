"""Package Start3 separately, preserving the previously shipped Start/Start2 modes."""
from hashlib import sha256
from pathlib import Path, PurePosixPath
from zipfile import ZipFile, ZipInfo, ZIP_DEFLATED
import json
import posixpath
import re

root = Path(__file__).resolve().parents[1]
base = root / 'downloads/dmsol-start2-ui45-full.zip'
assert sha256(base.read_bytes()).hexdigest() == '33cfc1310e922cb4e70dd8feaeae7d7ccd8802c7766136da568864c990bc2f34'
with ZipFile(base) as archive:
    old = {item.filename.removeprefix('dmsol/'): archive.read(item)
           for item in archive.infolist() if not item.is_dir()}
assert len(old) == 61
files = dict(old)
source = root / 'src/dmsol-lockfix'
new_names = ['start3.cmd', 'start3/schedule.mjs', 'start3/native-burst.mjs',
             'start3/session.mjs', 'start3/api-session.mjs', 'start3/cli.mjs']
for name in new_names:
    assert name not in old
    files[name] = (source / name).read_bytes()
files['cli.mjs'] = (source / 'cli.mjs').read_bytes()

old_main = "if(process.argv[1]===fileURLToPath(import.meta.url)){const result=await run();if(!result?.ok)process.exitCode=1;}"
new_main = """if(process.argv[1]===fileURLToPath(import.meta.url)){
  const result=process.argv.includes('--start3')
    ?await (await import('./start3/cli.mjs')).run({base:root})
    :await run();
  if(!result?.ok)process.exitCode=1;
}"""
assert old_main in old['cli.mjs'].decode()
assert files['cli.mjs'] == old['cli.mjs'].decode().replace(old_main, new_main).encode()
assert files['start3.cmd'] == old['start.cmd'].replace(
    b'"%MO5_NODE%" "%~dp0cli.mjs"', b'"%MO5_NODE%" "%~dp0cli.mjs" --start3')

instructions = '''START3 - PHUONG AN MOI RIENG, GIU START/START2
Mo start3.cmd de chay. start.cmd va start2.cmd giu nguyen cach chay cu.
Day la goi DAY DU, khong can cai ban 1.7.2 truoc.
Can Windows x64 va Google Chrome da cai. Node/npm/thu vien se duoc chuan bi
bang setup-runtime.ps1 neu thieu. Visual C++ co the can Administrator/restart.
Nhap link HTTPS; Enter de giu link da luu/mac dinh. Chrome 500 x 1200.
Dien dang-nhap.txt: dong1 tai khoan, dong2 mat khau. Khong gui tep nay cho ai.
Neu TXT trong/khong hop le, dang nhap truc tiep tren Chrome trong120 giay.

Lich gio Ha Noi: 11h,13h,15h,17h,19h,21h. Het ngay doi11h hom sau.
Vi du phien19h:
18:48:00 mo Chrome moi -> kiem tra trang/dang nhap -> chat1 luot -> loto48.
18:55:00 F5 loto48 MOT lan.
18:59:20 F5 loto48 MOT lan nua.
18:59:50 vao chat; tam dung tac vu nen/tu tai lai/tu khoi phuc.
19:00:00 den19:01:00: red ID that tu chat -> toi da3 API/cung ID, MOT dot.
Sau19:01:00 ghi ket qua, huy phien Chrome, dong trinh duyet, cho phien sau.
Neu khoi dong muon, bo moc F5 da lo; khong F5 bu sat gio.
Chi code ung dung=1 moi la thanh cong. HTTP200 khong du de xac nhan.
ID/khung gio da thu van duoc luu de tranh gui lap.

Lan dau co luot kiem tra KHONG mo that; moi buoc cach2 giay sau khi xong.
Neu chuan bi/kiem tra di qua phut49 truoc phien hien tai, tiep tuc phien that
trong CUNG Chrome. Khong dong Chrome de lam lai luot thu.

Moi phien Start3 dung context Chrome moi: KHONG nap hay ghi session.json.
Cookie/localStorage cua phien Start3 duoc huy khi dong context/trinh duyet.
Giu dang-nhap.txt, link-login, du lieu ID va reports. Tep cookie cua che do cu
khong bi sua/xoa; Start3 bo qua no de dang nhap lai moi phien.
Enter de luu/dung. STOP-TAT-CA.cmd dung cac tien trinh DMSOL theo co che cu.
Bao cao Start3: reports/start3-*.json. Cac che do dung chung khoa chong chay
trung trong mot thu muc; khong mo Start va Start3 dong thoi trong cung ban.

HUONG DAN CAC CHE DO CU (GIU NGUYEN)

'''
files['HUONG-DAN.txt'] = instructions.encode() + old['HUONG-DAN.txt']
assert files['dang-nhap.txt'].strip() == b''
for name, data in old.items():
    if name not in {'cli.mjs', 'HUONG-DAN.txt'}:
        assert files[name] == data, name
for name, data in files.items():
    parts = PurePosixPath(name).parts
    assert '..' not in parts and not PurePosixPath(name).is_absolute()
    assert not set(parts) & {'private', 'reports', 'node_modules', 'models', 'link-login', 'cookie-tai-khoan'}
    if name.endswith(('.mjs', '.cjs')):
        for relative in re.findall(r'''(?:from\s+|import\s*\()\s*['"](\.[^'"]+)['"]''', data.decode()):
            target = posixpath.normpath(posixpath.join(posixpath.dirname(name), relative))
            assert target in files, (name, relative, target)
assert len(files) == 67
target = root / 'downloads/dmsol-start3-full.zip'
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
manifest = {'version': 1, 'build': 'dmsol-start3-full', 'zipSHA256': digest,
            'files': len(files), 'requiresPreviousInstall': False, 'entry': 'dmsol/start3.cmd',
            'oldLaunchersUnchanged': True, 'oldVerificationFilesUnchanged': True,
            'relativeImportsComplete': True, 'emptyAccountTemplate': True,
            'containsUserSessions': False, 'chromiumBundled': False,
            'nodeSetupIncluded': True, 'applicationDependencyLockIncluded': True,
            'browserState': 'New nonpersistent context each slot; no session restore/write.',
            'tests': {'simulationTestsPassed': 36, 'realWindowsTested': False}}
target.with_name('dmsol-start3-full-verification.json').write_text(json.dumps(manifest, indent=2) + '\n')
print(json.dumps({'path': str(target), 'bytes': target.stat().st_size, **manifest}))
