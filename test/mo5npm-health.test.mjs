import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,mkdir,writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join,dirname} from 'node:path';
import {createRequire} from 'node:module';
const {checkNpm}=createRequire(import.meta.url)('../src/mo5trong1-ketnoi-captcha/npm-health.cjs');
async function fixture({missing='',cliFailure=false}={}){
  const root=await mkdtemp(join(tmpdir(),'mo5-npm-health-')),npm=join(root,'node_modules/npm');
  const files={
    'package.json':JSON.stringify({name:'npm',version:'10.9.4'}),
    'bin/npm-cli.js':cliFailure?'process.exit(9);':"console.log('10.9.4');",
    'node_modules/walk-up-path/index.js':'module.exports={};',
    'node_modules/walk-up-path/package.json':'{"name":"walk-up-path","main":"index.js"}',
    'node_modules/semver/functions/satisfies.js':'module.exports=()=>true;',
    'node_modules/@npmcli/config/index.js':"module.exports=require('walk-up-path');"
    ,'node_modules/@npmcli/config/package.json':'{"name":"@npmcli/config","main":"index.js"}'
  };
  for(const [name,body]of Object.entries(files)){
    if(name===missing)continue;const path=join(npm,name);await mkdir(dirname(path),{recursive:true});await writeFile(path,body);
  }
  return root;
}
test('npm must load its configuration and print its own version',async()=>{
  const result=checkNpm(await fixture());assert.deepEqual(result,{ok:true,npmVersion:'10.9.4'});
});
test('a present npm-cli.js does not hide missing walk-up-path',async()=>{
  const result=checkNpm(await fixture({missing:'node_modules/walk-up-path/index.js'}));
  assert.equal(result.ok,false);assert.equal(result.errorCode,'MODULE_NOT_FOUND');assert.match(result.message,/walk-up-path/);
});
test('a present npm-cli.js does not hide missing semver/functions/satisfies',async()=>{
  const result=checkNpm(await fixture({missing:'node_modules/semver/functions/satisfies.js'}));
  assert.equal(result.ok,false);assert.equal(result.errorCode,'MODULE_NOT_FOUND');assert.match(result.message,/semver/);
});
test('a failing npm CLI blocks startup even when modules load',async()=>{
  const result=checkNpm(await fixture({cliFailure:true}));assert.equal(result.ok,false);assert.equal(result.errorCode,'NPM_CLI_FAILED');
});
