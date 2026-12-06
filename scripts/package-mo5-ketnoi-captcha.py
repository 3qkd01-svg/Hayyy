"""Package the integration and verify unchanged claim signing and budgets."""
from pathlib import Path
from zipfile import ZipFile, ZipInfo, ZIP_DEFLATED
import hashlib
import json

root = Path(__file__).resolve().parents[1]
source = root / 'src/mo5trong1-ketnoi-captcha'
baseline = root / 'dist/mo5trong1-ketnoi-1.1.2.zip'
assert hashlib.sha256(baseline.read_bytes()).hexdigest() == '1a1adb51857fa45c2580dec9a7a35d49daf6cae462a3ec8cea9c957d13d94fec'
changed = {'.gitignore','HUONG-DAN.txt','cli.mjs','session.mjs','site-navigation.mjs',
           'legacy/scheduled-reload.mjs','legacy/chat-light.mjs','native-burst.mjs','browser-policy.mjs','package.json','package-lock.json','start.cmd'}
frozen = []
with ZipFile(baseline) as old:
    names = [name.removeprefix('mo5trong1-ketnoi/') for name in old.namelist()]
    for name in names:
        if name not in changed:
            assert (source / name).read_bytes() == old.read('mo5trong1-ketnoi/' + name), name
            frozen.append(name)
    for begin, end in [('  async function dispatch','  const active='),
                       ('    allow(request){','    event(data){'),
                       ('    event(data){','  const isClaim=')]:
        before = old.read('mo5trong1-ketnoi/session.mjs').decode()
        after = (source / 'session.mjs').read_text()
        segment = after[after.index(begin):after.index(end)]
        if begin == '  async function dispatch':
            assert segment.count('    releaseAuthorization(true);\n') == 1
            segment = segment.replace('    releaseAuthorization(true);\n','')
        assert before[before.index(begin):before.index(end)] == segment, begin
names += ['captcha-gate.mjs','round-preparation.mjs','app-routes.mjs','npm-health.cjs','setup-runtime.ps1','vision-native-probe.mjs','idle-route-cycle.mjs','resource-diagnostics.mjs','disable-quickedit.ps1']
names += ['captcha/' + name for name in ['model-assets.mjs','model-source-manifest.json','refiner-source-manifest.json',
    'vision.mjs','native-vision.mjs','browser-vision.mjs','selection.mjs','refinement.mjs','watcher.mjs']]
names = sorted(names)
assert len(names) == len(set(names)) == 46
assert len(frozen) == 16
with ZipFile(root/'dist/mo5trong1-ketnoi-captcha-1.2.3.zip') as previous:
    for name in names:
        if name in {'captcha/selection.mjs','captcha/refinement.mjs','captcha/model-assets.mjs','captcha/model-source-manifest.json',
                    'captcha/refiner-source-manifest.json','app-routes.mjs','round-preparation.mjs','legacy/scheduled-reload.mjs'}:
            assert (source/name).read_bytes() == previous.read('mo5trong1-ketnoi-captcha/'+name), name
    assert (source/'captcha/native-vision.mjs').read_bytes() == previous.read('mo5trong1-ketnoi-captcha/captcha/vision.mjs')
with ZipFile(root/'dist/mo5trong1-ketnoi-captcha-1.3.0.zip') as previous:
    before = json.loads(previous.read('mo5trong1-ketnoi-captcha/package-lock.json'))
    after = json.loads((source/'package-lock.json').read_text())
    before['version'] = after['version']
    before['packages']['']['version'] = after['packages']['']['version']
    assert before == after, 'Dependency lock changed beyond application version'
    for name in names:
        if name.startswith('captcha/') or name in {'app-routes.mjs','round-preparation.mjs','legacy/scheduled-reload.mjs','setup-runtime.ps1','vision-native-probe.mjs'}:
            assert (source/name).read_bytes() == previous.read('mo5trong1-ketnoi-captcha/'+name), name
with ZipFile(root/'dist/mo5trong1-ketnoi-captcha-1.4.0.zip') as previous:
    before = previous.read('mo5trong1-ketnoi-captcha/native-burst.mjs').decode()
    after = (source/'native-burst.mjs').read_text()
    begin = '  const proto=XMLHttpRequest.prototype'
    assert before[before.index(begin):before.index('  Object.defineProperty(window,key')].strip() == after[after.index(begin):after.index('  function observe')].strip()
    begin = '      const status=probe();'
    end = "      plan=null;return {state:'finished',results,counts:Object.fromEntries(counts),blocked,mismatched};"
    assert before[before.index(begin):before.index(end)+len(end)] == after[after.index(begin):after.index(end)+len(end)]
version = json.loads((source/'package.json').read_text())['version']
assert version == '1.5.0'
target = root/f'dist/mo5trong1-ketnoi-captcha-{version}.zip'
target.parent.mkdir(exist_ok=True)
with ZipFile(target,'w',ZIP_DEFLATED,compresslevel=9) as z:
    for name in names:
        assert not set(Path(name).parts) & {'private','reports','node_modules','.models','models','link-login','cookie-tai-khoan'}
        entry = ZipInfo('mo5trong1-ketnoi-captcha/'+name,date_time=(2026,12,6,0,0,0))
        entry.compress_type=ZIP_DEFLATED
        z.writestr(entry,(source/name).read_bytes(),compresslevel=9)
with ZipFile(target) as z:
    assert z.testzip() is None
    for name in names:
        assert z.read('mo5trong1-ketnoi-captcha/'+name) == (source/name).read_bytes()
digest=hashlib.sha256(target.read_bytes()).hexdigest()
target.with_suffix('.sha256').write_text(digest+'  '+target.name+'\n')
manifest={'zip':str(target),'sha256':digest,'bytes':target.stat().st_size,'files':len(names),
          'unchangedBaselineFiles':len(frozen),'unchangedClaimSections':2,'dispatchOnlyAddedAuthorizationSignal':True,'nativeBudgetAndRequestBodyUnchanged':True,'fileList':names}
(root/f'dist/mo5trong1-ketnoi-captcha-{version}-manifest.json').write_text(json.dumps(manifest,indent=2)+'\n')
print(json.dumps(manifest))
