export const HOURS=[11,13,15,17,19,21],DAY=86400000,SHIFT=25200000;
export function nextSlot(now=Date.now()){
  const day=Math.floor((now+SHIFT)/DAY)*DAY-SHIFT;
  return HOURS.map(h=>day+h*3600000).find(t=>t>now)??day+DAY+HOURS[0]*3600000;
}
export function checkSlot(at){
  if(!Number.isSafeInteger(at))throw Error('INVALID_SLOT');
  const day=Math.floor((at+SHIFT)/DAY)*DAY-SHIFT;
  if(!HOURS.includes((at-day)/3600000))throw Error('INVALID_SLOT');
}
export const display=at=>new Date(at).toLocaleString('vi-VN',{timeZone:'Asia/Bangkok',hour12:false});
