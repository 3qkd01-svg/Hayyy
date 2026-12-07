import {multiViewSelection,MATCH_POLICY} from './selection.mjs';

export function refinementPlan(target,classification){
  const selection=multiViewSelection(target,classification.passes);
  if(selection.details.some(d=>d.views.some(view=>view===null)))throw Error('INVALID_CLASSIFICATION');
  const indices=selection.ready?[]:selection.reason==='no-confident-match'?[0,1,2,3,4,5]:
    selection.details.filter(d=>d.decision==='uncertain').map(d=>d.index);
  return {selection,indices};
}

export function combineRefinement(target,primary,secondary,indices){
  const initial=refinementPlan(target,primary);
  if(JSON.stringify(initial.indices)!==JSON.stringify(indices)||!indices.length||
    !Array.isArray(secondary.passes)||secondary.passes.length!==3||
    secondary.passes.some(p=>!Array.isArray(p.scores)||p.scores.length!==indices.length))throw Error('INVALID_REFINEMENT');
  const passes=primary.passes.map((pass,p)=>({...pass,scores:pass.scores.map((row,i)=>{
    const position=indices.indexOf(i);return position<0?row:secondary.passes[p].scores[position];
  })}));
  const candidate=multiViewSelection(target,passes);
  if(candidate.details.some(d=>d.views.some(view=>view===null)))throw Error('INVALID_REFINEMENT');
  // Do not silently discard a plausible target when two encoders disagree.
  const reviewVetoIndices=indices.filter(i=>candidate.details[i].decision==='other'&&
    initial.selection.details[i].views.some(v=>v.topLabel===target&&v.targetScore>=MATCH_POLICY.supportingMatchScore));
  return {method:'adaptive-clip-b32-l14-v1',passes,reviewVetoIndices,
    refinement:{indices,primarySelection:initial.selection,primaryPasses:primary.passes,secondaryPasses:secondary.passes}};
}
