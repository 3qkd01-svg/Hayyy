import {setTimeout as delay} from 'node:timers/promises';
import {watchVerification,retryDelayFromHeader} from './captcha/watcher.mjs';
import {within} from './legacy/startup-link120.mjs';
import {applicationUrls,onApplicationPath} from './app-routes.mjs';

export function verificationUrl(value,origin){
  try{const url=new URL(value);return url.origin===origin&&url.pathname.startsWith('/__verify/');}catch{return false;}
}
export function createCaptchaGate({page,origin,waitingUrl,classifierFactory,signal,reportDirectory,
  canAct=()=>true,log=console.log,pollMs=500,watcherPollMs=250,watcherFactory=watchVerification,
  retryDelayMs=5000,retryMaxDelayMs=5000,modelRetryMs=5000,modelIdleMs=15000}={}){
  if(new URL(waitingUrl).origin!==origin)throw Error('WEB_ORIGIN_CHANGED_USE_FINAL_LINK');
  const routes=applicationUrls(waitingUrl);
  let closed=false,paused=0,checking=null,watcher=null,episodeController=null,modelPromise=null,model=null,modelError=null;
  let preparing=false,nextModelAttemptAt=0,modelAttempts=0;
  let lastModelUseAt=0,predictions=0,modelReleases=0,releasing=null;
  let cached={app:false,challenge:false,document:null},episode=null,lastManualLog=false,predictionTail=Promise.resolve(),rateLimitUntil=0;
  const episodes=[];
  const safeCode=e=>typeof e?.code==='string'&&/^[A-Z0-9_]{1,60}$/.test(e.code)?e.code:'MODEL_RUNTIME_OR_DOWNLOAD_FAILED';
  async function prepare(){
    if(model)return true;
    if(closed||signal?.aborted)return false;
    if(!preparing&&Date.now()<nextModelAttemptAt)return false;
    if(!preparing){preparing=true;modelAttempts++;
      modelPromise=Promise.resolve().then(()=>releasing).then(()=>{
        if(closed||signal?.aborted)throw Error('STOPPED');return classifierFactory();
      }).then(async value=>{
        if(closed||signal?.aborted){await value.dispose?.();return null;}
        model=value;modelError=null;nextModelAttemptAt=0;lastModelUseAt=Date.now();log('BO NHAN DANG SAN SANG: '+(value.backend??'native-cpu'));return value;
      }).catch(error=>{
        modelError=safeCode(error);nextModelAttemptAt=Date.now()+modelRetryMs;
        log('Bo nhan dang dang tu khoi phuc ('+modelError+'); thu lai sau '+Math.ceil(modelRetryMs/1000)+' giay.');return null;
      }).finally(()=>{preparing=false;});
    }
    return !!await modelPromise;
  }
  function releaseIdleModel(){
    if(!model||preparing||predictions||watcher||episode||Date.now()-lastModelUseAt<modelIdleMs)return;
    const previous=model;model=null;modelPromise=null;modelReleases++;
    releasing=Promise.resolve().then(()=>previous.dispose?.()).catch(()=>{}).finally(()=>{releasing=null;});
    log('Da giai phong mo hinh khi khong co CAPTCHA; tu nap lai khi can.');
  }
  function safe(){
    if(closed||paused||page.isClosed()||verificationUrl(page.url(),origin))return false;
    try{if(new URL(page.url()).origin!==origin)return false;}catch{return false;}
    return cached.app&&!cached.challenge&&!watcher&&!episode;
  }
  function updateEpisode(){
    if(!episode||!watcher)return;
    const snapshot=watcher.snapshot();episode.observed=snapshot.observed;episode.attempts=snapshot.attempts;
    episode.automaticRequests=snapshot.automaticRequests;episode.pageRequests=snapshot.pageRequests;episode.phase=snapshot.phase;
    episode.retries=snapshot.retries??0;episode.challengeReloads=snapshot.challengeReloads??0;
    episode.f5Reloads=snapshot.f5Reloads??0;episode.loadTimeouts=snapshot.loadTimeouts??0;
    episode.nextRetryAt=snapshot.nextRetryAt??null;episode.retryReason=snapshot.retryReason??null;
    const item=snapshot.events.find(e=>e.kind==='classification');
    if(item){episode.target=item.target;episode.recognitionMs=item.ms;episode.refinedCells=item.refinement?.indices?.length??0;episode.reason=item.selection.reason??null;}
    episode.modelError=modelError;
    if(!model)episode.phase='recognizer-recovering';
    if(snapshot.phase==='manual-required'&&!lastManualLog){lastManualLog=true;log('Da thay lua chon thu cong; cho ban hoan tat xac minh.');}
  }
  async function finishEpisode(){
    const previous=watcher;episodeController?.abort();
    await previous?.stop().catch(()=>{});
    watcher=null;episodeController=null;
    if(episode){episode.finishedAt=Date.now();episode.phase='application-ready';episode=null;}
    if(model)lastModelUseAt=Date.now();
    lastManualLog=false;
  }
  async function refresh(){
    if(closed||paused||page.isClosed()||signal?.aborted)return;
    let url;try{url=new URL(page.url());}catch{return;}
    const state=await page.evaluate(expected=>{
      const button=document.querySelector('#submit-btn');
      const app=document.querySelector('#app')?.__vue__;
      const path=location.hash.slice(1).split('?')[0]||'/';
      const routeSettled=!app?.$route?.path||app.$route.path===path;
      return {app:document.readyState==='complete'&&routeSettled&&location.origin===expected&&!!app,
        documentId:performance.timeOrigin,
        challenge:!!button&&!!button.getClientRects().length&&document.querySelectorAll('.imgs-container .img-wrapper').length===6};
    },origin).catch(()=>({app:false,challenge:false}));
    if(closed||paused||signal?.aborted)return;
    cached={app:onApplicationPath(url.href,waitingUrl)&&!verificationUrl(url.href,origin)&&state.app,
      challenge:verificationUrl(url.href,origin)||state.challenge,document:url.origin+url.pathname+url.search};
    updateEpisode();
    if(cached.app&&!cached.challenge){
      if(episode){
        if(!canAct())return;
        const currentEpisode=episode;
        const routeTo=async target=>page.evaluate(({target,documentId})=>{
          if(performance.timeOrigin!==documentId)return false;
          if(document.readyState!=='complete')return false;
          const destination=new URL(target);
          if(location.origin!==destination.origin)return false;
          location.hash=destination.hash;return true;
        },{target,documentId:state.documentId}).catch(()=>false);
        if(!episode.chatRequestedAt){
          episode.phase='returning-chat';
          if(await routeTo(routes.chat))currentEpisode.chatRequestedAt=Date.now();
          return;
        }
        if(!episode.homeRequestedAt){
          episode.phase='returning-home';
          if(await routeTo(routes.home))currentEpisode.homeRequestedAt=Date.now();
          return;
        }
        await finishEpisode();
      }
      releaseIdleModel();
      return;
    }
    if(url.origin!==origin||!cached.challenge||!canAct())return;
    if(!episode){episode={startedAt:Date.now(),finishedAt:null,phase:'detected',
      observed:0,attempts:0,automaticRequests:0,pageRequests:0,target:null,reason:null,modelError:null};
      episodes.push(episode);if(episodes.length>64)episodes.shift();
    }
    if(!model){episode.phase='recognizer-recovering';episode.modelError=modelError;void prepare();return;}
    if(watcher)return;
    episodeController=new AbortController();
    log('Phat hien trang /__verify/: tu dong xu ly CAPTCHA.');
    const episodeSignal=episodeController.signal;
    const guarded={classify(images,options){
      const task=predictionTail.then(async()=>{
        if(episodeSignal.aborted||signal?.aborted||closed)throw Error('STOPPED');
        const provider=await prepare().then(()=>model);
        if(!provider)throw Error('MODEL_UNAVAILABLE');
        if(episodeSignal.aborted||signal?.aborted||closed)throw Error('STOPPED');
        predictions++;
        try{return await provider.classify(images,{...options,signal:episodeSignal});}
        catch(error){
          if(!episodeSignal.aborted&&!signal?.aborted&&!closed&&!['INVALID_IMAGE_BATCH','UNSUPPORTED_CHALLENGE_IMAGE','CHALLENGE_IMAGE_DECODE_FAILED'].includes(error.code??error.message)&&model===provider){
            model=null;modelPromise=null;modelError=safeCode(error);nextModelAttemptAt=Date.now()+modelRetryMs;
            void Promise.resolve(provider.dispose?.()).catch(()=>{});
            log('Bo nhan dang gap loi; dang tu khoi phuc, chua dung tin cu de thao tac.');
          }
          throw error;
        }
        finally{predictions--;lastModelUseAt=Date.now();}
      });
      predictionTail=task.catch(()=>{});return task;
    }};
    watcher=watcherFactory({page,origin,classifier:guarded,reportDirectory,resumeUrl:routes.chat,
      retryChallenges:true,retryDelayMs,retryMaxDelayMs,
      initialRetryAt:rateLimitUntil,
      canAct:()=>!!model&&!closed&&!paused&&!episodeSignal.aborted&&!signal?.aborted&&Date.now()>=rateLimitUntil&&canAct(),pollMs:watcherPollMs,log});
  }
  function tick(){
    if(closed||checking)return checking;
    checking=refresh().catch(()=>{}).finally(()=>{checking=null;});return checking;
  }
  const onFrame=frame=>{
    if(frame!==page.mainFrame())return;
    try{const url=new URL(page.url());if(verificationUrl(url.href,origin)||url.origin+url.pathname+url.search!==cached.document)cached.app=false;}catch{cached.app=false;}
    void tick();
  };
  const onResponse=response=>{
    try{if(response.status()===429&&verificationUrl(response.url(),origin)){
      rateLimitUntil=Math.max(rateLimitUntil,Date.now()+Math.max(retryDelayMs,retryDelayFromHeader(response.headers()['retry-after'])));
    }}catch{}
  };
  page.on('framenavigated',onFrame);
  page.on('response',onResponse);
  const timer=setInterval(tick,pollMs);timer.unref?.();
  return {prepare,safe,busy:()=>!!paused||!!watcher||verificationUrl(page.url(),origin)||cached.challenge,
    async pauseNavigation(){
      paused++;cached.app=false;episodeController?.abort();await within(checking?.catch(()=>{}),1000,null);updateEpisode();
      await within(watcher?.stop().catch(()=>{}),1500,null);watcher=null;episodeController=null;
      if(episode){episode.finishedAt=Date.now();episode.phase='navigation-replaced';episode=null;}lastManualLog=false;
      let resumed=false;return ()=>{if(resumed)return;resumed=true;paused=Math.max(0,paused-1);cached={app:false,challenge:false,document:null};void tick();};
    },
    snapshot(from=0){updateEpisode();return {version:1,ready:safe(),model:{state:model?'ready':preparing?'loading':modelError?'recovering':modelReleases?'idle-released':'not-loaded',
      loadPolicy:'on-demand',idleReleaseMs:modelIdleMs,releases:modelReleases,
      error:modelError,backend:model?.backend??(model?'native-cpu':null),attempts:modelAttempts,nextAttemptAt:nextModelAttemptAt||null,base:model?.source?.model??null,refiner:model?.refinementSource?.model??null},
      episodes:episodes.filter(e=>e.startedAt>=from||!e.finishedAt||e.finishedAt>=from).map(e=>({...e}))};},
    async ensure({deadlineAt=Date.now()+120000,cancelled=()=>false,waitForVerification=false}={}){
      while(!closed&&!signal?.aborted&&!cancelled()&&!page.isClosed()){
        await within(tick(),pollMs,null);if(safe())return true;
        const retrying=waitForVerification&&(cached.challenge||watcher||episode)&&(!watcher||watcher.snapshot().phase!=='manual-required');
        if(Date.now()>=deadlineAt&&!retrying)throw Error('CAPTCHA_OR_APP_NOT_READY');
        await delay(retrying?pollMs:Math.max(1,Math.min(pollMs,deadlineAt-Date.now())));
      }
      throw Error('STOPPED');
    },
    async stop(){
      if(closed)return;closed=true;clearInterval(timer);page.off('framenavigated',onFrame);page.off('response',onResponse);
      episodeController?.abort();await within(checking?.catch(()=>{}),1000,null);updateEpisode();
      const halted=watcher?.stop().catch(()=>{});watcher=null;
      if(episode&&!episode.finishedAt){episode.finishedAt=Date.now();episode.phase='stopped';}
      const cleanup=Promise.allSettled([halted,predictionTail,modelPromise,releasing]).then(()=>model?.dispose()).catch(()=>{});
      await within(cleanup,2500,null);
    }};
}
