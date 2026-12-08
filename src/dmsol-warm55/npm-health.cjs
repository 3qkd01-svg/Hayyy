const {existsSync,readFileSync}=require('node:fs');
const {join}=require('node:path');
const {createRequire}=require('node:module');
const {spawnSync}=require('node:child_process');
function checkNpm(directory,{nodeExecutable=process.execPath}={}){
  try{
    const npm=join(directory,'node_modules','npm'),cli=join(npm,'bin','npm-cli.js');
    if(!existsSync(cli))throw Object.assign(Error('Missing npm-cli.js'),{code:'MODULE_NOT_FOUND'});
    for(const path of ['node_modules/semver/functions/satisfies.js','node_modules/walk-up-path/package.json','node_modules/@npmcli/config/package.json']){
      if(!existsSync(join(npm,path)))throw Object.assign(Error('Missing npm dependency: '+path),{code:'MODULE_NOT_FOUND'});
    }
    const metadata=JSON.parse(readFileSync(join(npm,'package.json'),'utf8'));
    const fromNpm=createRequire(join(npm,'package.json'));
    fromNpm('semver/functions/satisfies');fromNpm('walk-up-path');fromNpm('@npmcli/config');
    const result=spawnSync(nodeExecutable,[cli,'--version'],{encoding:'utf8',timeout:15000,windowsHide:true});
    if(result.error)throw result.error;
    if(result.status!==0||result.stdout.trim()!==metadata.version)throw Object.assign(Error('npm --version failed: '+String(result.stderr).slice(0,1000)),{code:'NPM_CLI_FAILED'});
    return {ok:true,npmVersion:metadata.version};
  }catch(error){return {ok:false,errorCode:error.code??'NPM_CHECK_FAILED',message:String(error.message).slice(0,2000)};}
}
module.exports={checkNpm};
if(require.main===module){const result=checkNpm(process.argv[2]??'');console.log(JSON.stringify(result));if(!result.ok)process.exitCode=1;}
