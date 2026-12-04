"""Package connection changes separately and verify the successful claim engine is unchanged."""
from pathlib import Path
from zipfile import ZipFile, ZipInfo, ZIP_DEFLATED
import hashlib, json

root = Path(__file__).resolve().parents[1]
source, dist = root / 'src/mo5trong1-ketnoi', root / 'dist'
baseline = dist / 'mo5trong1.zip'
assert hashlib.sha256(baseline.read_bytes()).hexdigest() == 'b8f058f9c360475d082d5995c3dc1d5a37b64d6c677baafee7b9cb59afa3bff1'
names = ['.gitignore','HUONG-DAN.txt','browser-policy.mjs','browser-start.mjs','cli.mjs','core.mjs','files.mjs',
         'native-burst.mjs','session.mjs','connection-state.mjs','connection-diagnostics.mjs','site-navigation.mjs','package.json','package-lock.json','start.cmd']
changed = {'HUONG-DAN.txt','cli.mjs','session.mjs','browser-start.mjs','browser-policy.mjs','package.json','package-lock.json'}
frozen = []
with ZipFile(baseline) as old:
    for original in old.namelist():
        name = original.removeprefix('mo5trong1/')
        if name.startswith('legacy/') or name not in changed:
            assert (source / name).read_bytes() == old.read(original), name
            frozen.append(name)
        if name.startswith('legacy/'):
            names.append(name)
assert len(frozen) == 18
previous=dist/'mo5trong1-ketnoi-1.1.1.zip'
assert hashlib.sha256(previous.read_bytes()).hexdigest() == '7b4ac72d9f357e52af4c7458643c86a4ad24e80eaf5c56a1ef3ec35168a89447'
with ZipFile(previous) as old:
    for name in ['native-burst.mjs','core.mjs','connection-state.mjs','connection-diagnostics.mjs','files.mjs','start.cmd']:
        assert (source/name).read_bytes() == old.read('mo5trong1-ketnoi/'+name), name
    # Navigation/recovery changes must not alter claim signing, forwarding,
    # ID admission, or the one-burst/five-request dispatch implementation.
    for name,begin,end in [('browser-policy.mjs','  async function transmit','  async function fallback'),
                           ('session.mjs','  async function dispatch','  const active='),
                           ('session.mjs','    allow(request){','    event(data){')]:
        current=(source/name).read_text(); previous_text=old.read('mo5trong1-ketnoi/'+name).decode()
        assert current[current.index(begin):current.index(end)] == previous_text[previous_text.index(begin):previous_text.index(end)], name
names = sorted(names)
assert len(names) == 28
release=json.loads((source/'package.json').read_text())['version']
assert release == '1.1.2'
target = dist/('mo5trong1-ketnoi-'+release+'.zip')
with ZipFile(target,'w',ZIP_DEFLATED,compresslevel=9) as archive:
    for name in names:
        assert not set(Path(name).parts) & {'private','reports','link-login','cookie-tai-khoan','node_modules'}
        info=ZipInfo('mo5trong1-ketnoi/'+name,date_time=(2026,12,4,0,0,0));info.compress_type=ZIP_DEFLATED
        archive.writestr(info,(source/name).read_bytes(),compresslevel=9)
with ZipFile(target) as archive:
    assert archive.testzip() is None
    for name in names: assert archive.read('mo5trong1-ketnoi/'+name) == (source/name).read_bytes()
sha=hashlib.sha256(target.read_bytes()).hexdigest()
(dist/('mo5trong1-ketnoi-'+release+'.sha256')).write_text(sha+'  '+target.name+'\n')
print(json.dumps({'zip':str(target),'sha256':sha,'bytes':target.stat().st_size,'files':len(names),'unchangedBaselineFiles':len(frozen)}))
