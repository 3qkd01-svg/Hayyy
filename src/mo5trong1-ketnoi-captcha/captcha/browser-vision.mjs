import {createServer} from 'node:http';
import {createReadStream} from 'node:fs';
import {stat} from 'node:fs/promises';
import {join,dirname,extname} from 'node:path';
import {fileURLToPath} from 'node:url';
import {createRequire} from 'node:module';
import {chromium} from 'playwright-core';
import {launchBrowser} from '../browser-start.mjs';
import {ensureModelAssets} from './model-assets.mjs';
import {animals} from './selection.mjs';
import {refinementPlan,combineRefinement} from './refinement.mjs';

const require=createRequire(import.meta.url);
const distribution=dirname(require.resolve('@huggingface/transformers'));
const distFiles=new Set(['transformers.min.js','ort-wasm-simd-threaded.jsep.mjs','ort-wasm-simd-threaded.jsep.wasm']);
const modelFiles=new Set(['config.json','preprocessor_config.json','tokenizer_config.json','tokenizer.json','vocab.json','merges.txt','special_tokens_map.json','onnx/model_quantized.onnx']);
const reserved=new Set([22,8000,8001,8080,8081,8082,8083,8085,9222,31460,50002]);

export async function createVisionServer({directory,refinementDirectory}){
  let origin;
  const server=createServer(async(req,res)=>{
    try{
      if(!origin||req.headers.host!==new URL(origin).host||!['GET','HEAD'].includes(req.method)){res.writeHead(403);res.end();return;}
      const path=new URL(req.url,origin).pathname;
      res.setHeader('Cross-Origin-Opener-Policy','same-origin');res.setHeader('Cross-Origin-Embedder-Policy','require-corp');res.setHeader('Cross-Origin-Resource-Policy','same-origin');
      if(path==='/'){res.setHeader('Content-Type','text/html; charset=utf-8');res.end('<!doctype html><meta charset="utf-8"><title>MO5 local image recognition</title>');return;}
      let file;
      if(path.startsWith('/dist/')&&distFiles.has(path.slice(6)))file=join(distribution,path.slice(6));
      for(const [prefix,root]of [['/models/base/',directory],['/models/refiner/',refinementDirectory]]){
        if(root&&path.startsWith(prefix)&&modelFiles.has(path.slice(prefix.length)))file=join(root,path.slice(prefix.length));
      }
      if(!file){res.writeHead(404);res.end();return;}
      const info=await stat(file);res.setHeader('Content-Length',info.size);
      res.setHeader('Content-Type',({'.js':'text/javascript','.mjs':'text/javascript','.json':'application/json','.wasm':'application/wasm'})[extname(file)]??'application/octet-stream');
      if(req.method==='HEAD'){res.end();return;}
      createReadStream(file).on('error',()=>res.destroy()).pipe(res);
    }catch{if(!res.headersSent)res.writeHead(404);res.end();}
  });
  server.on('clientError',(_error,socket)=>socket.destroy());
  do{
    await new Promise((resolve,reject)=>{server.once('error',reject);server.listen(0,'127.0.0.1',()=>{server.off('error',reject);resolve();});});
    if(!reserved.has(server.address().port))break;
    await new Promise(resolve=>server.close(resolve));
  }while(true);
  origin='http://127.0.0.1:'+server.address().port;
  return {origin,async close(){server.closeAllConnections();await new Promise(resolve=>server.close(resolve));}};
}

