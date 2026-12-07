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
    if(new Set(list.map(v=>v.label)).size!==list.length||list.some(v=>!animals.some(([name])=>name===v.label)))return {ready:false,reason:'invalid-prediction',indices:[]};
    const alternatives=[...list].filter(v=>v.label!==target).sort((a,b)=>b.score-a.score);
    const value=list.find(v=>v.label===target),other=alternatives[0];
    if(!value||!other)return {ready:false,reason:'missing-prediction',indices:[]};
    if(value.score>=positiveScore&&value.score-other.score>=positiveMargin)indices.push(index);
    else if(!(value.score<=negativeScore&&other.score-value.score>=negativeMargin)&&
      !(value.score<=0.04&&alternatives.slice(0,2).reduce((sum,v)=>sum+v.score,0)-value.score>=0.65))return {ready:false,reason:'uncertain-image',indices:[]};
  }
  return indices.length?{ready:true,indices}:{ready:false,reason:'no-confident-match',indices:[]};
}

export const MATCH_POLICY=Object.freeze({strongMatchScore:0.8,strongMatchMargin:0.3,
  negativeScore:0.1,negativeMargin:0.45,pooledNegativeScore:0.04,pooledNegativeMargin:0.65,
  stableMatchScore:0.7,stableMatchMargin:0.3,supportingMatchScore:0.2,supportingMatchMargin:0.05,
  supportingNegativeScore:0.15});

function inspect(target,list){
  if(!Array.isArray(list)||list.length!==animals.length||new Set(list.map(v=>v.label)).size!==animals.length||
    list.some(v=>!animals.some(([name])=>name===v.label)||!Number.isFinite(v.score)||v.score<0||v.score>1)||
    Math.abs(list.reduce((sum,v)=>sum+v.score,0)-1)>0.0001)return null;
  const sorted=[...list].sort((a,b)=>b.score-a.score),value=sorted.find(v=>v.label===target);
  const other=sorted.filter(v=>v.label!==target),margin=value.score-other[0].score;
  const alternativeMass=other.slice(0,2).reduce((sum,v)=>sum+v.score,0);
  return {topLabel:sorted[0].label,topScore:sorted[0].score,topMargin:sorted[0].score-sorted[1].score,targetScore:value.score,margin,alternativeMass,
    strongMatch:value.score>=MATCH_POLICY.strongMatchScore&&margin>=MATCH_POLICY.strongMatchMargin,
    strongOther:(value.score<=MATCH_POLICY.negativeScore&&-margin>=MATCH_POLICY.negativeMargin)||
      (value.score<=MATCH_POLICY.pooledNegativeScore&&alternativeMass-value.score>=MATCH_POLICY.pooledNegativeMargin)};
}

// These views share one model. Agreement is a stability check, not independent
// statistical confirmation or a calibrated probability of correctness.
export function multiViewSelection(target,passes,{reviewVetoIndices=[]}={}){
  if(!animals.some(([name])=>name===target)||!Array.isArray(passes)||passes.length!==3||
    passes.some(p=>!Array.isArray(p.scores)||p.scores.length!==6))throw Error('INVALID_CLASSIFICATION');
  if(!Array.isArray(reviewVetoIndices)||reviewVetoIndices.some(i=>!Number.isSafeInteger(i)||i<0||i>5)||
    new Set(reviewVetoIndices).size!==reviewVetoIndices.length)throw Error('INVALID_CLASSIFICATION');
  const veto=new Set(reviewVetoIndices),details=[],indices=[];
  for(let index=0;index<6;index++){
    const views=passes.map(p=>inspect(target,p.scores[index]));let decision='uncertain';
    if(views.every(Boolean)){
      const matches=views.filter(v=>v.strongMatch).length,others=views.filter(v=>v.strongOther).length;
      if(!(matches&&others)){
        if((matches&&views.every(v=>v.topLabel===target&&v.targetScore>=MATCH_POLICY.supportingMatchScore&&v.margin>=MATCH_POLICY.supportingMatchMargin))||
          views.every(v=>v.topLabel===target&&v.targetScore>=MATCH_POLICY.stableMatchScore&&v.margin>=MATCH_POLICY.stableMatchMargin))decision='match';
        else if((others>=2&&views.every(v=>v.topLabel!==target&&v.targetScore<=MATCH_POLICY.supportingNegativeScore))||
          (views.every(v=>v.topLabel===views[0].topLabel&&v.topLabel!==target&&-v.margin>=MATCH_POLICY.supportingMatchMargin)&&
            views.some(v=>v.topScore>=MATCH_POLICY.strongMatchScore&&v.topMargin>=MATCH_POLICY.strongMatchMargin)))decision='other';
      }
    }
    if(veto.has(index))decision='uncertain';
    details.push({index,decision,views,...(veto.has(index)?{reason:'refinement-target-disagreement'}:{})});if(decision==='match')indices.push(index);
  }
  if(details.some(d=>d.decision==='uncertain'))return {ready:false,reason:'uncertain-image',indices:[],candidateIndices:indices,details};
  return indices.length?{ready:true,indices,details}:{ready:false,reason:'no-confident-match',indices:[],details};
}
