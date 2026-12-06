import test from 'node:test';
import assert from 'node:assert/strict';
import {createVision} from '../src/mo5trong1-ketnoi-captcha/captcha/vision.mjs';
const value=()=>({source:{model:'fixture'},backend:'browser-wasm',classify:async(images,settings)=>({images,settings}),dispose:async()=>{}});
test('a failed native DLL automatically switches to a ready browser recognizer',async()=>{
  let native=0,browser=0;
  const engine=await createVision({log:()=>{},nativeFactory:async()=>{native++;throw Object.assign(Error('PRIVATE_PATH'),{code:'ERR_DLOPEN_FAILED'});},browserFactory:async()=>{browser++;return value();}});
  try{assert.equal(engine.backend,'browser-wasm');assert.deepEqual(await engine.classify(['image'],{target:'snake'}),{images:['image'],settings:{target:'snake'}});assert.equal(native,1);assert.equal(browser,1);}finally{await engine.dispose();}
});
test('a native inference failure switches once and reprocesses the same challenge',async()=>{
  let disposed=0,browser=0;
  const engine=await createVision({log:()=>{},nativeFactory:async()=>({source:{model:'fixture'},classify:async()=>{throw Error('NATIVE_FAILED');},dispose:async()=>{disposed++;}}),browserFactory:async()=>{browser++;return value();}});
  try{await engine.classify(['first'],{target:'pig'});await engine.classify(['second'],{target:'pig'});assert.equal(browser,1);assert.equal(disposed,1);assert.equal(engine.backend,'browser-wasm');}finally{await engine.dispose();}
});
test('invalid challenge images request a new challenge without replacing the engine',async()=>{
  let browser=0;
  const engine=await createVision({log:()=>{},nativeFactory:async()=>({classify:async()=>{throw Object.assign(Error('bad image'),{code:'CHALLENGE_IMAGE_DECODE_FAILED'});},dispose:async()=>{}}),browserFactory:async()=>{browser++;return value();}});
  try{await assert.rejects(engine.classify(['bad'],{}),{code:'CHALLENGE_IMAGE_DECODE_FAILED'});assert.equal(browser,0);}finally{await engine.dispose();}
});
test('unavailable backends report a recoverable failure and cancellation never starts a fallback',async()=>{
  await assert.rejects(createVision({log:()=>{},nativeFactory:async()=>{throw Error('native');},browserFactory:async()=>{throw Error('browser');}}),{code:'VISION_BACKEND_UNAVAILABLE'});
  const controller=new AbortController();let browser=0;
  await assert.rejects(createVision({signal:controller.signal,log:()=>{},nativeFactory:async()=>{controller.abort();throw Error('native');},browserFactory:async()=>{browser++;return value();}}),/STOPPED/);
  assert.equal(browser,0);
});
