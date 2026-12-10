import {open, lstat} from 'node:fs/promises';
import {join} from 'node:path';
import {setTimeout as delay} from 'node:timers/promises';

const FILE = 'proxy.txt';
const MAX_BYTES = 8192;
const invalid = () => Error('PROXY_CONFIG_INVALID');

// Keep credentials in launch options only. The separate summary is safe for
// console/reports and deliberately contains neither credentials nor endpoint.
export function parseProxyConfig(text) {
  const lines = String(text).replace(/^\uFEFF/, '').split(/\r\n|\n|\r/)
    .map(line => line.trim()).filter(line => line && !line.startsWith('#'));
  if (!lines.length) return {proxy: undefined, summary: {enabled: false, source: FILE}};
  if (lines.length !== 1 || /[\u0000-\u0020\u007f]/.test(lines[0])) throw invalid();
  let value = lines[0];
  if (!value.includes('://')) {
    const fields = /^([^:\[\]]+):(\d+):([^:]+):(.+)$/.exec(value);
    if (fields) value = `http://${encodeURIComponent(fields[3])}:${encodeURIComponent(fields[4])}@${fields[1]}:${fields[2]}`;
    else value = 'http://' + value;
  }
  let url, username, password;
  try {
    url = new URL(value);
    username = decodeURIComponent(url.username);
    password = decodeURIComponent(url.password);
  } catch { throw invalid(); }
  if (!['http:', 'https:', 'socks5:'].includes(url.protocol) || !url.hostname ||
      !['', '/'].includes(url.pathname) || url.search || url.hash ||
      /[\u0000\r\n]/.test(username + password) || password && !username) throw invalid();
  const port = Number(url.port || ({'http:': 80, 'https:': 443, 'socks5:': 1080})[url.protocol]);
  if (!Number.isInteger(port) || port < 1 || port > 65535) throw invalid();
  if (url.protocol === 'socks5:' && (username || password)) throw Error('PROXY_SOCKS_AUTH_UNSUPPORTED');
  const proxy = {server: `${url.protocol}//${url.hostname}:${port}`};
  if (username) Object.assign(proxy, {username, password});
  return {proxy, summary: {enabled: true, source: FILE, protocol: url.protocol.slice(0, -1), authenticated: !!username}};
}

export function parseProxyFile(text) {
  const lines = String(text).replace(/^\uFEFF/, '').split(/\r\n|\n|\r/)
    .map(line => line.trim()).filter(line => line && !line.startsWith('#'));
  if (lines.length < 2) return parseProxyConfig(text);
  if (lines.length !== 2) throw invalid();
  let control;
  try { control = new URL(lines[0]); } catch { throw invalid(); }
  if (!['https:', 'http:'].includes(control.protocol) || control.username || control.password || control.hash ||
      /[\u0000-\u0020\u007f]/.test(lines[0])) throw invalid();
  const configured = parseProxyConfig(lines[1]);
  if (!configured.proxy) throw invalid();
  return {...configured, rotationUrl: control.href,
    summary: {...configured.summary, rotation: {configured: true, state: 'configured'}}};
}

export async function readProxyConfig(base) {
  let handle;
  try {
    const path = join(base, FILE), entry = await lstat(path);
    if (!entry.isFile() || entry.isSymbolicLink() || entry.size > MAX_BYTES) throw invalid();
    handle = await open(path, 'r');
    const buffer = Buffer.alloc(MAX_BYTES + 1), {bytesRead} = await handle.read(buffer, 0, buffer.length, 0);
    if (bytesRead > MAX_BYTES) throw invalid();
    const bytes = buffer.subarray(0, bytesRead);
    const text = bytes[0] === 0xff && bytes[1] === 0xfe ? bytes.subarray(2).toString('utf16le') : bytes.toString('utf8');
    return parseProxyFile(text);
  } catch (error) {
    if (error.code === 'ENOENT') return parseProxyConfig('');
    if (['PROXY_CONFIG_INVALID', 'PROXY_SOCKS_AUTH_UNSUPPORTED'].includes(error.message)) throw error;
    throw Error('PROXY_FILE_UNREADABLE');
  } finally { await handle?.close().catch(() => {}); }
}

// A rotation link controls the existing proxy endpoint. The link/key and API
// response body are never retained in a report or passed into the browser.
export async function prepareBrowserProxy(base, {signal, deadlineAt = Infinity, fetcher = fetch,
  timeoutMs = 15000, settleMs = 2000} = {}) {
  const configured = await readProxyConfig(base);
  if (!configured.rotationUrl) return configured;
  const summary = {...configured.summary, rotation: {...configured.summary.rotation, requestedAt: new Date().toISOString()}};
  const remaining = Math.min(timeoutMs, deadlineAt - Date.now());
  let status = null;
  try {
    if (remaining < 1 || signal?.aborted) throw Error('expired');
    const requestSignal = AbortSignal.any([AbortSignal.timeout(Math.max(1, Math.floor(remaining))), ...(signal ? [signal] : [])]);
    const response = await fetcher(configured.rotationUrl, {method: 'GET', redirect: 'error', signal: requestSignal});
    status = response.status;
    if (!response.ok) { await response.body?.cancel().catch(() => {}); throw Error('http-status'); }
    const reader = response.body?.getReader();
    let text = '', size = 0;
    if (reader) {
      const decoder = new TextDecoder();
      try {
        while (true) {
          const {value, done} = await reader.read();
          if (done) break;
          size += value.length;
          if (size > 65536) { await reader.cancel(); throw Error('response-size'); }
          text += decoder.decode(value, {stream: true});
        }
        text += decoder.decode();
      } finally { reader.releaseLock(); }
    }
    let data;
    try { data = JSON.parse(text); } catch { /* A plain OK response is also accepted. */ }
    if (data && typeof data === 'object' && (data.success === false || data.status === false ||
        ['error', 'failed', 'fail'].includes(String(data.status).toLowerCase()) ||
        data.error && data.error !== '0' || [400, 401, 403, 404, 408, 409, 422, 429, 500, 502, 503, 504].includes(Number(data.code)))) throw Error('api-rejected');
    if (Date.now() + settleMs >= deadlineAt) throw Error('expired');
    if (settleMs > 0) await delay(settleMs, undefined, {signal});
    summary.rotation = {...summary.rotation, state: 'api-accepted', httpStatus: status, acceptedAt: new Date().toISOString()};
    return {proxy: configured.proxy, summary};
  } catch {
    const safeSummary = {...summary, rotation: {...summary.rotation, state: 'failed', httpStatus: status}};
    throw Object.assign(Error('PROXY_ROTATION_FAILED'), {proxySummary: safeSummary});
  }
}

export function proxyNavigationError(error) {
  return /ERR_(?:PROXY_CONNECTION_FAILED|TUNNEL_CONNECTION_FAILED|SOCKS_CONNECTION_FAILED|PROXY_AUTH_REQUESTED|INVALID_AUTH_CREDENTIALS|NO_SUPPORTED_PROXIES)/.test(error?.message ?? '');
}
