import {setTimeout as delay} from 'node:timers/promises';
import {checkSlot} from './core.mjs';
import {join} from 'node:path';
import {ensureModelAssets} from './captcha/model-assets.mjs';

export const BROWSER_LEAD_MS=420000;
export function browserOpenAt(startAt){checkSlot(startAt);return startAt-BROWSER_LEAD_MS;}

export async function prepareVisionAssets({directory,signal,log=console.log}){
  await ensureModelAssets(directory,{allowDownload:true,signal,progress:row=>log('Tai mo hinh: '+row.percent+'%')});
  await ensureModelAssets(join(directory,'..','clip-large-c30779016690'),{kind:'refiner',allowDownload:true,signal,
    progress:row=>log('Tai mo hinh bo sung: '+row.percent+'%')});
}

// No browser or page is created while waiting. Short, cancellable waits also
// re-evaluate the wall clock after Windows resumes or its clock is corrected.
export async function waitForBrowserOpen({startAt,cancelled=()=>false,pollMs=500,
  now=()=>Date.now(),sleep=ms=>delay(ms)}={}){
  const scheduledAt=browserOpenAt(startAt),beganAt=now();
  const report={mode:'scheduled-53',slotAt:startAt,scheduledAt,waitingStartedAt:beganAt,
    state:beganAt<=scheduledAt?'waiting':'opening-late',requestedAt:null};
  while(now()<scheduledAt){
    if(cancelled()){report.state='stopped';return report;}
    await sleep(Math.max(1,Math.min(pollMs,500,scheduledAt-now())));
  }
  if(cancelled()){report.state='stopped';return report;}
  if(now()>=startAt){report.state='missed-slot';return report;}
  report.state=beganAt<=scheduledAt?'opening-on-schedule':'opening-late';report.requestedAt=now();
  return report;
}
