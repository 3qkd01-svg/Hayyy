import {fileURLToPath} from 'node:url';
import {ensureModelAssets} from './model-assets.mjs';
import {animals} from './selection.mjs';

export async function createVision({directory=fileURLToPath(new URL('./models/',import.meta.url)),signal,log=console.log}={}){
  const source=await ensureModelAssets(directory,{allowDownload:true,signal,progress:row=>log('Tai mo hinh: '+row.percent+'%')});
  if(signal?.aborted)throw Error('STOPPED');
  const [{pipeline,env,RawImage},{default:sharp}]=await Promise.all([import('@huggingface/transformers'),import('sharp')]);
  env.allowRemoteModels=false;
  const model=await pipeline('zero-shot-image-classification',directory,{device:'cpu',dtype:'q8',local_files_only:true,
    session_options:{intraOpNumThreads:2,interOpNumThreads:1}});
  const nameFor=new Map(animals.map(([name,text])=>[text,name]));
  return {source,
    async classify(dataUrls){
      if(!Array.isArray(dataUrls)||dataUrls.length!==6)throw Error('INVALID_IMAGE_BATCH');
      const images=[];
      for(const dataUrl of dataUrls){
        const match=String(dataUrl).match(/^data:image\/(?:png|jpeg|webp);base64,([A-Za-z0-9+/=\r\n]+)$/);
        if(!match||match[1].length>3000000)throw Error('UNSUPPORTED_CHALLENGE_IMAGE');
        const bytes=Buffer.from(match[1],'base64');
        const flattened=await sharp(bytes,{limitInputPixels:4194304}).flatten({background:'#ffffff'}).png().toBuffer();
        images.push(await RawImage.fromBlob(new Blob([flattened],{type:'image/png'})));
      }
      const results=await model(images,animals.map(item=>item[1]),{hypothesis_template:'This is a picture of {}.'});
      return results.map(list=>list.map(item=>({label:nameFor.get(item.label),score:item.score})));
    },async dispose(){await model.dispose();}};
}
