import test from 'node:test';
import assert from 'node:assert/strict';
import {chromium} from 'playwright-core';
import {createBrowserVision,createVisionServer} from '../src/mo5trong1-ketnoi-captcha/captcha/browser-vision.mjs';
import {mkdtemp,writeFile} from 'node:fs/promises';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
test('the local model server restricts paths and keeps assets cross-origin isolated',async()=>{
  const directory=await mkdtemp(join(tmpdir(),'mo5-vision-server-'));await writeFile(join(directory,'config.json'),'{"fixture":true}');
  const server=await createVisionServer({directory});
  try{
    const response=await fetch(server.origin+'/models/base/config.json');assert.equal(response.status,200);assert.deepEqual(await response.json(),{fixture:true});
    assert.equal(response.headers.get('cross-origin-embedder-policy'),'require-corp');
    assert.equal((await fetch(server.origin+'/models/base/private.json')).status,404);
    assert.equal((await fetch(server.origin+'/models/base/../../package.json')).status,404);
    assert.equal((await fetch(server.origin+'/',{method:'POST'})).status,403);
  }finally{await server.close();}
});
test('real CLIP primary and refiner run through browser WebAssembly without Node ONNX DLLs',{
  timeout:180000,skip:process.env.MO5_REAL_VISION_TEST!=='1'
},async()=>{
  let browser;
  const engine=await createBrowserVision({
    directory:process.env.MO5_BASE_MODEL_PATH??'/workspace/captcha-vision-lab/model-cache/Xenova/clip-vit-base-patch32',
    refinementDirectory:process.env.MO5_REFINER_MODEL_PATH??'/workspace/captcha-vision-lab/alternate-models/clip-vit-large-patch14',
    log:()=>{},launch:async()=>browser=await chromium.launch({executablePath:'/usr/bin/chromium',headless:true,args:['--no-sandbox','--disable-gpu']})
  });
  try{
    assert.equal(engine.backend,'browser-wasm');
    const image=await browser.contexts()[0].pages()[0].evaluate(()=>{const c=document.createElement('canvas');c.width=224;c.height=224;c.getContext('2d').fillRect(0,0,224,224);return c.toDataURL('image/png');});
    const result=await engine.classify(Array(6).fill(image),{target:'pig'});
    assert.equal(result.passes.length,3);assert.ok(result.passes.every(p=>p.scores.length===6&&p.scores.every(row=>row.length===13&&row.every(v=>Number.isFinite(v.score)))));
    assert.ok(result.refinement.indices.length>0);assert.equal(result.refinement.model.name,'Xenova/clip-vit-large-patch14');
    assert.ok(browser.contexts()[0].pages().every(page=>new URL(page.url()).hostname==='127.0.0.1'));
  }finally{await engine.dispose();}
  assert.equal(browser.isConnected(),false);
});
