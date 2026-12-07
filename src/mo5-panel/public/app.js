const $=id=>document.getElementById(id),token=location.pathname.split('/')[1],hours=[11,13,15,17,19,21];
let loaded=false,processing=false,active=false,polling=false,lastLogSignature='';
const time=value=>value?new Intl.DateTimeFormat('vi-VN',{timeZone:'Asia/Ho_Chi_Minh',hour:'2-digit',minute:'2-digit',second:'2-digit'}).format(value):'—';
function notify(text,error=false){$('notice').textContent=text;$('notice').className='notice'+(error?' error':'');$('notice').setAttribute('role',error?'alert':'status');}
async function api(path,body){const options=body===undefined?{}:{method:'POST',headers:{'Content-Type':'application/json','X-Panel-Token':token},body:JSON.stringify(body)};
 const response=await fetch('api/'+path,options);const data=await response.json();if(!response.ok)throw Error(data.error||'Không kết nối được bảng điều khiển.');return data;}
function refreshLinks(selected=Number($('selected').value)||0){const urls=$('links').value.split(/\r?\n/).map(s=>s.trim()).filter(Boolean);$('selected').replaceChildren();
 urls.forEach((url,index)=>{const option=document.createElement('option');option.value=index;let name=url;try{name=new URL(url).hostname;}catch{}option.textContent=(index+1)+'. '+name;option.selected=index===selected;$('selected').append(option);});}
function getSettings(){const value={username:$('username').value,remember:$('remember').checked,links:$('links').value,selected:Number($('selected').value),
 hours:[...document.querySelectorAll('#hours input:checked')].map(e=>Number(e.value)),openAt55:$('openAt55').checked,chatSecond:Number($('chatSecond').value),lightChat:$('lightChat').checked};
 if($('password').value)value.password=$('password').value;return value;}
async function save(){const result=await api('settings',getSettings());$('password').value='';$('password').placeholder=result.passwordPresent?'Đã có mật khẩu · nhập để đổi':'Nhập mật khẩu';return result;}
async function action(task){if(processing)return;processing=true;try{await task();}catch(error){notify(error.message,true);}finally{processing=false;await poll();}}
$('settings').addEventListener('submit',event=>{event.preventDefault();void action(async()=>{await save();notify('Đã lưu cấu hình trên máy này.');});});
$('start').onclick=()=>{void action(async()=>{await save();await api('start',{});notify('Đã bắt đầu lịch. Xem các mốc giờ ở bảng trạng thái.');});};
$('stop').onclick=()=>{void action(async()=>{await api('stop',{});notify('Đã dừng lịch và đóng tab trang đích.');});};
$('resume').onclick=()=>{void action(async()=>{await api('resume',{});notify('Đã kiểm tra trang và tiếp tục lịch.');});};
$('focus').onclick=()=>{void action(()=>api('focus',{}));};
$('refreshBalance').onclick=()=>{void action(async()=>{await api('balance',{});notify('Đã kiểm tra số dư đang hiển thị trên trang.');});};
$('showPassword').onclick=()=>{const show=$('password').type==='password';$('password').type=show?'text':'password';$('showPassword').textContent=show?'Ẩn':'Hiện';$('showPassword').setAttribute('aria-label',show?'Ẩn mật khẩu':'Hiện mật khẩu');};
$('links').addEventListener('change',()=>refreshLinks());
async function initialize(){try{const config=await api('settings');$('username').value=config.username;$('remember').checked=config.remember;
 $('remember').disabled=!config.canRemember;$('links').value=config.links.join('\n');refreshLinks(config.selected);
 $('password').placeholder=config.passwordPresent?'Đã có mật khẩu · nhập để đổi':'Nhập mật khẩu';
 $('openAt55').checked=config.openAt55;$('chatSecond').value=config.chatSecond;$('lightChat').checked=config.lightChat;
 $('hours').replaceChildren();hours.forEach(hour=>{const label=document.createElement('label'),checkbox=document.createElement('input');checkbox.type='checkbox';checkbox.value=hour;checkbox.checked=config.hours.includes(hour);label.append(checkbox,document.createTextNode(hour+'h'));$('hours').append(label);});loaded=true;await poll();
 }catch(error){notify(error.message,true);}}
async function poll(){if(!loaded||polling)return;polling=true;try{const state=await api('state');active=state.active;$('clock').textContent=time(state.now);
 const phases={stopped:'Đã dừng',waiting:'Chờ lịch',opening:'Đang mở trang',login:'Chờ đăng nhập','waiting-chat':'Chờ vào chat',chat:'Đang ở phòng chat',paused:'Tạm dừng'};
 $('phase').textContent=phases[state.phase]||state.phase;$('message').textContent=state.message;
 $('balance').textContent=state.balance??'Chưa đọc được';$('balanceAt').textContent=state.balanceAt?'Cập nhật lúc '+time(state.balanceAt):'Hiển thị khi trang đã đăng nhập';
 $('next').textContent=time(state.plan?.startAt);$('chatAt').textContent=state.plan?'Vào chat '+time(state.plan.chatAt):'Chưa bắt đầu lịch';$('openAt').textContent=time(state.plan?.openAt);
 $('origin').textContent=state.origin??'—';$('ws').textContent=state.ws.open?'Đã nối · '+state.ws.frames+' gói tin':'Chưa kết nối';
 $('loginBadge').textContent=state.paused?'Cần kiểm tra':state.loggedIn?'Đã đăng nhập':state.active?'Chờ đăng nhập':'Chưa mở tab';
 $('lightState').textContent=state.chatLight?.state==='active'?'Đang lọc hiển thị':state.chatLight?.state?.startsWith('unsupported')?'Giao diện chưa tương thích':state.active?'Đang chờ nhận diện':'Chưa chạy';
 $('fields').disabled=active;$('start').classList.toggle('hidden',active);$('stop').classList.toggle('hidden',!active);$('save').disabled=active;
 $('resume').disabled=!state.paused;$('focus').disabled=!state.active;$('refreshBalance').disabled=!state.loggedIn||state.paused;
 if(!$('pauseLogs').checked){const signature=JSON.stringify(state.events);if(signature!==lastLogSignature){lastLogSignature=signature;$('logs').replaceChildren();
  for(const event of state.events){const li=document.createElement('li'),stamp=document.createElement('time');stamp.textContent=time(event.at);li.append(stamp,document.createTextNode(event.message));$('logs').append(li);}
 }}
 }catch{notify('Mất kết nối bảng điều khiển. Kiểm tra cửa sổ chương trình.',true);}finally{polling=false;}}
void initialize();setInterval(()=>{void poll();},1000);
