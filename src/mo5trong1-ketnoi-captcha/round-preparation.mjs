import {setTimeout as delay} from 'node:timers/promises';
import {waitForLogin} from './legacy/startup-link120.mjs';

export const CHAT_LEAD_MS=10000,RELOAD_LEAD_MS=300000,WAITING_HASH='#/lottery/48';
export function roundTimes(startAt){return {reloadAt:startAt-RELOAD_LEAD_MS,enterChatAt:startAt-CHAT_LEAD_MS};}

export async function prepareConnectionRound(session,{startAt,endAt,leadMs=CHAT_LEAD_MS,pollMs=250,
  mark=()=>{},cancelled=()=>false,reloadBeforeEntry=async()=>{},confirmChat}={}){
  const {page}=session,enterAt=startAt-leadMs;
  const check=()=>{if(cancelled()||page.isClosed())throw Error('STOPPED');if(Date.now()>=endAt)throw Error('WINDOW_ENDED');};
  // The scheduled refresh is independent of login/readiness. A stale login
  // flag must not silently suppress the minute-55 refresh.
  await reloadBeforeEntry();check();
  await session.captcha?.ensure({deadlineAt:endAt,cancelled});check();
  mark('waiting-login');
  await waitForLogin(page,{timeoutMs:Math.max(1,Math.min(120000,endAt-Date.now())),cancelled,pollMs});check();mark('login-detected');
  await session.navigation.home({latestAt:endAt});check();mark('waiting-room-entered');
  while(Date.now()<enterAt){check();await delay(Math.max(1,Math.min(pollMs,enterAt-Date.now())));}
  await session.captcha?.ensure({deadlineAt:endAt,cancelled});check();
  await waitForLogin(page,{timeoutMs:Math.max(1,Math.min(120000,endAt-Date.now())),cancelled,pollMs});check();
  mark('return-chat-requested');
  let settled=false,routed=false;
  void page.evaluate(({enterAt,endAt})=>{
    if(Date.now()<enterAt||Date.now()>=endAt)return false;
    location.hash='#/chatRoom';return location.hash==='#/chatRoom';
  },{enterAt,endAt}).then(value=>{routed=value;settled=true;},()=>{settled=true;});
  while(!settled){check();await delay(pollMs);}
  check();if(!routed)throw Error('CHAT_NOT_READY');
  check();mark('return-chat-entered');
  if(confirmChat)await confirmChat();check();
}
