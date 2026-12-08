import {createHash,randomUUID} from 'node:crypto';
import {createReadStream,createWriteStream} from 'node:fs';
import {mkdir,stat,rename,unlink,readFile} from 'node:fs/promises';
import {join,dirname} from 'node:path';
import {Readable,Transform} from 'node:stream';
import {pipeline as streamPipeline} from 'node:stream/promises';

export async function verifiedFile(file,expected){
  let info;try{info=await stat(file);}catch(error){if(error.code==='ENOENT')return false;throw error;}
  if(info.size!==expected.size)return false;
  const hash=createHash('sha256');for await(const chunk of createReadStream(file))hash.update(chunk);
  return hash.digest('hex')===expected.sha256;
}

export async function downloadVerified(url,file,expected,{signal,progress=()=>{}}={}){
  const temp=file+'.'+randomUUID()+'.part';
  await mkdir(dirname(file),{recursive:true});
  try{
    const response=await fetch(url,{signal:signal?AbortSignal.any([signal,AbortSignal.timeout(300000)]):AbortSignal.timeout(300000)});
    if(!response.ok||!response.body)throw Error('MODEL_DOWNLOAD_HTTP_'+response.status);
    const hash=createHash('sha256');let size=0,last=-1;
    const countAndHash=new Transform({transform(chunk,_encoding,callback){size+=chunk.length;hash.update(chunk);
      const step=Math.floor(size/expected.size*10);if(step>last){last=step;progress({file:expected.file,percent:Math.min(100,step*10)});}callback(null,chunk);}});
    await streamPipeline(Readable.fromWeb(response.body),countAndHash,createWriteStream(temp,{flags:'wx',mode:0o600}));
    if(size!==expected.size||hash.digest('hex')!==expected.sha256)throw Error('MODEL_INTEGRITY_FAILED');
    if(!await verifiedFile(file,expected))await rename(temp,file);
  }finally{await unlink(temp).catch(()=>{});}
}

export async function ensureModelAssets(root,{allowDownload=false,signal,progress,kind='base'}={}){
  const sources={base:['model-source-manifest.json','Xenova/clip-vit-base-patch32','6b7c523703ae26e39be4b03774966f8571c7f523'],
    refiner:['refiner-source-manifest.json','Xenova/clip-vit-large-patch14','c307790166907339eed5a9a53a249af534102536']};
  if(!Object.hasOwn(sources,kind))throw Error('MODEL_SOURCE_INVALID');
  const [resource,model,revision]=sources[kind];
  const manifest=JSON.parse(await readFile(new URL('./'+resource,import.meta.url),'utf8'));
  if(manifest.model!==model||manifest.revision!==revision||!Array.isArray(manifest.files))throw Error('MODEL_SOURCE_INVALID');
  const required=['config.json','preprocessor_config.json','tokenizer.json','tokenizer_config.json','onnx/model_quantized.onnx'];
  const allowed=new Set([...required,'special_tokens_map.json']);
  if(new Set(manifest.files.map(item=>item.file)).size!==manifest.files.length||required.some(name=>!manifest.files.some(item=>item.file===name)))throw Error('MODEL_SOURCE_INVALID');
  for(const item of manifest.files){
    if(!allowed.has(item.file)||!Number.isSafeInteger(item.size)||item.size<1||!/^[a-f0-9]{64}$/.test(item.sha256))throw Error('MODEL_SOURCE_INVALID');
    const file=join(root,item.file);
    if(await verifiedFile(file,item))continue;
    if(!allowDownload)throw Error('MODEL_MISSING_OR_UNVERIFIED');
    console.log(JSON.stringify({downloadingModelFile:item.file,bytes:item.size}));
    const url='https://huggingface.co/'+manifest.model+'/resolve/'+manifest.revision+'/'+item.file;
    await downloadVerified(url,file,item,{signal,progress});
  }
  return manifest;
}
