import {isTracker,shouldSkipMedia} from './legacy/plan1-common.mjs';

// The site's XHR adapter still prepares/signs the request. Claim transmission
// uses APIRequestContext with maxRetries=0: Chromium can otherwise replay a
// POST internally after a reused connection resets, outside the XHR counter.
export async function installBrowserPolicy(context,page,session,{proxy}={}){
  let cdp,mainFrameId;
  const stats={mode:'native-cdp-forward-once',httpCacheEnabled:true,transport:'authenticated-request-no-retry',
    maxRetries:0,maxRedirects:0,forwarded:0,failed:0,blockedRedirects:0};
  if(session.claimTransport==='native-xhr')Object.assign(stats,{mode:'native-ui',transport:'browser-native-xhr',maxRetries:null,maxRedirects:null});
  const claim=req=>/\/chat\/grabred\/?$/i.test(new URL(req.url()).pathname);
  const skip=req=>req.method()==='GET'&&new URL(req.url()).pathname==='/favicon.ico'||isTracker(req)||shouldSkipMedia(req);
  async function transmit(request,headers,fulfill,fail){
    if(!session.active?.allow(request))return fail('BlockedByClient');
    let response;
    try{
      const url=new URL(request.url());
      if(url.origin!==session.origin||request.method()!=='POST'||request.frame()!==page.mainFrame())return fail('BlockedByClient');
      const body=request.postData();if(typeof body!=='string'||Buffer.byteLength(body)>1048576)return fail('BlockedByClient');
      stats.forwarded++;
      session.active?.forwarded?.({redId:String(JSON.parse(body).red_id),at:Date.now()});
      response=await context.request.fetch(url.href,{method:'POST',headers,data:Buffer.from(body),
        maxRetries:0,maxRedirects:0,failOnStatusCode:false,timeout:60000});
      if(response.status()>=300&&response.status()<400){stats.blockedRedirects++;return await fail('BlockedByClient');}
      const data=await response.body();
      // APIRequestContext returns decoded bytes. Remove hop-by-hop/compression
      // metadata before fulfilling the original XHR with those same bytes.
      const responseHeaders=response.headersArray().filter(h=>!/^(connection|keep-alive|transfer-encoding|content-encoding|content-length)$/i.test(h.name));
      await fulfill(response.status(),responseHeaders,data);
    }catch{stats.failed++;await fail('Failed').catch(()=>{});}
    finally{await response?.dispose().catch(()=>{});}
  }
  async function fallback(){
    try{await cdp?.send('Fetch.disable');}catch{}try{await cdp?.detach();}catch{}cdp=null;
    stats.mode=session.claimTransport==='native-xhr'?'native-ui-route':'playwright-forward-once';stats.httpCacheEnabled=false;
    await context.route('**/*',async route=>{
      const request=route.request();
      let main=false;try{main=request.resourceType()==='document'&&request.frame()===page.mainFrame();}catch{}
      if(main&&session.navigation&&!session.navigation.allowDocument(request.url(),true))return route.abort('blockedbyclient');
      if(claim(request)&&session.claimTransport==='native-xhr'){
        const owner=session.active;
        if(owner?.allow(request)!==true)return route.abort('blockedbyclient');
        stats.forwarded++;return route.continue();
      }
      if(claim(request))return transmit(request,await request.allHeaders(),
        (status,headers,body)=>route.fulfill({status,headers:Object.fromEntries(headers.map(h=>[h.name,h.value])),body}),
        ()=>route.abort('failed'));
      if(skip(request)){session.skippedMedia++;return route.abort('blockedbyclient');}return route.continue();
    });
    session.navigation?.setMode('playwright');
  }
  try{
    cdp=await context.newCDPSession(page);cdp.on('Page.frameNavigated',event=>{if(!event.frame.parentId)mainFrameId=event.frame.id;});
    await cdp.send('Page.enable');mainFrameId=(await cdp.send('Page.getFrameTree')).frameTree.frame.id;
    // Fetch interception owns authentication challenges on this CDP session.
    // Answer only the configured proxy, never an origin-server challenge.
    const proxyAuthAttempts=new Set();
    if(proxy?.username)cdp.on('Fetch.authRequired',event=>{
      const challenge=event.authChallenge;
      let matching=false;
      try{matching=challenge.source==='Proxy'&&new URL(challenge.origin).origin===new URL(proxy.server).origin;}catch{}
      const response=!matching?'Default':proxyAuthAttempts.has(event.requestId)?'CancelAuth':'ProvideCredentials';
      if(matching)proxyAuthAttempts.add(event.requestId);
      if(matching&&response==='CancelAuth')session.proxyAuthFailed=true;
      void cdp.send('Fetch.continueWithAuth',{requestId:event.requestId,authChallengeResponse:{response,
        ...(response==='ProvideCredentials'?{username:proxy.username,password:proxy.password??''}:{})}}).catch(()=>{});
    });
    cdp.on('Fetch.requestPaused',event=>{
      void(async()=>{
        let body=event.request.postData;
        const request={url:()=>event.request.url,method:()=>event.request.method,resourceType:()=>String(event.resourceType).toLowerCase(),
          postData:()=>body,frame:()=>event.frameId===mainFrameId?page.mainFrame():null};
        if(event.resourceType==='Document'&&event.frameId===mainFrameId&&session.navigation&&!session.navigation.allowDocument(event.request.url,true))
          return cdp.send('Fetch.failRequest',{requestId:event.requestId,errorReason:'BlockedByClient'});
        if(claim(request)&&typeof body!=='string'&&event.networkId){try{body=(await cdp.send('Network.getRequestPostData',{requestId:event.networkId})).postData;}catch{}}
        if(claim(request)&&session.claimTransport==='native-xhr'){
          const owner=session.active;
          if(owner?.allow(request)!==true)return cdp.send('Fetch.failRequest',{requestId:event.requestId,errorReason:'BlockedByClient'});
          stats.forwarded++;return cdp.send('Fetch.continueRequest',{requestId:event.requestId});
        }
        if(claim(request)){
          if(typeof body!=='string'&&event.networkId){try{body=(await cdp.send('Network.getRequestPostData',{requestId:event.networkId})).postData;}catch{}}
          return transmit(request,event.request.headers,
            (status,responseHeaders,data)=>cdp.send('Fetch.fulfillRequest',{requestId:event.requestId,responseCode:status,responseHeaders,body:data.toString('base64')}),
            errorReason=>cdp.send('Fetch.failRequest',{requestId:event.requestId,errorReason}));
        }
        if(skip(request)){session.skippedMedia++;return cdp.send('Fetch.failRequest',{requestId:event.requestId,errorReason:'BlockedByClient'});}
        return cdp.send('Fetch.continueRequest',{requestId:event.requestId});
      })().catch(()=>{void cdp?.send('Fetch.failRequest',{requestId:event.requestId,errorReason:'Failed'}).catch(()=>{});});
    });
    await cdp.send('Fetch.enable',{handleAuthRequests:!!proxy?.username,patterns:[{resourceType:'Document',requestStage:'Request'},{resourceType:'Image',requestStage:'Request'},{resourceType:'Media',requestStage:'Request'},
      {urlPattern:'*/chat/grabred*',requestStage:'Request'},{urlPattern:'*/favicon.ico*',requestStage:'Request'},
      ...['*://googletagmanager.com/*','*://*.googletagmanager.com/*','*://connect.facebook.net/*','*://hotjar.com/*','*://*.hotjar.com/*','*://plausible.qmcapp.com/*'].map(urlPattern=>({urlPattern,requestStage:'Request'}))]});
    await cdp.send('Network.setCacheDisabled',{cacheDisabled:false});
    session.navigation?.setMode('cdp');
  }catch{await fallback();}
  return {stats,async stopLoading(){if(cdp){await cdp.send('Page.stopLoading');return true;}return page.evaluate(()=>{window.stop();return true;});},
    async foreground(){const result={broughtToFront:false,lifecycleActive:false,windowRestored:false};
      if(cdp){try{await cdp.send('Page.setWebLifecycleState',{state:'active'});result.lifecycleActive=true;}catch{}
        try{const window=await cdp.send('Browser.getWindowForTarget');if(window.bounds.windowState==='minimized'){
          await cdp.send('Browser.setWindowBounds',{windowId:window.windowId,bounds:{windowState:'normal'}});result.windowRestored=true;}}catch{}}
      try{await page.bringToFront();result.broughtToFront=true;}catch{}return result;
    }};
}