export async function createBrowserVision({directory=fileURLToPath(new URL('./models/',import.meta.url)),
  refinementDirectory=join(directory,'..','clip-large-c30779016690'),signal,log=console.log,enableRefinement=true,
  launch=()=>launchBrowser({selection:'chrome',allowFallback:false,base:fileURLToPath(new URL('../',import.meta.url)),log,
    launch:options=>chromium.launch({...options,headless:true,args:[...options.args,'--disable-gpu']})}).then(result=>result.browser),
  initializationTimeoutMs=180000,inferenceTimeoutMs=180000}={}){
  const source=await ensureModelAssets(directory,{allowDownload:true,signal,progress:row=>log('Tai mo hinh: '+row.percent+'%')});
  const refinementSource=enableRefinement?await ensureModelAssets(refinementDirectory,{kind:'refiner',allowDownload:true,signal,
    progress:row=>log('Tai mo hinh bo sung: '+row.percent+'%')}):null;
  if(signal?.aborted)throw Error('STOPPED');
  const server=await createVisionServer({directory,refinementDirectory});let browser,page,closed=false;
  const dispose=async()=>{if(closed)return;closed=true;signal?.removeEventListener('abort',onAbort);await browser?.close().catch(()=>{});await server.close().catch(()=>{});};
  const onAbort=()=>{void dispose();};signal?.addEventListener('abort',onAbort,{once:true});
  try{
    log('Khoi dong bo nhan dang Chrome WebAssembly...');
    browser=await launch({channel:'chrome',headless:true,args:['--disable-gpu']});
    if(closed||signal?.aborted){await browser.close();throw Error('STOPPED');}
    const context=await browser.newContext({serviceWorkers:'block',acceptDownloads:false,ignoreHTTPSErrors:false});
    await context.route('**/*',route=>{let local=false;try{const url=route.request().url();local=new URL(url).origin===server.origin||/^data:image\/(png|jpeg|webp);base64,/i.test(url);}catch{}return local?route.continue():route.abort('blockedbyclient');});
    page=await context.newPage();await page.goto(server.origin,{waitUntil:'load',timeout:15000});
    let deadline;
    const initialize=page.evaluate(async({origin,labels})=>{
      const {pipeline,env,RawImage}=await import('/dist/transformers.min.js');
      env.allowRemoteModels=false;env.allowLocalModels=true;env.localModelPath=origin+'/models/';env.useBrowserCache=false;
      env.backends.onnx.wasm.wasmPaths=origin+'/dist/';env.backends.onnx.wasm.numThreads=Math.max(1,Math.min(2,navigator.hardwareConcurrency||1));env.backends.onnx.wasm.proxy=false;
      const engines={base:await pipeline('zero-shot-image-classification','base',{device:'wasm',dtype:'q8',local_files_only:true})};
      globalThis.__mo5Vision=async(dataUrls,kind)=>{
        if(!engines[kind])engines[kind]=await pipeline('zero-shot-image-classification',kind,{device:'wasm',dtype:'q8',local_files_only:true});
        const nameFor=new Map(labels.map(([name,text])=>[text,name])),passes=[];
        for(const [view,background,template]of [['white','#ffffff','This is a picture of {}.'],['black','#000000','This is a picture of {}.'],['white-cropped-description','#ffffff','A cropped photo of {}.']]){
          const started=performance.now(),scores=[];
          for(const url of dataUrls){
            let bitmap;
            try{const blob=await (await fetch(url)).blob();bitmap=await createImageBitmap(blob);}catch{throw Error('CHALLENGE_IMAGE_DECODE_FAILED');}
            if(bitmap.width*bitmap.height>4194304){bitmap.close();throw Error('CHALLENGE_IMAGE_DECODE_FAILED');}
            const canvas=document.createElement('canvas');canvas.width=bitmap.width;canvas.height=bitmap.height;
            const ctx=canvas.getContext('2d',{willReadFrequently:true});ctx.fillStyle=background;ctx.fillRect(0,0,canvas.width,canvas.height);ctx.drawImage(bitmap,0,0);bitmap.close();
            const image=new RawImage(new Uint8ClampedArray(ctx.getImageData(0,0,canvas.width,canvas.height).data),canvas.width,canvas.height,4);
            const result=await engines[kind](image,labels.map(row=>row[1]),{hypothesis_template:template});
            scores.push(result.map(row=>({label:nameFor.get(row.label),score:row.score})));
          }
          passes.push({view,template,ms:Math.round(performance.now()-started),scores});
        }
        return {method:'three-view-clip-per-image-v1',passes};
      };
      return {isolated:crossOriginIsolated};
    },{origin:server.origin,labels:animals});
    try{await Promise.race([initialize,new Promise((_,reject)=>{deadline=setTimeout(()=>reject(Object.assign(Error('VISION_INITIALIZATION_TIMEOUT'),{code:'VISION_INITIALIZATION_TIMEOUT'})),initializationTimeoutMs);})]);}
    finally{clearTimeout(deadline);}
    if(closed||signal?.aborted)throw Error('STOPPED');
    const evaluate=async(dataUrls,kind)=>{
      let timeout;
      try{return await Promise.race([page.evaluate(({dataUrls,kind})=>globalThis.__mo5Vision(dataUrls,kind),{dataUrls,kind}),
        new Promise((_,reject)=>{timeout=setTimeout(()=>{void dispose();reject(Object.assign(Error('VISION_INFERENCE_TIMEOUT'),{code:'VISION_INFERENCE_TIMEOUT'}));},inferenceTimeoutMs);})]);}
      finally{clearTimeout(timeout);}
    };
    return {backend:'browser-wasm',source,refinementSource,dispose,
      async classify(dataUrls,{target,signal:trialSignal}={}){
        const cancelled=()=>closed||signal?.aborted||trialSignal?.aborted;
        if(cancelled())throw Error('STOPPED');
        if(!Array.isArray(dataUrls)||dataUrls.length!==6)throw Object.assign(Error('INVALID_IMAGE_BATCH'),{code:'INVALID_IMAGE_BATCH'});
        if(dataUrls.some(v=>typeof v!=='string'||!/^data:image\/(?:png|jpeg|webp);base64,[A-Za-z0-9+/=\r\n]+$/.test(v)||v.length>3000000))throw Object.assign(Error('UNSUPPORTED_CHALLENGE_IMAGE'),{code:'UNSUPPORTED_CHALLENGE_IMAGE'});
        try{
          const primary=await evaluate(dataUrls,'base');if(cancelled())throw Error('STOPPED');
          if(!enableRefinement||!target)return primary;
          const plan=refinementPlan(target,primary);if(!plan.indices.length)return primary;
          log('Kiem tra bo sung '+plan.indices.length+' o anh chua ro...');
          const secondary=await evaluate(plan.indices.map(i=>dataUrls[i]),'refiner');if(cancelled())throw Error('STOPPED');
          const result=combineRefinement(target,primary,secondary,plan.indices);result.refinement.model={name:refinementSource.model,revision:refinementSource.revision};return result;
        }catch(error){if(String(error.message).includes('CHALLENGE_IMAGE_DECODE_FAILED'))error.code='CHALLENGE_IMAGE_DECODE_FAILED';throw error;}
      }};
  }catch(error){await dispose();throw error;}
}
