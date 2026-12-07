import http from 'node:http';
import {readFile,mkdir,open,unlink} from 'node:fs/promises';
import {fileURLToPath} from 'node:url';
import {join} from 'node:path';
import {randomBytes} from 'node:crypto';
import {chromium} from 'playwright-core';
import {createSettings} from './config.mjs';
import {createRunner} from './session.mjs';
import {launchBrowser} from './browser-start.mjs';

const base=fileURLToPath(new URL('./',import.meta.url));
async function jsonBody(req){let body='';for await(const chunk of req){body+=chunk;if(Buffer.byteLength(body)>262144)throw Error('Yêu cầu quá lớn.');}
 try{return JSON.parse(body);}catch{throw Error('Không đọc được cấu hình gửi lên.');}}
export async function createPanel({base:directory=base,browser=null,settings=null,runner=null,now=Date.now}={}){
 settings??=await createSettings(directory);runner??=createRunner({browser,settings,base:directory,now});
 const token=randomBytes(32).toString('hex'),prefix='/'+token+'/',assets={'':'index.html','app.js':'app.js','style.css':'style.css'};
 let origin;
 const server=http.createServer(async(req,res)=>{
  const send=(status,value,type='application/json')=>{res.writeHead(status,{'Content-Type':type+'; charset=utf-8','Cache-Control':'no-store',
   'X-Content-Type-Options':'nosniff','Referrer-Policy':'no-referrer','Content-Security-Policy':"default-src 'none'; script-src 'self'; style-src 'self'; connect-src 'self'; img-src 'self' data:; base-uri 'none'; frame-ancestors 'none'; form-action 'self'"});res.end(type==='application/json'?JSON.stringify(value):value);};
  try{
   if(req.headers.host!==new URL(origin).host)return send(403,{error:'Không được phép.'});
   const url=new URL(req.url,origin);if(!url.pathname.startsWith(prefix))return send(404,{error:'Không tìm thấy.'});
   const path=url.pathname.slice(prefix.length);
   if(req.method==='GET'&&Object.hasOwn(assets,path))return send(200,await readFile(join(directory,'public',assets[path])),path.endsWith('.js')?'application/javascript':path.endsWith('.css')?'text/css':'text/html');
   if(req.method==='GET'&&path==='api/settings')return send(200,settings.public());
   if(req.method==='GET'&&path==='api/state')return send(200,runner.snapshot());
   if(req.method!=='POST'||req.headers.origin!==origin||req.headers['x-panel-token']!==token||!req.headers['content-type']?.startsWith('application/json'))return send(403,{error:'Yêu cầu không được phép.'});
   if(path==='api/settings'){
    if(runner.snapshot().active)return send(409,{error:'Dừng lịch trước khi đổi tài khoản, link hoặc cài đặt.'});
    return send(200,await settings.save(await jsonBody(req)));
   }
   await jsonBody(req);
   if(path==='api/start')runner.start();
   else if(path==='api/stop')await runner.stop();
   else if(path==='api/resume')await runner.resume();
   else if(path==='api/focus')await runner.focus();
   else if(path==='api/balance')await runner.refreshBalance();
   else return send(404,{error:'Không tìm thấy thao tác.'});
   return send(200,runner.snapshot());
  }catch(error){
   const message=String(error?.message??'');
   return send(400,{error:message.length<240&&!/[<>{}\n\\]|https?:|ERR_|ENOENT|EACCES|cookie|token/i.test(message)?message:'Không hoàn tất được thao tác. Kiểm tra cấu hình hoặc trạng thái trang.'});
  }
 });
 await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));origin='http://127.0.0.1:'+server.address().port;
 return {url:origin+prefix,origin,token,settings,runner,async close(){await runner.close();server.closeAllConnections();await new Promise(r=>server.close(r));}};
}
async function main(){
 let browser,panel,lock,stopping=false;const privateDir=join(base,'private');
 await mkdir(privateDir,{recursive:true,mode:0o700});const lockPath=join(privateDir,'panel.lock');
 try{
  try{lock=await open(lockPath,'wx',0o600);}catch{throw Error('Bảng điều khiển đang mở hoặc còn tệp khóa private/panel.lock. Đóng bản đang chạy trước.');}
  await lock.writeFile(JSON.stringify({pid:process.pid}));
  browser=(await launchBrowser({launch:opts=>chromium.launch(opts),selection:'chrome',allowFallback:false,base})).browser;
  panel=await createPanel({base,browser});
  const control=await browser.newContext({viewport:{width:1120,height:850},ignoreHTTPSErrors:false}),page=await control.newPage();
  const shutdown=async()=>{if(stopping)return;stopping=true;await panel?.close().catch(()=>{});await browser?.close().catch(()=>{});await lock?.close().catch(()=>{});await unlink(lockPath).catch(()=>{});};
  process.on('SIGINT',()=>{void shutdown();});process.on('SIGTERM',()=>{void shutdown();});
  page.on('close',()=>{void shutdown();});browser.on('disconnected',()=>{void shutdown();});
  await page.goto(panel.url);
  console.log('MO5 Panel 0.1.0 đã mở. Đóng cửa sổ điều khiển để dừng.');
 }catch{console.error('Không mở được bảng điều khiển. Kiểm tra Chrome, Node 22 trở lên và cửa sổ đang chạy.');
  await panel?.close().catch(()=>{});await browser?.close().catch(()=>{});if(lock){await lock.close().catch(()=>{});await unlink(lockPath).catch(()=>{});}process.exitCode=1;}
}
if(process.argv[1]===fileURLToPath(import.meta.url))await main();
