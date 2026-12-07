// Local observations only. Never export request bodies, headers, IDs or cookies.
export const OPEN_TIMEOUT_MS = 60000;
export function classifyNotice(text) {
  const s=String(text??'').normalize('NFD').replace(/[\u0300-\u036f]/g,'').toLowerCase();
  if(/lap lai qua thuong xuyen|qua nhieu (thao tac|yeu cau)|too (many|frequent)|rate.?limit/.test(s))return 'rate-limit';
  if(/network error.*no\s*res/.test(s))return 'network-no-response';
  if(/nhan li xi that bai/.test(s))return 'claim-failed';
  if(/timeout|timed out/.test(s))return 'timeout-notice';
  return null;
}
export function parseRetryAfter(value, now=Date.now()) {
  if(typeof value!=='string'||value.length>128)return null;
  const text=value.trim();
  if(/^\d+(?:\.\d+)?$/.test(text)) {
    const until=now+Number(text)*1000;
    return Number.isFinite(until)&&until<=8640000000000000?Math.ceil(until):null;
  }
  const until=Date.parse(text);return Number.isFinite(until)?Math.max(now,until):null;
}
export function readBusinessResult(buffer) {
  if(!buffer||buffer.length>524288)return {bodyState:'too-large'};
  try {
    const body=JSON.parse(buffer.toString('utf8'));
    const code=body?.code;
    let message=[body?.msg,body?.message,body?.error_message,body?.errorMessage].find(v=>typeof v==='string')??null;
    const messagePresent=message!==null;
    if(message) {
      message=message.replace(/<[^>]*>/g,' ').replace(/[\r\n\t]+/g,' ').trim().slice(0,240);
      if(/cookie|token|password|signature|authorization|bearer|PRIVATE_|https?:\/\/|[\w.+-]+@[\w.-]+|[A-Za-z0-9+/_=-]{24,}/i.test(message))message=null;
      else message=message.replace(/\b\d{8,}\b/g,'[redacted]');
    }
    return {bodyState:'parsed',applicationCode:Number.isInteger(code)&&Math.abs(code)<10000?code:null,
      applicationMessage:message,messagePresent,noticeCategory:classifyNotice(message)};
  }catch{return {bodyState:'not-json'};}
}
