export const animals=[['mouse','a mouse, rat, or hamster'],['cow','a cow, ox, or buffalo'],['tiger','a tiger'],
  ['rabbit','a rabbit'],['cat','a cat'],['dragon','a mythical dragon'],['snake','a snake'],['horse','a horse'],
  ['goat','a goat or sheep'],['monkey','a monkey'],['chicken','a chicken or rooster'],['dog','a dog'],['pig','a pig']];
const translations=new Map(Object.entries({'chuột':'mouse','bò':'cow','trâu':'cow','hổ':'tiger','cọp':'tiger',
  'thỏ':'rabbit','mèo':'cat','rồng':'dragon','rắn':'snake','ngựa':'horse','dê':'goat','khỉ':'monkey','gà':'chicken','chó':'dog','heo':'pig','lợn':'pig'}));
export function targetFromText(text){
  const match=String(text).normalize('NFC').match(/Chọn tất cả\s+(?:con vật\s+)?(.+?)\s+trong ảnh/iu);
  const value=match&&translations.get(match[1].trim().toLocaleLowerCase('vi'));
  if(!value)throw Error('UNKNOWN_VERIFICATION_TARGET');return value;
}
export function selectionFor(target,results,{minimumScore=0.8,minimumMargin=0.3}={}){
  if(!animals.some(([name])=>name===target)||!Array.isArray(results)||results.length!==6)throw Error('INVALID_CLASSIFICATION');
  const indices=[];
  for(let index=0;index<results.length;index++){
    const predictions=results[index];
    if(!Array.isArray(predictions)||predictions.length<2)return {ready:false,reason:'missing-prediction',indices:[]};
    const sorted=[...predictions].sort((a,b)=>b.score-a.score),first=sorted[0],second=sorted[1];
    if(!animals.some(([name])=>name===first.label)||!Number.isFinite(first.score)||!Number.isFinite(second.score)||
      first.score<minimumScore||first.score>1||second.score<0||first.score-second.score<minimumMargin)return {ready:false,reason:'uncertain-image',indices:[]};
    if(first.label===target)indices.push(index);
  }
  return indices.length?{ready:true,indices}:{ready:false,reason:'no-confident-match',indices:[]};
}

// Decide whether each picture matches the requested animal. A distractor need
// not have a certain exact species, but must strongly favor a different class.
export function targetSelection(target,results,{positiveScore=0.8,positiveMargin=0.3,negativeScore=0.1,negativeMargin=0.45}={}){
  if(!animals.some(([name])=>name===target)||!Array.isArray(results)||results.length!==6)throw Error('INVALID_CLASSIFICATION');
  const indices=[];
  for(const [index,list]of results.entries()){
    if(!Array.isArray(list)||list.some(v=>!Number.isFinite(v.score)||v.score<0||v.score>1))return {ready:false,reason:'invalid-prediction',indices:[]};
    const value=list.find(v=>v.label===target),other=[...list].filter(v=>v.label!==target).sort((a,b)=>b.score-a.score)[0];
    if(!value||!other)return {ready:false,reason:'missing-prediction',indices:[]};
    if(value.score>=positiveScore&&value.score-other.score>=positiveMargin)indices.push(index);
    else if(!(value.score<=negativeScore&&other.score-value.score>=negativeMargin))return {ready:false,reason:'uncertain-image',indices:[]};
  }
  return indices.length?{ready:true,indices}:{ready:false,reason:'no-confident-match',indices:[]};
}
