import {createInterface} from 'node:readline/promises';
import {fileURLToPath} from 'node:url';
import {dirname, join, resolve} from 'node:path';
import {writeFile} from 'node:fs/promises';
import {chromium} from 'playwright-core';
import {resolveInput, textSetting, loadPair} from './saved-data.mjs';
import {ChromeOpener, launchChrome} from './browser.mjs';
import {OpeningSchedule, hanoiTime} from './schedule.mjs';
import {acquireInstance} from './instance.mjs';
import {createHomeSession} from './home-session.mjs';

const root = dirname(fileURLToPath(import.meta.url));
const rl = createInterface({input: process.stdin, output: process.stdout});
let release, opener, scheduler, timer;
let stopping = false;
async function stop() {
  if (stopping) return;
  stopping = true;
  scheduler?.stop();
  clearInterval(timer);
  await opener?.stop();
  rl.close();
  await release?.();
}
try {
  release = await acquireInstance(root);
  console.log('dm-home-ui5 0.1.0 - Cho mua li xi tai trang chu. Bam nut Mo mot lan.');
  const index = process.argv.indexOf('--mode');
  let mode = index >= 0 ? process.argv[index + 1] : 'menu';
  if (!['menu', 'now', 'schedule'].includes(mode)) throw Error('CHE_DO_KHONG_HOP_LE');
  if (mode === 'menu') {
    const choice = (await rl.question('1 = Mo ngay; 2 = Cho phut 55 [1]: ')).trim();
    if (!['', '1', '2'].includes(choice)) throw Error('CHE_DO_KHONG_HOP_LE');
    mode = choice === '2' ? 'schedule' : 'now';
  }
  if (!(await textSetting(join(root, 'nguon-ban-cu.txt'))) && !(await loadPair(root)).url) {
    console.log('Co the dan duong dan THU MUC ban cu chua link-login va cookie-tai-khoan.');
    const source = (await rl.question('Thu muc ban cu (Enter de dang nhap moi): ')).trim().replace(/^"(.*)"$/, '$1');
    if (source) await writeFile(join(root, 'nguon-ban-cu.txt'), resolve(root, source) + '\r\n', {mode: 0o600});
  }
  const input = await resolveInput(root);
  console.log('Trang da chon: ' + new URL(input.url).origin + '. Doi link trong link.txt neu can.');
  console.log('Ban cu chi duoc DOC. Phien moi luu trong thu muc dm-home-ui5.');
  opener = new ChromeOpener({root, launch: () => launchChrome(chromium, root),
    async readInput(directory) {
      const settings = await resolveInput(directory);
      const url = new URL(settings.url);
      url.hash = '#/';
      return {...settings, url: url.href};
    }, prepare: record => createHomeSession(record, {root, mode})});
  process.on('SIGINT', () => { void stop(); });
  process.on('SIGTERM', () => { void stop(); });
  rl.on('line', line => {
    if (stopping) return;
    const command = line.trim().toLowerCase();
    if (command === 'q') void stop();
    else if (command === 's') void opener.save().then(ok => console.log(ok ? 'Da luu phien hien tai.' : 'Chua co phien de luu.'));
  });
  console.log('Go S + Enter de luu phien; Q + Enter hoac Ctrl+C de dung gon.');
  if (mode === 'now') {
    const record = await opener.open();
    if (record) await record.closed;
    await stop();
  } else {
    const announce = target => console.log('Hien tai: ' + hanoiTime(Date.now()) + '; mo Chrome tiep: ' + hanoiTime(target.openAt) + ' (Ha Noi).');
    scheduler = new OpeningSchedule({onDue: async () => {
      console.log('Da den phut 55.');
      try { await opener.open(); }
      catch { console.log('Chua mo duoc Chrome. Kiem tra Chrome/link; lich van cho moc tiep theo.'); }
    }, onChange: announce});
    announce(scheduler.target);
    timer = setInterval(() => { void scheduler.tick().catch(() => console.log('Chua xu ly duoc moc gio hien tai.')); }, 250);
    await scheduler.tick();
  }
} catch (error) {
  const known = new Set(['DM_HOME_UI5_DANG_CHAY_HOAC_CONG_BAN', 'CHE_DO_KHONG_HOP_LE', 'CHROME_KHONG_KHOI_DONG_DUOC',
    'CHUA_CAI_GOOGLE_CHROME', 'KHONG_MO_DUOC_PHIEN_CHROME', 'LINK_HTTPS_KHONG_HOP_LE', 'SETTING_ONE_LINE_REQUIRED']);
  console.error('DUNG: ' + (known.has(error.message) ? error.message : 'KIEM_TRA_TEP_CAU_HINH_VA_QUYEN_DOC_GHI'));
  process.exitCode = 1;
  await stop();
}
