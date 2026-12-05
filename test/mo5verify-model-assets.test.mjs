import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,writeFile,readFile,readdir} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {createHash} from 'node:crypto';
import http from 'node:http';
import {verifiedFile,downloadVerified} from '../src/mo5verify-test/model-assets.mjs';
const bytes=Buffer.from('known model fixture bytes');
const expected={size:bytes.length,sha256:createHash('sha256').update(bytes).digest('hex')};
test('a missing, truncated or same-length modified artifact cannot be used',async()=>{
  const root=await mkdtemp(join(tmpdir(),'model-integrity-')),file=join(root,'model.onnx');
  assert.equal(await verifiedFile(file,expected),false);
  await writeFile(file,bytes.subarray(0,4));assert.equal(await verifiedFile(file,expected),false);
  await writeFile(file,Buffer.alloc(bytes.length,1));assert.equal(await verifiedFile(file,expected),false);
  await writeFile(file,bytes);assert.equal(await verifiedFile(file,expected),true);
});
test('only the exact expected download reaches its final model path',async()=>{
  const server=http.createServer((req,res)=>res.end(req.url==='/good'?bytes:Buffer.alloc(bytes.length,1)));
  await new Promise(r=>server.listen(0,'127.0.0.1',r));
  const root=await mkdtemp(join(tmpdir(),'model-download-')),url='http://127.0.0.1:'+server.address().port;
  try{
    const bad=join(root,'bad.onnx');await assert.rejects(downloadVerified(url+'/bad',bad,expected),/MODEL_INTEGRITY_FAILED/);
    assert.equal((await readdir(root)).length,0);
    const good=join(root,'good.onnx');await downloadVerified(url+'/good',good,expected);
    assert.deepEqual(await readFile(good),bytes);assert.equal(await verifiedFile(good,expected),true);
  }finally{server.closeAllConnections();await new Promise(r=>server.close(r));}
});
