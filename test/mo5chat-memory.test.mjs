import test from 'node:test';
import assert from 'node:assert/strict';
import {writeFile} from 'node:fs/promises';
import {lightFixture} from './chat-light-fixture.mjs';
import {createSession} from '../src/mo5trong1-ketnoi-captcha/session.mjs';
import {createResourceMeasurement} from '../src/mo5trong1-ketnoi-captcha/resource-diagnostics.mjs';

const factory=options=>(context,page,origin)=>createSession(context,page,origin,{chatLightOptions:options});
test('receipt floods never enter display history, while real envelope notifications and controls remain native',{timeout:14000},async()=>{
  const f=await lightFixture({sessionFactory:factory({})});try{
    await f.enter();const result=await f.page.evaluate(async()=>{
      const s=window.testStore,before={rows:s.state.chat.chatLog.length,scroll:s.state.chat.scrollDown,updates:window.testMetrics.updates};
      for(let i=0;i<1500;i++)await s.dispatch('chat/messageProcess',{type:'chat_red_record',data:{chat_id:1000+i,red_id:99,money:4}});
      for(const type of ['mission_reward','minigame_jackpot'])await s.dispatch('chat/messageProcess',{type,data:{chat_id:4500}});
      await Vue.nextTick();const after={rows:s.state.chat.chatLog.length,scroll:s.state.chat.scrollDown,updates:window.testMetrics.updates};
      await s.dispatch('chat/messageProcess',{type:'chat_red',data:{chat_id:5000,red_id:5000}});
      await s.dispatch('chat/messageProcess',{type:'pin_msg',data:{chat_id:5001}});
      await s.dispatch('chat/messageProcess',{type:'delete_message',data:{chat_id:41}});
      await Vue.nextTick();return {before,after,stats:window.__pa1ChatLight.snapshot(),
        envelope:s.state.chat.redNotifyList.some(v=>v.red_id===5000),flag:s.state.chat.wsIsRedPack,
        pinned:s.state.chat.pinnedMessage[0].data.chat_id,deleted:s.state.chat.chatLogDeleteList.includes(41),
        cardPresent:s.state.chat.chatLog.some(v=>v.type==='chat_red'&&v.data.red_id===5000)};
    });
    assert.deepEqual(result.after,result.before);assert.equal(result.stats.receiptsSuppressed,1500);
    assert.equal(result.stats.pendingReceipts,0);assert.equal(result.envelope,true);assert.equal(result.flag,true);
    assert.equal(result.cardPresent,true);assert.equal(result.pinned,5001);assert.equal(result.deleted,true);
    assert.equal(f.errors.length,0);assert.equal(f.claims.length,0);
  }finally{await f.close();}
});
test('display history stays bounded and keeps its native oldest cursor under long traffic',{timeout:14000},async()=>{
  const f=await lightFixture({sessionFactory:factory({})});try{
    await f.enter();const result=await f.page.evaluate(async()=>{
      const s=window.testStore,first=s.state.chat.chatLog[0].data.chat_id;
      for(let i=0;i<1000;i++)s.commit('chat/INSERT_CHAT_LOG',{type:'future-control',data:{chat_id:10000+i}});
      await Vue.nextTick();return {first,ids:s.state.chat.chatLog.map(v=>v.data.chat_id),stats:window.__pa1ChatLight.snapshot()};
    });
    assert.equal(result.ids.length,80);assert.equal(result.ids[0],result.first);assert.equal(result.ids.at(-1),10999);
    assert.ok(result.stats.rowsTrimmed>900);assert.equal(f.errors.length,0);
  }finally{await f.close();}
});
test('an unknown store is left native and the report identifies the unsupported optimizer',{timeout:14000},async()=>{
  const f=await lightFixture({unsupported:true,sessionFactory:factory({})});try{
    await f.enter();const result=await f.page.evaluate(async()=>{
      await window.testStore.dispatch('chat/messageProcess',{type:'chat_red_record',data:{chat_id:7000}});
      return {native:window.testStore._mutations['chat/INSERT_CHAT_LOG'][0]===window.testOriginalInsert,stats:window.__pa1ChatLight.snapshot()};
    });
    assert.equal(result.native,true);assert.equal(result.stats.state,'unsupported-store');assert.equal(f.errors.length,0);
  }finally{await f.close();}
});
test('local receipt-burst comparison reduces rendering and reports actual heap counters',{timeout:30000},async()=>{
  const rows=[];
  for(const mode of ['previous-batching','drop-receipts']){
    const f=await lightFixture({sessionFactory:factory(mode==='previous-batching'?{dropReceipts:false,maxRows:0}:{})});
    try{
      await f.enter();const result=await f.page.evaluate(async mode=>{
        const metrics=window.testMetrics,before={updates:metrics.updates,nodes:metrics.addedNodes,scrolls:metrics.scrolls};
        let envelopeMs=0;const start=performance.now();
        for(let i=0;i<2400;i++){
          const type=i===1000||i===2200?'chat_red':i%6===0?'string':'chat_red_record';
          const event={type,data:{chat_id:10000+i,...(type==='chat_red'?{red_id:10000+i}:{}),money:4}};
          const at=performance.now();window.testStore.commit('SOCKET_MESSAGE',event);await Vue.nextTick();
          if(type==='chat_red')envelopeMs=Math.max(envelopeMs,performance.now()-at);
        }
        await new Promise(r=>setTimeout(r,400));
        return {mode,burstMs:Math.round(performance.now()-start),maximumEnvelopeProcessingMs:Math.round(envelopeMs*100)/100,
          updates:metrics.updates-before.updates,addedNodes:metrics.addedNodes-before.nodes,scrolls:metrics.scrolls-before.scrolls,
          stats:window.__pa1ChatLight.snapshot(),notified:window.testStore.state.chat.redNotifyList.length};
      },mode);
      const gc=await f.context.newCDPSession(f.page);await gc.send('HeapProfiler.collectGarbage');await gc.detach();
      const resources=await createResourceMeasurement(f.session,{startAt:Date.now()+60000,endAt:Date.now()+61000}).finish();
      assert.ok(resources.samples[0].nodeRssMiB>0);assert.ok(resources.samples[0].browserHeapUsedMiB>0);
      assert.ok(resources.samples[0].domNodes>0);assert.ok(!JSON.stringify(resources).includes('PRIVATE_'));
      rows.push({...result,resources});assert.equal(f.errors.length,0);assert.equal(f.claims.length,0);
    }finally{await f.close();}
  }
  assert.equal(rows[0].notified,2);assert.equal(rows[1].notified,2);
  assert.ok(rows[1].stats.receiptsSuppressed>=1990);
  assert.ok(rows[1].addedNodes<rows[0].addedNodes/4,JSON.stringify(rows));
  assert.ok(rows[1].updates<rows[0].updates/2,JSON.stringify(rows));
  await writeFile(new URL('../experiments/results/mo5-memory-render-comparison.json',import.meta.url),JSON.stringify({
    mode:'local Vue 2.7.16 and Vuex 3.6.2 using archived public display module; not a live-peak test',
    retainedHeapMeasuredAfterExplicitGc:true,productionDoesNotForceGc:true,messages:2400,rows
  },null,2)+'\n');
});
