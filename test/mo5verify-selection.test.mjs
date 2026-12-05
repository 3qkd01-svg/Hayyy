import test from 'node:test';
import assert from 'node:assert/strict';
import {targetFromText,targetSelection} from '../src/mo5verify-test/selection.mjs';
test('Vietnamese target names include all observed prompts',()=>{
  for(const [text,expected]of [['Heo','pig'],['Chó','dog'],['Bò','cow'],['Rắn','snake'],['Gà','chicken']])assert.equal(targetFromText('Chọn tất cả con vật '+text+' trong ảnh'),expected);
  assert.throws(()=>targetFromText('Chọn tất cả ô tô trong ảnh'),/UNKNOWN_VERIFICATION_TARGET/);
});
test('uncertain exact species can still be confidently excluded from the requested animal',()=>{
  const results=Array.from({length:6},()=>[{label:'cat',score:0.76},{label:'pig',score:0.01}]);
  results[2]=results[3]=results[5]=[{label:'pig',score:0.95},{label:'cat',score:0.02}];
  assert.deepEqual(targetSelection('pig',results),{ready:true,indices:[2,3,5]});
});
test('a target that may be present prevents a blind submission',()=>{
  const results=Array.from({length:6},()=>[{label:'cat',score:0.95},{label:'pig',score:0.01}]);
  results[2]=[{label:'pig',score:0.95},{label:'cat',score:0.02}];results[4]=[{label:'cat',score:0.67},{label:'pig',score:0.25}];
  assert.equal(targetSelection('pig',results).ready,false);
});
test('missing targets and incomplete outputs cannot default to an exclusion',()=>{
  const results=Array.from({length:6},()=>[{label:'cat',score:0.95},{label:'dog',score:0.01}]);
  assert.equal(targetSelection('pig',results).ready,false);
});
