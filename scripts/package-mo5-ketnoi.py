"""Package connection changes separately and verify the successful claim engine is unchanged."""
from pathlib import Path
from zipfile import ZipFile, ZipInfo, ZIP_DEFLATED
import hashlib, json

root = Path(__file__).resolve().parents[1]
source, dist = root / 'src/mo5trong1-ketnoi', root / 'dist'
baseline = dist / 'mo5trong1.zip'
assert hashlib.sha256(baseline.read_bytes()).hexdigest() == 'b8f058f9c360475d082d5995c3dc1d5a37b64d6c677baafee7b9cb59afa3bff1'
names = ['.gitignore','HUONG-DAN.txt','browser-policy.mjs','browser-start.mjs','cli.mjs','core.mjs','files.mjs',
         'native-burst.mjs','session.mjs','connection-state.mjs','connection-diagnostics.mjs','package.json','package-lock.json','start.cmd']
changed = {'HUONG-DAN.txt','cli.mjs','session.mjs','package.json','package-lock.json'}
frozen = []
with ZipFile(baseline) as old:
    for original in old.namelist():
        name = original.removeprefix('mo5trong1/')
        if name.startswith('legacy/') or name not in changed:
            assert (source / name).read_bytes() == old.read(original), name
            frozen.append(name)
        if name.startswith('legacy/'):
            names.append(name)
assert len(frozen) == 20
names = sorted(names)
assert len(names) == 27
assert json.loads((source/'package.json').read_text())['version'] == '1.1.0'
target = dist/'mo5trong1-ketnoi-1.1.0.zip'
with ZipFile(target,'w',ZIP_DEFLATED,compresslevel=9) as archive:
    for name in names:
        assert not set(Path(name).parts) & {'private','reports','link-login','cookie-tai-khoan','node_modules'}
        info=ZipInfo('mo5trong1-ketnoi/'+name,date_time=(2026,12,2,0,0,0));info.compress_type=ZIP_DEFLATED
        archive.writestr(info,(source/name).read_bytes(),compresslevel=9)
with ZipFile(target) as archive:
    assert archive.testzip() is None
    for name in names: assert archive.read('mo5trong1-ketnoi/'+name) == (source/name).read_bytes()
sha=hashlib.sha256(target.read_bytes()).hexdigest()
(dist/'mo5trong1-ketnoi-1.1.0.sha256').write_text(sha+'  '+target.name+'\n')
print(json.dumps({'zip':str(target),'sha256':sha,'bytes':target.stat().st_size,'files':len(names),'unchangedBaselineFiles':len(frozen)}))
