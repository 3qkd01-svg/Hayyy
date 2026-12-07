"""Package the standalone login/scheduling/observation panel, with no user data."""
from pathlib import Path
from zipfile import ZipFile,ZipInfo,ZIP_DEFLATED
import hashlib,json
root=Path(__file__).resolve().parents[1];base=root/'src/mo5-panel'
names=['.gitignore','package.json','package-lock.json','start.cmd','start.ps1','HUONG-DAN.txt','config.mjs',
       'credential-store.ps1','file-login.mjs','chat-light.mjs','browser-start.mjs','server.mjs','session.mjs',
       'public/index.html','public/style.css','public/app.js']
assert len(names)==len(set(names))==16
target=root/'downloads/mo5-panel-0.1.0.zip';target.parent.mkdir(exist_ok=True)
with ZipFile(target,'w',ZIP_DEFLATED,compresslevel=9) as archive:
 for name in names:
  assert not set(Path(name).parts)&{'private','reports','node_modules','models'}
  item=ZipInfo('mo5-panel/'+name,(2026,12,7,0,0,0));item.compress_type=ZIP_DEFLATED
  archive.writestr(item,(base/name).read_bytes(),compresslevel=9)
with ZipFile(target) as archive:
 assert archive.testzip() is None
 for name in names:assert archive.read('mo5-panel/'+name)==(base/name).read_bytes()
digest=hashlib.sha256(target.read_bytes()).hexdigest()
target.with_suffix('.sha256').write_text(digest+'  '+target.name+'\n')
print(json.dumps({'path':str(target),'files':16,'bytes':target.stat().st_size,'sha256':digest}))
