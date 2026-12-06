import {writeFile,stat,mkdir} from 'node:fs/promises';
import {join,dirname} from 'node:path';
import {createRequire} from 'node:module';
await mkdir('reports',{recursive:true,mode:0o700});
const report={version:1,kind:'mo5-runtime-check',node:process.version,platform:process.platform,arch:process.arch,at:new Date().toISOString(),modules:[],passed:false};
if(process.platform==='win32'){
  const require=createRequire(join(process.cwd(),'package.json'));
  const native=join(dirname(require.resolve('onnxruntime-node')),'..','bin','napi-v3','win32','x64');
  const system=join(process.env.WINDIR??'C:\\Windows','System32');
  report.dllFiles=[];
  for(const [folder,names] of [[native,['onnxruntime_binding.node','onnxruntime.dll','DirectML.dll']],[system,['msvcp140.dll','msvcp140_1.dll','vcruntime140.dll','vcruntime140_1.dll','ucrtbase.dll','d3d12.dll']]])for(const name of names){
    const value=await stat(join(folder,name)).catch(()=>null);report.dllFiles.push({name,present:!!value,bytes:value?.size??null,source:folder===native?'package':'system'});
  }
}
await writeFile('reports/runtime-check.json',JSON.stringify(report,null,2));
for(const name of ['onnxruntime-node','sharp','@huggingface/transformers']){try{await import(name);report.modules.push({name,ok:true});}catch(e){report.modules.push({name,ok:false,errorCode:e.code??'IMPORT_FAILED',message:String(e.message).slice(0,2000)});break;}}
report.passed=report.modules.length===3&&report.modules.every(m=>m.ok);
await writeFile('reports/runtime-check.json',JSON.stringify(report,null,2));
console.log(JSON.stringify(report));if(!report.passed)process.exitCode=1;
