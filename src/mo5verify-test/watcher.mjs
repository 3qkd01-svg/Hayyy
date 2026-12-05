import {createHash} from 'node:crypto';
import {targetFromText,targetSelection} from './selection.mjs';

export async function captureChallenge(page,origin){
  try{const url=new URL(page.url());if(url.origin!==origin||!url.pathname.startsWith('/__verify/'))return null;}catch{return null;}
  const value=await page.evaluate(()=>{
    const button=document.querySelector('#submit-btn'),header=document.querySelector('h3');
    const wrappers=[...document.querySelectorAll('.imgs-container .img-wrapper')];
    if(!button||!header||wrappers.length!==6||!button.getClientRects().length)return null;
    return {text:header.textContent,disabled:button.disabled,
      images:wrappers.map(w=>w.querySelector('img.img')?.getAttribute('src')),
      ids:wrappers.map(w=>w.querySelector('img.img')?.getAttribute('data-id')),
      selected:wrappers.flatMap((w,i)=>w.classList.contains('selected')?[i]:[])};
  }).catch(()=>null);
  if(!value||value.images.some(v=>typeof v!=='string'||!v.startsWith('data:image/')))return null;
  return {...value,fingerprint:createHash('sha256').update(JSON.stringify([value.text,value.images,value.ids])).digest('hex')};
}

export function watchVerification({page,origin,classifier,reportDirectory,log=console.log,pollMs=500,maxSubmissions=1,
  screenshot=async file=>page.locator('.imgs-container').screenshot({path:file})}={}){
  let stopped=false,busy=null,seen=null,manual=false,pending=null;
  const report={version:1,observed:0,attempts:0,requests:0,phase:'watching',cleared:false,clearedBy:null,events:[]};
  const event=(kind,data={})=>{report.events.push({at:Date.now(),kind,...data});if(report.events.length>80)report.events.shift();};
  const onResponse=response=>{try{
    const url=new URL(response.url());if(url.origin!==origin||url.pathname!=='/__verify/submit'||response.request().method()!=='POST')return;
    const location=response.headers().location;
    const redirectPath=location?new URL(location,response.url()).pathname:null;
    event('server-response',{status:response.status(),redirectPath});
    if(redirectPath?.startsWith('/__verify/')){manual=true;report.phase='manual-required';event('returned-to-verification');log('May chu yeu cau xac minh lai. Da dung tu dong.');}
    if(response.status()===429){manual=true;report.phase='manual-required';event('rate-limit');}
  }catch{}};
  const onRequest=request=>{try{const u=new URL(request.url());if(u.origin===origin&&u.pathname==='/__verify/submit'&&request.method()==='POST'){
    report.requests++;event('verification-request',{programAttempt:!!pending&&!manual});}}catch{}};
  page.on('response',onResponse);
  page.on('request',onRequest);
  async function tick(){
    if(stopped||page.isClosed())return;
    const challenge=await captureChallenge(page,origin);
    if(!challenge){
      if(report.observed){
        const onApp=await page.evaluate(expected=>location.origin===expected&&!location.pathname.startsWith('/__verify/')&&!!document.querySelector('#app')?.__vue__,origin).catch(()=>false);
        if(onApp&&!report.cleared){report.cleared=true;report.phase='application-reached';report.clearedBy=pending&&!manual?'program-submission':'user-or-site';event('application-reached');log('DA TOI TRANG UNG DUNG. Can dang nhap neu trang yeu cau.');}
      }
      return;
    }
    if(challenge.disabled||challenge.fingerprint===seen)return;
    seen=challenge.fingerprint;report.observed++;report.cleared=false;
    if(pending){manual=true;report.phase='manual-required';event('returned-to-verification');log('May chu van yeu cau xac minh. Dung tu dong; ban co the chon anh thu cong.');return;}
    if(manual||report.attempts>=maxSubmissions)return;
    if(challenge.selected.length){manual=true;report.phase='manual-required';event('user-selection-present');return;}
    let target;try{target=targetFromText(challenge.text);}catch{manual=true;report.phase='manual-required';event('unsupported-target');return;}
    report.phase='classifying';event('challenge-observed',{target,challenge:seen.slice(0,16)});log('Dang nhan dang anh: '+target+'...');
    const started=performance.now();const scores=await classifier.classify(challenge.images);
    if(stopped)return;
    const selection=targetSelection(target,scores);
    event('classification',{target,ms:Math.round(performance.now()-started),selection,predictions:scores.map(items=>items.slice(0,3))});
    if(!selection.ready){
      manual=true;report.phase='manual-required';log('Anh chua du chac chan. Dung tu dong; chon anh thu cong tren Chrome.');
      if(reportDirectory)await screenshot(reportDirectory+'/captcha-'+Date.now()+'.png').catch(()=>{});
      return;
    }
    const current=await captureChallenge(page,origin);
    if(!current||current.disabled||current.fingerprint!==challenge.fingerprint){event('challenge-changed');report.phase='watching';return;}
    if(current.selected.length){manual=true;report.phase='manual-required';event('user-selection-during-classification');return;}
    for(const index of selection.indices){if(stopped)return;await page.locator('.imgs-container .img-wrapper').nth(index).click();}
    const last=await captureChallenge(page,origin);
    if(stopped||!last||last.disabled||last.fingerprint!==challenge.fingerprint){event('challenge-changed-before-submit');return;}
    const selected=await page.locator('.imgs-container .img-wrapper').evaluateAll(els=>els.flatMap((el,i)=>el.classList.contains('selected')?[i]:[]));
    if(JSON.stringify(selected)!==JSON.stringify(selection.indices)){event('selection-changed');manual=true;report.phase='manual-required';return;}
    report.attempts++;report.phase='submit-clicked';pending=challenge.fingerprint;event('submit-click-requested',{indices:selection.indices});
    log('Chon o '+selection.indices.map(i=>i+1).join(', ')+'; bam Xac nhan MOT lan.');
    await page.locator('#submit-btn').click({timeout:5000});
  }
  const timer=setInterval(()=>{
    if(stopped||busy)return;
    busy=tick().catch(()=>{if(!stopped){manual=true;report.phase='manual-required';event('verification-flow-error');log('Khong hoan tat duoc buoc tu dong; thu cong tren Chrome va gui bao cao.');}}).finally(()=>{busy=null;});
  },pollMs);
  return {snapshot:()=>JSON.parse(JSON.stringify(report)),async stop(){stopped=true;clearInterval(timer);page.off('response',onResponse);page.off('request',onRequest);await busy?.catch(()=>{});}};
}
