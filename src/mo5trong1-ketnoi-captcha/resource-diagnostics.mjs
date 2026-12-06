import {freemem,totalmem} from 'node:os';
import {within} from './legacy/startup-link120.mjs';

const mib=value=>Number.isFinite(value)?Math.round(value/10485.76)/100:null;
// Local counters only. No DOM snapshots, message text, credentials or network
// requests. Avoid the publication instant and outstanding opening requests.
export function createResourceMeasurement(session,{startAt,endAt,intervalMs=5000,cancelled=()=>false}={}){
  const report={version:1,units:'MiB',browserMemoryScope:'JavaScript heap, not total Chrome RAM',
    intervalMs,maximumStored:24,samples:[],skippedBusy:0};
  let closed=false,timer,pending=null,cdpPromise=null;
  function connection(){
    return cdpPromise??=session.context.newCDPSession(session.page).then(async cdp=>{
      await cdp.send('Performance.enable');return cdp;
    });
  }
  async function sample(phase){
    if(pending){report.skippedBusy++;return;}
    pending=(async()=>{
      const memory=process.memoryUsage(),row={at:Date.now(),phase,nodeRssMiB:mib(memory.rss),nodeHeapUsedMiB:mib(memory.heapUsed),
        hostFreeMiB:mib(freemem()),hostTotalMiB:mib(totalmem()),browserHeapUsedMiB:null,browserHeapTotalMiB:null,domNodes:null,documents:null};
      const result=await within(connection().then(cdp=>cdp.send('Performance.getMetrics')).catch(()=>null),750,null);
      if(result){
        const metrics=Object.fromEntries(result.metrics.map(v=>[v.name,v.value]));
        row.browserHeapUsedMiB=mib(metrics.JSHeapUsedSize);row.browserHeapTotalMiB=mib(metrics.JSHeapTotalSize);
        for(const [name,key]of [['domNodes','Nodes'],['documents','Documents']])if(Number.isSafeInteger(metrics[key])&&metrics[key]>=0)row[name]=metrics[key];
      }
      report.samples.push(row);if(report.samples.length>report.maximumStored)report.samples.shift();
    })().finally(()=>{pending=null;});
    return pending;
  }
  function tick(){
    if(closed||cancelled()||session.page.isClosed()||Date.now()>endAt)return;
    const at=Date.now();
    if(at>=startAt-2000&&at<=startAt+2000||session.active?.navigationRestoreAllowed?.()===false)report.skippedBusy++;
    else void sample('near-round');
    timer=setTimeout(tick,intervalMs);timer.unref?.();
  }
  timer=setTimeout(tick,Math.max(1,startAt-20000-Date.now()));timer.unref?.();
  function stop(){
    closed=true;clearTimeout(timer);
    void cdpPromise?.then(cdp=>cdp.detach()).catch(()=>{});
  }
  return {stop,async finish(){
    closed=true;clearTimeout(timer);await within(pending,900,null);
    if(!session.page.isClosed()&&!cancelled())await sample('after-round');
    stop();
    const rss=report.samples.map(v=>v.nodeRssMiB).filter(Number.isFinite),free=report.samples.map(v=>v.hostFreeMiB).filter(Number.isFinite);
    report.maximumNodeRssMiB=rss.length?Math.max(...rss):null;report.minimumHostFreeMiB=free.length?Math.min(...free):null;
    return JSON.parse(JSON.stringify(report));
  }};
}
