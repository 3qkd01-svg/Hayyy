import {lstat, readFile, mkdir, writeFile, rename} from 'node:fs/promises';
import {join, resolve} from 'node:path';
import {randomUUID} from 'node:crypto';

export const DEFAULT_URL = 'https://oy2kd3ez.wssjdy8.com//mobile/?platfrom=app&device=native#/lottery/48';
const MAX_BYTES = 8 * 1024 * 1024;

export function validUrl(value) {
  if (typeof value !== 'string' || value.length > 8192) throw Error('LINK_HTTPS_KHONG_HOP_LE');
  const url = new URL(value.trim().replaceAll('\\&', '&').replaceAll('&amp;', '&'));
  if (url.protocol !== 'https:' || url.username || url.password) throw Error('LINK_HTTPS_KHONG_HOP_LE');
  return url.href;
}

async function smallFile(path, limit = MAX_BYTES) {
  const info = await lstat(path);
  if (!info.isFile() || info.isSymbolicLink() || info.size > limit) throw Error('SAVED_FILE_INVALID');
  const buffer = await readFile(path);
  if (buffer.length > limit) throw Error('SAVED_FILE_INVALID');
  return buffer.toString('utf8').replace(/^\uFEFF/, '');
}
async function json(path) { return JSON.parse(await smallFile(path)); }
export async function textSetting(path) {
  try {
    const lines = (await smallFile(path, 32768)).split(/\r?\n/).map(line => line.trim()).filter(Boolean);
    if (lines.length > 1) throw Error('SETTING_ONE_LINE_REQUIRED');
    return lines[0] ?? '';
  } catch (error) { if (error.code === 'ENOENT') return ''; throw error; }
}

export function cleanState(state, targetOrigin) {
  if (!state || !Array.isArray(state.cookies) || !Array.isArray(state.origins) ||
      state.cookies.length > 3000 || state.origins.length > 100) throw Error('SESSION_INVALID');
  const target = new URL(targetOrigin);
  const cookies = [];
  for (const cookie of state.cookies) {
    if (!cookie || !['name', 'value', 'domain', 'path'].every(key => typeof cookie[key] === 'string') ||
        !cookie.name || !cookie.domain || !cookie.path.startsWith('/') || !Number.isFinite(cookie.expires) ||
        (cookie.expires !== -1 && cookie.expires < 0) ||
        typeof cookie.httpOnly !== 'boolean' || typeof cookie.secure !== 'boolean' ||
        !['Strict', 'Lax', 'None'].includes(cookie.sameSite)) throw Error('SESSION_INVALID');
    const domain = cookie.domain.toLowerCase();
    const matches = domain.startsWith('.')
      ? target.hostname === domain.slice(1) || target.hostname.endsWith(domain)
      : target.hostname === domain;
    if (!matches) continue;
    cookies.push(Object.fromEntries(['name', 'value', 'domain', 'path', 'expires', 'httpOnly', 'secure', 'sameSite']
      .map(key => [key, cookie[key]])));
  }
  const origins = [];
  for (const origin of state.origins) {
    if (!origin || typeof origin.origin !== 'string' || !Array.isArray(origin.localStorage) ||
        origin.localStorage.length > 10000 || !origin.localStorage.every(item =>
          item && typeof item.name === 'string' && typeof item.value === 'string')) throw Error('SESSION_INVALID');
    if (origin.origin === target.origin) origins.push({origin: target.origin,
      localStorage: origin.localStorage.map(({name, value}) => ({name, value}))});
  }
  return {cookies, origins};
}

export async function loadPair(root) {
  let url;
  try {
    const link = await json(join(root, 'link-login', 'link.json'));
    if (link.version !== 1) throw Error('LINK_INVALID');
    url = validUrl(link.url);
  } catch { return {url: null, storageState: null, status: 'missing-link'}; }
  try {
    const session = await json(join(root, 'cookie-tai-khoan', 'session.json'));
    if (session.version !== 1 || session.targetOrigin !== new URL(url).origin) throw Error('SESSION_INVALID');
    return {url, storageState: cleanState(session.storageState, session.targetOrigin), status: 'available'};
  } catch { return {url, storageState: null, status: 'url-only'}; }
}

// Only data files are read from the chosen source; no legacy modules or
// executables are imported. All future writes go to the new application's root.
export async function resolveInput(root) {
  const own = await loadPair(root);
  const sourceText = await textSetting(join(root, 'nguon-ban-cu.txt'));
  const sourceRoot = sourceText ? resolve(root, sourceText.replace(/^"(.*)"$/, '$1')) : null;
  const source = sourceRoot ? await loadPair(sourceRoot) : null;
  let previousSource = null;
  try { previousSource = (await json(join(root, 'private', 'source.json'))).sourceRoot ?? null; } catch {}
  const changedSource = Boolean(sourceRoot && sourceRoot !== previousSource);
  const override = await textSetting(join(root, 'link.txt'));
  const url = validUrl(override || (changedSource ? source?.url : own.url) || source?.url || DEFAULT_URL);
  const origin = new URL(url).origin;
  const candidates = changedSource ? [source] : [own, source];
  const match = candidates.find(item => item?.storageState && new URL(item.url).origin === origin);
  return {url, storageState: match?.storageState, sourceRoot,
    status: match ? (match === own ? 'own-session' : 'imported-session') : 'manual-login',
    invalidSource: Boolean(sourceRoot && !source?.url)};
}

export async function atomicJson(path, value) {
  const text = JSON.stringify(value, null, 2) + '\n';
  if (Buffer.byteLength(text) > MAX_BYTES) throw Error('SESSION_TOO_LARGE');
  const temporary = path + '.' + randomUUID() + '.tmp';
  await writeFile(temporary, text, {mode: 0o600, flag: 'wx'});
  await rename(temporary, path);
}

export async function saveOwnState(root, input, storageState, now = Date.now()) {
  const origin = new URL(input.url).origin;
  const state = cleanState(storageState, origin);
  const savedAt = new Date(now).toISOString();
  for (const name of ['private', 'cookie-tai-khoan', 'link-login']) await mkdir(join(root, name), {recursive: true, mode: 0o700});
  // Commit the session before the link marker, matching the saved-data format.
  await atomicJson(join(root, 'cookie-tai-khoan', 'session.json'),
    {version: 1, targetOrigin: origin, savedAt, storageState: state});
  await atomicJson(join(root, 'link-login', 'link.json'), {version: 1, url: input.url, savedAt});
  await atomicJson(join(root, 'private', 'source.json'), {version: 1, sourceRoot: input.sourceRoot});
}
