import {monitorEventLoopDelay} from 'node:perf_hooks';

// No DOM/content capture, networking, cookie access or extra CDP frame stream.
export function installConnectionPerformance(){
  if(window.__mo5ConnectionPerformance)return;
  const tasks=[];let observer;
  try{observer=new PerformanceObserver(list=>{
    const offset=Date.now()-performance.now();
    for(const item of list.getEntries())tasks.push({at:offset+item.startTime,durationMs:item.duration});
    if(tasks.length>256)tasks.splice(0,tasks.length-256);
  });observer.observe({type:'longtask',buffered:true});}catch{}
  window.__mo5ConnectionPerformance={snapshot(from,to){
    const chosen=tasks.filter(t=>t.at+t.durationMs>=from&&t.at<=to);
    return {supported:!!observer,count:chosen.length,maxMs:Math.round(Math.max(0,...chosen.map(t=>t.durationMs))),
      totalMs:Math.round(chosen.reduce((sum,t)=>sum+t.durationMs,0)),maximumStored:256};
  }};
}
export function createLoopMeasurement(startAt){
  const histogram=monitorEventLoopDelay({resolution:20});let enabled=false;
  const timer=setTimeout(()=>{histogram.enable();enabled=true;},Math.max(0,startAt-Date.now()));
  return {finish(){clearTimeout(timer);histogram.disable();
    const ms=value=>Number.isFinite(value)&&value>=0&&value<1e15?Math.round(value/1e4)/100:null;
    return {supported:true,enabled,samples:histogram.count,maxMs:histogram.count?ms(histogram.max):null,
      p99Ms:histogram.count?ms(histogram.percentile(99)):null};
  }};
}
