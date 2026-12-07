import {stat} from 'node:fs/promises';
import {join, win32} from 'node:path';
import {resolveInput, saveOwnState} from './saved-data.mjs';

export async function launchChrome(chromium, root, env = process.env) {
  const options = {headless: false, timeout: 30000, args: ['--window-size=400,900']};
  try { return await chromium.launch({...options, channel: 'chrome'}); }
  catch (error) {
    if (!/executable.*(?:doesn.t exist|not found)|distribution.*not found|ENOENT/i.test(error.message)) throw Error('CHROME_KHONG_KHOI_DONG_DUOC');
  }
  const candidates = [];
  for (const dir of [env.ProgramFiles, env['ProgramFiles(x86)'], env.LOCALAPPDATA])
    if (dir) candidates.push(win32.join(dir, 'Google', 'Chrome', 'Application', 'chrome.exe'));
  for (const parent of [root, join(root, '..')]) for (const dir of ['chrome', 'Chrome', 'chrome-win64', join('browsers', 'chrome-win64')])
    candidates.push(join(parent, dir, 'chrome.exe'));
  for (const file of new Set(candidates)) {
    try { if (!(await stat(file)).isFile()) continue; } catch { continue; }
    try { return await chromium.launch({...options, executablePath: file}); }
    catch { throw Error('CHROME_KHONG_KHOI_DONG_DUOC'); }
  }
  throw Error('CHUA_CAI_GOOGLE_CHROME');
}

export class ChromeOpener {
  constructor({root, launch, log = console.log, readInput = resolveInput, writeState = saveOwnState, prepare}) {
    Object.assign(this, {root, launch, log, readInput, writeState, prepare});
    this.active = null;
    this.opening = null;
    this.stopping = false;
  }
  async open() {
    if (this.stopping) return false;
    if (this.active) { this.log('Chrome cua dm-home-ui5 van mo; giu nguyen cua so hien tai.'); return false; }
    if (this.opening) return this.opening;
    this.opening = this._open().finally(() => { this.opening = null; });
    return this.opening;
  }
  async _open() {
    const input = await this.readInput(this.root);
    if (this.stopping) return false;
    if (input.invalidSource) this.log('Khong doc duoc link da luu o thu muc ban cu; kiem tra nguon-ban-cu.txt.');
    const browser = await this.launch();
    if (this.stopping) { await browser.close(); return false; }
    let context;
    try {
      const contextOptions = {viewport: {width: 400, height: 900}, acceptDownloads: false};
      let restored = false;
      if (input.storageState) {
        try { context = await browser.newContext({...contextOptions, storageState: input.storageState}); restored = true; }
        catch { this.log('Chrome khong nap duoc phien; mo cua so sach de ban dang nhap.'); }
      }
      context ??= await browser.newContext(contextOptions);
      if (this.stopping) { await browser.close(); return false; }
      const page = await context.newPage();
      if (this.stopping) { await browser.close(); return false; }
      let closedResolve;
      const record = {browser, context, page, input, timer: null, saving: null,
        closed: new Promise(resolve => { closedResolve = resolve; })};
      this.active = record;
      browser.once('disconnected', () => {
        clearInterval(record.timer);
        void record.monitor?.stop();
        if (this.active === record) this.active = null;
        closedResolve();
      });
      page.once('close', () => { void this.closeRecord(record); });
      record.monitor = await this.prepare?.(record);
      if (this.stopping || !browser.isConnected()) { await this.closeRecord(record); return false; }
      this.log(restored ? 'Da nap phien da luu; trang web se kiem tra dang nhap.' : 'Chua co phien phu hop; dang nhap truc tiep tren Chrome.');
      this.log('Dang mo trang tai ' + new URL(input.url).origin + ' ...');
      try { await page.goto(input.url, {waitUntil: 'domcontentloaded', timeout: 45000}); }
      catch { if (!page.isClosed()) this.log('Trang chua tai xong. Chrome van mo de ban kiem tra; khong tu F5.'); }
      if (!browser.isConnected()) return false;
      await this.save(record);
      if (!browser.isConnected() || this.active !== record) return false;
      record.monitor?.start();
      record.timer = setInterval(() => { void this.save(record); }, 15000);
      record.timer.unref();
      if (this.stopping) await this.closeRecord(record);
      return record;
    } catch {
      await browser.close().catch(() => {});
      throw Error('KHONG_MO_DUOC_PHIEN_CHROME');
    }
  }
  async save(record = this.active) {
    if (!record || !record.browser.isConnected()) return false;
    if (record.monitor?.canSave() === false) return false;
    if (record.saving) return record.saving;
    record.saving = (async () => {
      try {
        // Keep a good imported snapshot if loading failed, a foreign page is
        // shown, or the site is asking for verification rather than the app.
        const current = new URL(record.page.url());
        if (current.origin !== new URL(record.input.url).origin || /^\/__verify(?:\/|$)/.test(current.pathname) ||
            !(await record.page.evaluate(() => document.readyState !== 'loading'))) return false;
        await this.writeState(this.root, record.input, await record.context.storageState());
        return true;
      } catch { this.log('Chua luu duoc phien hien tai. Du lieu ban cu duoc giu nguyen.'); return false; }
    })().finally(() => { record.saving = null; });
    return record.saving;
  }
  async closeRecord(record = this.active) {
    if (!record) return;
    clearInterval(record.timer);
    await record.monitor?.stop();
    await this.save(record);
    await record.browser.close().catch(() => {});
  }
  async stop() {
    this.stopping = true;
    await this.closeRecord();
    await this.opening?.catch(() => {});
    await this.closeRecord();
  }
}
