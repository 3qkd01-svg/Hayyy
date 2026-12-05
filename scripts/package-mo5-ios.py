"""Build the separate mobile-emulation edition; freeze the existing claim engine."""
from pathlib import Path
from zipfile import ZipFile, ZipInfo, ZIP_DEFLATED
import hashlib, json
root=Path(__file__).resolve().parents[1]
source,dist=root/'src/mo5trong1-ios',root/'dist'
baseline=dist/'mo5trong1-ketnoi-1.1.2.zip'
assert hashlib.sha256(baseline.read_bytes()).hexdigest()=='1a1adb51857fa45c2580dec9a7a35d49daf6cae462a3ec8cea9c957d13d94fec'
changed={'HUONG-DAN.txt','cli.mjs','session.mjs','browser-start.mjs','package.json','package-lock.json'}
frozen=[]
with ZipFile(baseline) as old:
    originals=[p.removeprefix('mo5trong1-ketnoi/') for p in old.namelist()]
    for name in originals:
        if name not in changed:
            assert (source/name).read_bytes()==old.read('mo5trong1-ketnoi/'+name),name
            frozen.append(name)
    session=(source/'session.mjs').read_text().replace("release:'1.2.0-ios'","release:'1.1.2-ketnoi'").replace('    deviceProfile:session.deviceProfile??null,\n','')
    assert session.encode()==old.read('mo5trong1-ketnoi/session.mjs')
assert len(frozen)==22
names=sorted(originals+['mobile-profile.mjs','ios-allocations.json','profile-generator.mjs','distribution-files.json'])
assert len(names)==32
(source/'distribution-files.json').write_text(json.dumps({'version':1,'files':names},indent=2)+'\n')
target=dist/'mo5trong1-ios-1.2.0.zip'
assert json.loads((source/'package.json').read_text())['version']=='1.2.0'
with ZipFile(target,'w',ZIP_DEFLATED,compresslevel=9) as z:
    for name in names:
        assert not set(Path(name).parts)&{'private','node_modules','reports','link-login','cookie-tai-khoan'}
        info=ZipInfo('mo5trong1-ios/'+name,date_time=(2026,12,5,0,0,0));info.compress_type=ZIP_DEFLATED
        z.writestr(info,(source/name).read_bytes(),compresslevel=9)
with ZipFile(target) as z:
    assert z.testzip() is None
    for name in names:assert z.read('mo5trong1-ios/'+name)==(source/name).read_bytes()
sha=hashlib.sha256(target.read_bytes()).hexdigest()
(dist/'mo5trong1-ios-1.2.0.sha256').write_text(sha+'  '+target.name+'\n')
print(json.dumps({'zip':str(target),'sha256':sha,'files':len(names),'unchangedBaselineFiles':len(frozen),'claimEngineUnchanged':True}))
