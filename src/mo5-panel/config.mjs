import {readFile,writeFile,mkdir,rename,unlink} from 'node:fs/promises';
import {join} from 'node:path';
import {randomUUID} from 'node:crypto';
import {execFile} from 'node:child_process';
import {fileURLToPath} from 'node:url';
export const HOURS=[11,13,15,17,19,21],OFFSET=7*3600000;
export const defaults={username:'',password:'',remember:false,links:['https://oy2kd3ez.wssjdy8.com//mobile/?platfrom=app&device=native#/lottery/48'],selected:0,hours:HOURS,openAt55:true,chatSecond:55,lightChat:true};
export function validate(input){
 const links=Array.isArray(input.links)?input.links:typeof input.links==='string'?input.links.split(/\r?\n/):[];
 const cleaned=links.map(s=>String(s).trim()).filter(Boolean);
 if(!cleaned.length||cleaned.length>32)throw Error('Nhập từ 1 đến 32 link HTTPS, mỗi dòng một link.');
 for(const value of cleaned){let url;try{url=new URL(value);}catch{throw Error('Có link chưa đúng định dạng.');}
  if(value.length>4096||url.protocol!=='https:'||url.username||url.password||url.pathname.replace(/\/{2,}/g,'/').startsWith('/__verify/'))throw Error('Dùng link HTTPS của ứng dụng; không dùng link xác minh hoặc link chứa mật khẩu.');}
 const username=String(input.username??'').trim(),password=String(input.password??'');
 if(username.length>256||password.length>1024||/[\r\n\0]/.test(username+password))throw Error('Tài khoản hoặc mật khẩu không hợp lệ.');
 const selected=Number(input.selected??0),hours=[...new Set(input.hours??HOURS)].sort((a,b)=>a-b),chatSecond=Number(input.chatSecond??55);
 if(!Number.isInteger(selected)||selected<0||selected>=cleaned.length)throw Error('Chọn một link trong danh sách.');
 if(!hours.length||hours.some(h=>!HOURS.includes(h)))throw Error('Chọn ít nhất một mốc giờ trong lịch.');
 if(!Number.isInteger(chatSecond)||chatSecond<0||chatSecond>59)throw Error('Giây vào chat phải từ 0 đến 59.');
 return {username,password,remember:input.remember===true,links:cleaned,selected,hours,chatSecond,openAt55:input.openAt55!==false,lightChat:input.lightChat!==false};
}
export function nextSlot(now,hours=HOURS){
 const d=new Date(now+OFFSET),day=Date.UTC(d.getUTCFullYear(),d.getUTCMonth(),d.getUTCDate())-OFFSET;
 for(let i=0;i<2;i++)for(const h of hours){const time=day+i*86400000+h*3600000;if(time>now)return time;}
 throw Error('Không xác định được lịch tiếp theo.');
}
export function slotTimes(startAt,config,now){return {startAt,openAt:config.openAt55?startAt-300000:now,chatAt:startAt-60000+config.chatSecond*1000,endAt:startAt+300000};}
export async function atomicJson(path,data){await mkdir(join(path,'..'),{recursive:true,mode:0o700});const temp=path+'.'+randomUUID()+'.tmp';
 try{await writeFile(temp,JSON.stringify(data),{flag:'wx',mode:0o600});await rename(temp,path);}finally{await unlink(temp).catch(()=>{});}}
const cryptoScript=fileURLToPath(new URL('./credential-store.ps1',import.meta.url));
export function windowsSecret(action,value){return new Promise((resolve,reject)=>{
 const child=execFile('powershell.exe',['-NoProfile','-NonInteractive','-ExecutionPolicy','Bypass','-File',cryptoScript],{timeout:15000,maxBuffer:32768,windowsHide:true},(error,stdout)=>{
  if(error)return reject(Error('Không lưu/đọc được mật khẩu bằng tài khoản Windows hiện tại.'));
  try{const result=JSON.parse(stdout.replace(/^\uFEFF/,''));if(!result.ok)throw Error();resolve(result.value);}catch{reject(Error('Không lưu/đọc được mật khẩu bằng tài khoản Windows hiện tại.'));}
 });child.stdin.on('error',()=>{});child.stdin.end(JSON.stringify({action,value}));
});}
export async function createSettings(base,{secret=windowsSecret,canRemember=process.platform==='win32'}={}){
 const path=join(base,'private','settings.json');let config=structuredClone(defaults),saved=false;
 try{const stored=JSON.parse(await readFile(path,'utf8'));config=validate({...stored,password:''});
  if(stored.protectedPassword&&canRemember){config.password=await secret('unprotect',stored.protectedPassword);saved=true;}
 }catch{}
 return {get:()=>structuredClone(config),public:()=>({...config,password:undefined,passwordPresent:!!config.password,passwordSaved:saved,canRemember}),
  async save(input){const candidate=validate({...input,password:input.clearPassword?'':input.password===undefined?config.password:input.password});
   if(candidate.remember&&!canRemember)throw Error('Ghi nhớ mật khẩu chỉ hỗ trợ trên Windows; có thể dùng mật khẩu cho lần chạy này.');
   const protectedPassword=candidate.remember&&candidate.password?await secret('protect',candidate.password):null;
   await atomicJson(path,{...candidate,password:undefined,protectedPassword});config=candidate;saved=!!protectedPassword;
   return this.public();
  }};
}
