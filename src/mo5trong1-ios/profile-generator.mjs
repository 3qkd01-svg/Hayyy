import {randomInt,randomUUID,createHash} from 'node:crypto';
import {access,mkdir,readdir,writeFile,copyFile} from 'node:fs/promises';
import {join,dirname,resolve,isAbsolute} from 'node:path';
import {fileURLToPath} from 'node:url';
import {readJson,writeJson} from './files.mjs';

const template=fileURLToPath(new URL('./',import.meta.url));
function allocationValid(value){return value?.version===1&&Array.isArray(value.fingerprints)&&value.fingerprints.length===70&&
  new Set(value.fingerprints).size===70&&value.fingerprints.every(v=>typeof v==='string'&&/^[a-f0-9]{64}$/.test(v))&&
  value.allocationSetId===createHash('sha256').update(value.fingerprints.join('\n')).digest('hex');}

export async function issueProfileBatch({registry,allocation,count=10}={}){
  if(!allocationValid(allocation))throw Error('IOS_ALLOCATION_INVALID');
  if(!Number.isInteger(count)||count<1||count>70)throw Error('IOS_BATCH_COUNT_INVALID');
  if(!registry||!isAbsolute(registry))throw Error('IOS_ISSUANCE_REGISTRY_REQUIRED');
  await mkdir(registry,{recursive:true,mode:0o700});
  const issued=new Set((await readdir(registry)).filter(n=>/^[a-f0-9]{64}\.json$/.test(n)).map(n=>n.slice(0,-5)));
  const pool=allocation.fingerprints.map((fingerprint,i)=>({fingerprint,machineNumber:i+1})).filter(p=>!issued.has(p.fingerprint));
  if(pool.length<count)throw Error('IOS_PROFILE_POOL_EXHAUSTED');
  for(let i=pool.length-1;i>0;i--){const j=randomInt(i+1);[pool[i],pool[j]]=[pool[j],pool[i]];}
  const result=[];
  for(const item of pool){
    const record={version:1,...item,allocationSetId:allocation.allocationSetId,issueId:randomUUID(),issuedAt:Date.now()};
    try{await writeFile(join(registry,item.fingerprint+'.json'),JSON.stringify(record)+'\n',{flag:'wx',mode:0o600});result.push(record);}
    catch(error){if(error.code!=='EEXIST')throw error;}
    if(result.length===count)return result;
  }
  // Concurrent generators can consume the remaining pool. Reservations are
  // never deleted or reused after an interruption: uniqueness takes priority.
  throw Error('IOS_PROFILE_POOL_EXHAUSTED');
}

export async function createDeviceBatch({source=template,destination,registry,count=10}={}){
  if(!destination||!isAbsolute(destination))throw Error('IOS_BATCH_DESTINATION_REQUIRED');
  const allocation=await readJson(join(source,'ios-allocations.json'));
  const distribution=await readJson(join(source,'distribution-files.json'));
  const files=distribution?.version===1?distribution.files:null;
  if(!Array.isArray(files)||files.length<30||new Set(files).size!==files.length)throw Error('IOS_DISTRIBUTION_INVALID');
  for(const name of files){
    if(typeof name!=='string'||isAbsolute(name)||name.includes('\\')||name.split('/').some(p=>['','..','private','node_modules','reports','link-login','cookie-tai-khoan'].includes(p)))throw Error('IOS_DISTRIBUTION_INVALID');
    await access(join(source,name));
  }
  try{await mkdir(destination,{recursive:false,mode:0o700});}catch(error){if(error.code==='EEXIST')throw Error('IOS_BATCH_OUTPUT_EXISTS');throw error;}
  const assignments=await issueProfileBatch({registry,allocation,count});const machines=[];
  for(let i=0;i<assignments.length;i++){
    const folder=join(destination,'VPS-'+String(i+1).padStart(2,'0')),assignment=assignments[i];
    for(const file of files){const output=join(folder,file);await mkdir(dirname(output),{recursive:true});await copyFile(join(source,file),output);}
    await writeJson(join(folder,'private','ios-identity.json'),{version:1,machineNumber:assignment.machineNumber,
      allocationSetId:assignment.allocationSetId,fingerprint:assignment.fingerprint});
    machines.push({folder,profileNumber:assignment.machineNumber,fingerprint:assignment.fingerprint,issueId:assignment.issueId});
  }
  await writeJson(join(destination,'BATCH-REPORT.json'),{version:1,allocationSetId:allocation.allocationSetId,
    generatedAt:Date.now(),count:machines.length,uniqueFingerprints:new Set(machines.map(m=>m.fingerprint)).size,machines});
  return {destination,count:machines.length,uniqueFingerprints:machines.length};
}

if(process.argv[1]===fileURLToPath(import.meta.url)){
  try{
    const args=process.argv.slice(2);if(args.length!==6||args[0]!=='--count'||args[2]!=='--destination'||args[4]!=='--registry')throw Error('IOS_GENERATOR_ARGUMENTS_INVALID');
    const result=await createDeviceBatch({count:Number(args[1]),destination:resolve(args[3]),registry:resolve(args[5])});
    console.log('DA TAO '+result.count+' THU MUC VPS; '+result.uniqueFingerprints+' BO THONG SO KHAC NHAU.');
    console.log('Chep MOI thu muc VPS sang MOT may rieng; mo start.cmd tai may do.');
    console.log(result.destination);
  }catch(error){console.error('DUNG BO TAO HO SO: '+(/^[A-Z0-9_]+$/.test(error.message)?error.message:'IOS_GENERATOR_LOCAL_ERROR'));process.exitCode=1;}
}
