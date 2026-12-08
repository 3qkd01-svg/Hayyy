import {fileURLToPath} from 'node:url';
import {join} from 'node:path';
import {ensureModelAssets} from './model-assets.mjs';
import {animals} from './selection.mjs';
import {refinementPlan,combineRefinement} from './refinement.mjs';

export async function createVision({directory=fileURLToPath(new URL('./models/',import.meta.url)),
  refinementDirectory=join(directory,'..','clip-large-c30779016690'),signal,log=console.log,enableRefinement=true}={}){
  const source=await ensureModelAssets(directory,{allowDownload:true,signal,progress:row=>log('Tai mo hinh: '+row.percent+'%')});
  const refinementSource=enableRefinement?await ensureModelAssets(refinementDirectory,{kind:'refiner',allowDownload:true,signal,
    progress:row=>log('Tai mo hinh bo sung: '+row.percent+'%')}):null;
  if(signal?.aborted)throw Error('STOPPED');
  const [{pipeline,env,RawImage},{default:sharp}]=await Promise.all([import('@huggingface/transformers'),import('sharp')]);
  env.allowRemoteModels=false;
  const model=await pipeline('zero-shot-image-classification',directory,{device:'cpu',dtype:'q8',local_files_only:true,
    session_options:{intraOpNumThreads:2,interOpNumThreads:1}});
  const nameFor=new Map(animals.map(([name,text])=>[text,name]));
  let refinerPromise;
  const getRefiner=()=>refinerPromise??=pipeline('zero-shot-image-classification',refinementDirectory,{device:'cpu',dtype:'q8',local_files_only:true,
    session_options:{intraOpNumThreads:2,interOpNumThreads:1}});
  async function evaluate(engine,inputs,cancelled){
    const passes=[];
    for(const [view,background,template]of [['white','#ffffff','This is a picture of {}.'],
      ['black','#000000','This is a picture of {}.'],['white-cropped-description','#ffffff','A cropped photo of {}.']]){
      if(cancelled())throw Error('STOPPED');
      const images=[];
      for(const bytes of inputs){
        const flattened=await sharp(bytes,{limitInputPixels:4194304}).flatten({background}).png().toBuffer();
        images.push(await RawImage.fromBlob(new Blob([flattened],{type:'image/png'})));
      }
      const started=performance.now(),results=[];
      for(const image of images){
        if(cancelled())throw Error('STOPPED');
        results.push(await engine(image,animals.map(item=>item[1]),{hypothesis_template:template}));
      }
      passes.push({view,template,ms:Math.round(performance.now()-started),
        scores:results.map(list=>list.map(item=>({label:nameFor.get(item.label),score:item.score})))});
    }
    return {method:'three-view-clip-per-image-v1',passes};
  }
  return {source,refinementSource,
    async classify(dataUrls,{target,signal:trialSignal}={}){
      if(!Array.isArray(dataUrls)||dataUrls.length!==6)throw Error('INVALID_IMAGE_BATCH');
      const cancelled=()=>signal?.aborted||trialSignal?.aborted;
      const inputs=[];
      for(const dataUrl of dataUrls){
        const match=String(dataUrl).match(/^data:image\/(?:png|jpeg|webp);base64,([A-Za-z0-9+/=\r\n]+)$/);
        if(!match||match[1].length>3000000)throw Error('UNSUPPORTED_CHALLENGE_IMAGE');
        inputs.push(Buffer.from(match[1],'base64'));
      }
      const primary=await evaluate(model,inputs,cancelled);
      if(!enableRefinement||!target)return primary;
      const plan=refinementPlan(target,primary);
      if(!plan.indices.length)return primary;
      if(cancelled())throw Error('STOPPED');
      log('Kiem tra bo sung '+plan.indices.length+' o anh chua ro...');
      const refiner=await getRefiner();
      if(cancelled())throw Error('STOPPED');
      const secondary=await evaluate(refiner,plan.indices.map(i=>inputs[i]),cancelled);
      const result=combineRefinement(target,primary,secondary,plan.indices);
      result.refinement.model={name:refinementSource.model,revision:refinementSource.revision};
      return result;
    },async dispose(){if(refinerPromise){try{await (await refinerPromise).dispose();}catch{}}await model.dispose();}};
}
