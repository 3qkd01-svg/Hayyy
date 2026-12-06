import {createVision as createNativeVision} from './native-vision.mjs';
import {createBrowserVision} from './browser-vision.mjs';
let nativeUnavailable=false;
const imageError=error=>['INVALID_IMAGE_BATCH','UNSUPPORTED_CHALLENGE_IMAGE','CHALLENGE_IMAGE_DECODE_FAILED'].includes(error?.code??error?.message);
export async function createVision(options={}){
  const {nativeFactory=createNativeVision,browserFactory=createBrowserVision,signal,log=console.log}=options;
  const requested=options.backend??process.env.MO5_VISION_BACKEND??'auto';
  let active,disposed=false,backupPromise;
  const stopped=()=>disposed||signal?.aborted;
  const fallback=()=>backupPromise??=(async()=>{
    if(stopped())throw Error('STOPPED');
    const previous=active;active=null;await previous?.dispose().catch(()=>{});
    try{const value=await browserFactory(options);if(stopped()){await value.dispose();throw Error('STOPPED');}active=value;return value;}
    catch(error){if(stopped())throw Error('STOPPED');error.code='VISION_BACKEND_UNAVAILABLE';throw error;}
  })();
  if(requested==='browser-wasm'||nativeUnavailable&&nativeFactory===createNativeVision)await fallback();
  else{
    try{active=await nativeFactory(options);}
    catch(error){
      if(stopped())throw Error('STOPPED');
      if(nativeFactory===createNativeVision&&error.code==='ERR_DLOPEN_FAILED')nativeUnavailable=true;
      log('Bo native chua nap duoc; chuyen sang Chrome WebAssembly.');await fallback();
    }
  }
  return {get backend(){return active?.backend??'native-cpu';},get source(){return active?.source;},get refinementSource(){return active?.refinementSource;},
    async classify(images,settings){
      if(stopped()||settings?.signal?.aborted)throw Error('STOPPED');
      try{return await active.classify(images,settings);}
      catch(error){
        if(stopped()||settings?.signal?.aborted||imageError(error))throw error;
        if(active?.backend==='browser-wasm')throw error;
        log('Bo native gap loi khi nhan dang; tu chuyen sang WebAssembly.');
        const replacement=await fallback();if(stopped()||settings?.signal?.aborted)throw Error('STOPPED');return replacement.classify(images,settings);
      }
    },async dispose(){if(disposed)return;disposed=true;await active?.dispose().catch(()=>{});}};
}
