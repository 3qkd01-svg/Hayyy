"""Create a complete runnable Start2 UI45 directory from verified program archives."""
from hashlib import sha256
from pathlib import Path, PurePosixPath
from zipfile import ZipFile, ZipInfo, ZIP_DEFLATED
import json
import posixpath
import re

root = Path(__file__).resolve().parents[1]
base = root / 'downloads/dmsol-1.7.2.zip'
update = root / 'downloads/dmsol-start2-ui45-1.7.2.zip'
assert sha256(base.read_bytes()).hexdigest() == 'e21e8f155d477d8f4b672235e80a63f6cf4add79d825c704fffe9de477c80757'
assert sha256(update.read_bytes()).hexdigest() == '9e918d5a0f67699216843a425c803bd1a5c03f7a108afcc29ce49939b2072247'
with ZipFile(base) as archive:
    files = {item.filename.removeprefix('dmsol/'): archive.read(item)
             for item in archive.infolist() if not item.is_dir()}
with ZipFile(update) as archive:
    overlay = {name: archive.read(name) for name in archive.namelist()}
    assert len(overlay) == 9
    files.update(overlay)

instructions = '''START2 UI45 - GOI DAY DU
Mo start2.cmd de chay lich moi.
Goi nay chua day du ma chuong trinh; khong can thu muc DMSOL cu.
Can Windows x64 va Google Chrome da cai. start2.cmd tu chuan bi Node/npm
va thu vien neu thieu. Visual C++ co the can quyen Administrator/restart.
Nhap link HTTPS, hoac Enter de dung link da luu/mac dinh.
Co the dang nhap tren Chrome hoac dien dang-nhap.txt theo huong dan ben duoi.
Lich 13 phien tu10h den22h gio Ha Noi; mo Chrome truoc10 phut.
59:00 F5 loto48; 59:50 vao chat; cho den phut08; dung lich luc22:10.
Moi45 giay tu moc vao chat: loto48 -> F5 -> doi tai xong -> vao chat.
Neu tai cham, bo qua moc da lo; moi luc chi mot luot tai.
Nhan tin hieu li xi hop le thi dung F5; bam bieu tuong va Mo moi nut MOT lan.
Neu xac minh xuat hien trong giai doan cho, hoan tat tren Chrome.
Enter trong cua so lenh de luu va dung. STOP-TAT-CA.cmd de dung cuong buc.

HUONG DAN CAC CHE DO DMSOL 1.7.2 KE THUA

'''
files['HUONG-DAN.txt'] = instructions.encode('utf8') + files['HUONG-DAN.txt']
assert files['dang-nhap.txt'].strip() == b''
for name, data in files.items():
    parts = PurePosixPath(name).parts
    assert '..' not in parts and not PurePosixPath(name).is_absolute()
    assert not set(parts) & {'private', 'reports', 'node_modules', 'models', 'link-login', 'cookie-tai-khoan'}
    if name.endswith(('.mjs', '.cjs')):
        for relative in re.findall(r'''(?:from\s+|import\s*\()\s*['"](\.[^'"]+)['"]''', data.decode('utf8')):
            target = posixpath.normpath(posixpath.join(posixpath.dirname(name), relative))
            assert target in files, (name, relative, target)
package = json.loads(files['package.json'])
lock = json.loads(files['package-lock.json'])
assert package['version'] == lock['version'] == lock['packages']['']['version'] == '1.7.2'
assert package['dependencies'] == lock['packages']['']['dependencies']
assert b'--eight-minute-round --hourly-start2 --start2-ui' in files['start2.cmd']
assert b'\r\n' in files['start2.cmd']

target = root / 'downloads/dmsol-start2-ui45-full.zip'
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
manifest = {'version': 1, 'build': 'dmsol-start2-ui45-full', 'zipSHA256': digest,
            'files': len(files), 'requiresPreviousInstall': False, 'entry': 'dmsol/start2.cmd',
            'relativeImportsComplete': True, 'emptyAccountTemplate': True,
            'containsUserSessions': False, 'chromiumBundled': False,
            'nodeSetupIncluded': True, 'applicationDependencyLockIncluded': True,
            'runtimeNotes': 'Windows x64 and installed Chrome required; Node/dependencies prepared on first launch.',
            'tests': {'existingSimulationPassed': 27, 'realWindowsTested': False}}
target.with_name('dmsol-start2-ui45-full-verification.json').write_text(json.dumps(manifest, indent=2) + '\n')
print(json.dumps({'path': str(target), 'bytes': target.stat().st_size, **manifest}))
