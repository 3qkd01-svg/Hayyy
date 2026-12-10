import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import net from 'node:net';
import {createHash} from 'node:crypto';
import {mkdtemp, writeFile, rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {chromium} from 'playwright-core';
import {parseProxyConfig, parseProxyFile, readProxyConfig, prepareBrowserProxy, proxyNavigationError} from '../src/dmsol-lockfix/browser-proxy.mjs';
import {launchBrowser, startupDiagnostic, startupHint} from '../src/dmsol-lockfix/browser-start.mjs';
import {installBrowserPolicy} from '../src/dmsol-lockfix/browser-policy.mjs';

test('proxy parsing accepts supported formats and separates credentials from report metadata', () => {
  const formats = ['proxy.example:8080:ProxyUser7:ProxyPass7', 'http://ProxyUser7:ProxyPass7@proxy.example:8080'];
  for (const value of formats) {
    const result = parseProxyConfig(value);
    assert.deepEqual(result.proxy, {server: 'http://proxy.example:8080', username: 'ProxyUser7', password: 'ProxyPass7'});
    assert.equal(JSON.stringify(result.summary).includes('ProxyUser7'), false);
    assert.equal(JSON.stringify(result.summary).includes('ProxyPass7'), false);
    assert.equal(JSON.stringify(result.summary).includes('proxy.example'), false);
  }
  assert.deepEqual(parseProxyConfig('proxy.example:3128').proxy, {server: 'http://proxy.example:3128'});
  assert.deepEqual(parseProxyConfig('https://proxy.example:443').proxy, {server: 'https://proxy.example:443'});
  assert.deepEqual(parseProxyConfig('socks5://proxy.example:1080').proxy, {server: 'socks5://proxy.example:1080'});
  assert.deepEqual(parseProxyConfig('http://u:p%40ss%3Aword@proxy.example:8080').proxy,
    {server: 'http://proxy.example:8080', username: 'u', password: 'p@ss:word'});
  assert.deepEqual(parseProxyConfig('[::1]:3128').proxy, {server: 'http://[::1]:3128'});
  assert.equal(parseProxyConfig('# disabled\n\n').proxy, undefined);
});

test('invalid proxy configuration is rejected with a safe error, including unsupported SOCKS5 authentication', () => {
  for (const value of ['http://u:SECRET@proxy.example:99999', 'ftp://u:SECRET@proxy.example:21',
    'http://u:SECRET@proxy.example:8080/path', 'http://proxy.example:0', 'http://proxy.example:8080?q=SECRET',
    'http://u:p%0ASECRET@proxy.example:8080', 'one.example:3128\ntwo.example:3128']) {
    assert.throws(() => parseProxyConfig(value), error => error.message === 'PROXY_CONFIG_INVALID' && !JSON.stringify(error).includes('SECRET'));
  }
  assert.throws(() => parseProxyConfig('socks5://u:SECRET@proxy.example:1080'), {message: 'PROXY_SOCKS_AUTH_UNSUPPORTED'});
  const diagnostic = startupDiagnostic(Error('PROXY_CONFIG_INVALID'), {stage: 'browser-launch', selection: 'chrome'});
  assert.equal(diagnostic.errorCode, 'PROXY_CONFIG_INVALID');
  assert.ok(startupHint(diagnostic.errorCode).includes('proxy.txt'));
  assert.equal(proxyNavigationError(Error('page.goto: net::ERR_PROXY_CONNECTION_FAILED at https://app.example')), true);
  assert.equal(proxyNavigationError(Error('net::ERR_CERT_AUTHORITY_INVALID')), false);
});

test('missing/empty proxy files use direct mode; Windows UTF16 and UTF8 BOM files are accepted', async t => {
  const base = await mkdtemp(join(tmpdir(), 'dmsol-proxy-file-'));
  t.after(() => rm(base, {recursive: true, force: true}));
  assert.equal((await readProxyConfig(base)).proxy, undefined);
  await writeFile(join(base, 'proxy.txt'), '');
  assert.equal((await readProxyConfig(base)).proxy, undefined);
  await writeFile(join(base, 'proxy.txt'), Buffer.concat([Buffer.from([255, 254]), Buffer.from('proxy.example:8080:User7:Pwd7\r\n', 'utf16le')]));
  assert.equal((await readProxyConfig(base)).proxy.password, 'Pwd7');
  await writeFile(join(base, 'proxy.txt'), '\uFEFFhttp://proxy.example:3128\r\n');
  assert.equal((await readProxyConfig(base)).proxy.server, 'http://proxy.example:3128');
  await writeFile(join(base, 'proxy.txt'), 'x'.repeat(8193));
  await assert.rejects(readProxyConfig(base), {message: 'PROXY_CONFIG_INVALID'});
});

test('launch options carry the proxy, omit it in direct mode and never log proxy credentials', async () => {
  const logs = [], configurations = [], secret = 'ProxySecret7';
  await launchBrowser({selection: 'chrome', allowFallback: false, proxy: {server: 'http://proxy.example:8080', username: 'User7', password: secret},
    launch: async options => { configurations.push(options); return {}; }, log: text => logs.push(text)});
  await launchBrowser({selection: 'chrome', allowFallback: false,
    launch: async options => { configurations.push(options); return {}; }, log: text => logs.push(text)});
  assert.equal(configurations[0].proxy.password, secret);
  assert.equal(Object.hasOwn(configurations[1], 'proxy'), false);
  assert.equal(logs.join('\n').includes(secret), false);
  let failure;
  try { await launchBrowser({selection: 'chrome', allowFallback: false, launch: async () => { throw Error(secret); }, log() {}}); }
  catch (error) { failure = error; }
  assert.equal(JSON.stringify(startupDiagnostic(failure, {stage: 'browser-launch'})).includes(secret), false);
});

test('two-line configuration retains the rotation URL privately and validates its fixed proxy endpoint', () => {
  const configured = parseProxyFile('https://rotate.fixture.test/change?key=ROTATION_SECRET\nproxy.example:3128:User7:Pwd7\n');
  assert.equal(configured.rotationUrl, 'https://rotate.fixture.test/change?key=ROTATION_SECRET');
  assert.equal(configured.proxy.username, 'User7');
  assert.equal(configured.summary.rotation.configured, true);
  assert.equal(JSON.stringify(configured.summary).includes('ROTATION_SECRET'), false);
  assert.throws(() => parseProxyFile('ftp://rotate.fixture.test/change\nproxy.example:3128'), {message: 'PROXY_CONFIG_INVALID'});
  assert.throws(() => parseProxyFile('https://rotate.fixture.test/change\nproxy.example:3128\nthird'), {message: 'PROXY_CONFIG_INVALID'});
});

test('each browser preparation calls the rotation API once, keeps the fixed endpoint and returns safe metadata', async t => {
  const base = await mkdtemp(join(tmpdir(), 'dmsol-proxy-rotation-'));
  t.after(() => rm(base, {recursive: true, force: true}));
  await writeFile(join(base, 'proxy.txt'), 'https://rotate.fixture.test/change?key=ROTATION_SECRET\nproxy.example:3128:ProxyUser7:ProxyPwd7\n');
  let calls = 0;
  const fetcher = async (url, options) => {
    calls++; assert.ok(url.includes('ROTATION_SECRET'));
    assert.equal(options.method, 'GET'); assert.equal(options.redirect, 'error');
    return new Response('{"success":true,"private":"RESPONSE_SECRET"}', {status: 200});
  };
  for (let count = 1; count <= 2; count++) {
    const configured = await prepareBrowserProxy(base, {fetcher, settleMs: 0});
    assert.equal(calls, count);
    assert.equal(configured.proxy.server, 'http://proxy.example:3128');
    assert.equal(configured.summary.rotation.state, 'api-accepted');
    assert.equal(Object.hasOwn(configured, 'rotationUrl'), false);
    for (const secret of ['ROTATION_SECRET', 'RESPONSE_SECRET', 'ProxyUser7', 'ProxyPwd7', 'proxy.example']) {
      assert.equal(JSON.stringify(configured.summary).includes(secret), false);
    }
  }
});

test('rotation rejects HTTP errors and explicit API refusals without returning a proxy or leaking data', async t => {
  const base = await mkdtemp(join(tmpdir(), 'dmsol-proxy-rotation-error-'));
  t.after(() => rm(base, {recursive: true, force: true}));
  await writeFile(join(base, 'proxy.txt'), 'https://rotate.fixture.test/change?key=ROTATION_SECRET\nproxy.example:3128:User7:PROXY_SECRET\n');
  for (const [status, body] of [[429, 'ROTATION_SECRET'], [503, 'PROXY_SECRET'], [200, '{"success":false,"error":"RESPONSE_SECRET"}']]) {
    await assert.rejects(prepareBrowserProxy(base, {settleMs: 0, fetcher: async () => new Response(body, {status})}), error => {
      assert.equal(error.message, 'PROXY_ROTATION_FAILED');
      assert.equal(error.proxySummary.rotation.state, 'failed');
      assert.equal(error.proxySummary.rotation.httpStatus, status);
      for (const secret of ['ROTATION_SECRET', 'PROXY_SECRET', 'RESPONSE_SECRET']) assert.equal(JSON.stringify(error).includes(secret), false);
      return true;
    });
  }
});

test('a stalled rotation API times out rather than opening the old proxy or direct connection', {timeout: 5000}, async t => {
  const base = await mkdtemp(join(tmpdir(), 'dmsol-proxy-timeout-'));
  t.after(() => rm(base, {recursive: true, force: true}));
  const server = http.createServer(() => {});
  server.on('connection', socket => { socket.on('error', () => {}); });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  t.after(async () => { server.closeAllConnections(); await new Promise(resolve => server.close(resolve)); });
  await writeFile(join(base, 'proxy.txt'), 'http://127.0.0.1:' + server.address().port + '/rotate\nproxy.example:3128\n');
  await assert.rejects(prepareBrowserProxy(base, {timeoutMs: 100, settleMs: 0}), {message: 'PROXY_ROTATION_FAILED'});
});

async function networkFixture(t, {auth = false, socks = false} = {}) {
  const sockets = new Set(), proxyEvents = [], originEvents = [];
  function track(server) { server.on('connection', socket => { sockets.add(socket); socket.on('error', () => {}); socket.on('close', () => sockets.delete(socket)); }); }
  const origin = http.createServer((req, res) => {
    originEvents.push({path: req.url, proxyAuthorization: req.headers['proxy-authorization']});
    if (req.url === '/server/chat/grabred') {
      let body = ''; req.on('data', data => body += data); req.on('end', () => {
        res.setHeader('content-type', 'application/json'); res.end(JSON.stringify({code: 1, id: JSON.parse(body).red_id}));
      }); return;
    }
    res.setHeader('content-type', 'text/html');
    res.end('<!doctype html><h1>Proxy fixture</h1><script>window.socketMessage=null;const s=new WebSocket("ws://"+location.host+"/socket");s.onmessage=e=>window.socketMessage=e.data;</script>');
  });
  origin.on('upgrade', (req, socket) => {
    const accept = createHash('sha1').update(req.headers['sec-websocket-key'] + '258EAFA5-E914-47DA-95CA-C5AB0DC85B11').digest('base64');
    socket.write('HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: ' + accept + '\r\n\r\n');
    const payload = Buffer.from('proxy-websocket-ok'); socket.write(Buffer.concat([Buffer.from([129, payload.length]), payload]));
  });
  const expectedAuth = 'Basic ' + Buffer.from('ProxyUser7:ProxyPass7').toString('base64');
  const permitted = headers => !auth || headers['proxy-authorization'] === expectedAuth;
  const proxy = http.createServer((req, res) => {
    proxyEvents.push({kind: 'request', target: req.url, authenticated: permitted(req.headers)});
    if (!permitted(req.headers)) { res.writeHead(407, {'Proxy-Authenticate': 'Basic realm="local-test"'}); res.end(); return; }
    const target = new URL(req.url), headers = {...req.headers}; delete headers['proxy-authorization'];
    const next = http.request({host: '127.0.0.1', port: target.port, path: target.pathname + target.search, method: req.method, headers}, response => {
      res.writeHead(response.statusCode, response.headers); response.pipe(res);
    });
    next.on('error', () => { res.writeHead(502); res.end(); }); req.pipe(next);
  });
  proxy.on('connect', (req, client, head) => {
    proxyEvents.push({kind: 'connect', target: req.url, authenticated: permitted(req.headers)});
    if (!permitted(req.headers)) { client.end('HTTP/1.1 407 Proxy Authentication Required\r\nProxy-Authenticate: Basic realm="local-test"\r\nContent-Length: 0\r\n\r\n'); return; }
    const port = Number(req.url.split(':').at(-1));
    if (!port || port !== origin.address().port) { client.end('HTTP/1.1 502 Bad Gateway\r\n\r\n'); return; }
    const upstream = net.connect(port, '127.0.0.1', () => {
      client.write('HTTP/1.1 200 Connection Established\r\n\r\n'); if (head.length) upstream.write(head);
      client.pipe(upstream); upstream.pipe(client);
    });
    sockets.add(upstream); upstream.on('close', () => sockets.delete(upstream));
    upstream.on('error', () => client.destroy()); client.on('error', () => upstream.destroy());
  });
  proxy.on('upgrade', (req, client, head) => {
    proxyEvents.push({kind: 'upgrade', target: req.url, authenticated: permitted(req.headers)});
    if (!permitted(req.headers)) { client.destroy(); return; }
    const target = new URL(req.url), headers = {...req.headers}; delete headers['proxy-authorization'];
    const upstream = net.connect(Number(target.port), '127.0.0.1', () => {
      upstream.write('GET ' + target.pathname + target.search + ' HTTP/1.1\r\n' + Object.entries(headers).map(([name, value]) => name + ': ' + value).join('\r\n') + '\r\n\r\n');
      if (head.length) upstream.write(head); client.pipe(upstream); upstream.pipe(client);
    });
    sockets.add(upstream); upstream.on('close', () => sockets.delete(upstream));
    upstream.on('error', () => client.destroy()); client.on('error', () => upstream.destroy());
  });
  const socksProxy = socks ? net.createServer(client => {
    let buffer = Buffer.alloc(0), phase = 0;
    const incoming = data => {
      buffer = Buffer.concat([buffer, data]);
      if (phase === 0) {
        if (buffer.length < 2 || buffer.length < 2 + buffer[1]) return;
        if (buffer[0] !== 5 || !buffer.subarray(2, 2 + buffer[1]).includes(0)) { client.end(Buffer.from([5, 255])); return; }
        buffer = buffer.subarray(2 + buffer[1]); phase = 1; client.write(Buffer.from([5, 0]));
      }
      if (phase !== 1 || buffer.length < 5) return;
      const position = buffer[3] === 3 ? 5 + buffer[4] : buffer[3] === 1 ? 8 : buffer[3] === 4 ? 20 : -1;
      if (position < 0) { client.destroy(); return; }
      if (buffer.length < position + 2) return;
      const port = buffer.readUInt16BE(position);
      proxyEvents.push({kind: 'socks-connect', target: port, authenticated: true});
      if (buffer[1] !== 1 || port !== origin.address().port) { client.end(Buffer.from([5, 2, 0, 1, 0, 0, 0, 0, 0, 0])); return; }
      const remainder = buffer.subarray(position + 2); phase = 2; client.off('data', incoming);
      const upstream = net.connect(port, '127.0.0.1', () => {
        client.write(Buffer.from([5, 0, 0, 1, 127, 0, 0, 1, port >> 8, port & 255]));
        if (remainder.length) upstream.write(remainder); client.pipe(upstream); upstream.pipe(client);
      });
      sockets.add(upstream); upstream.on('close', () => sockets.delete(upstream));
      upstream.on('error', () => client.destroy()); client.on('error', () => upstream.destroy());
    };
    client.on('data', incoming);
  }) : null;
  const activeProxy = socksProxy ?? proxy;
  track(origin); track(activeProxy);
  await new Promise(resolve => origin.listen(0, '127.0.0.1', resolve));
  await new Promise(resolve => activeProxy.listen(0, '127.0.0.1', resolve));
  t.after(async () => { for (const socket of sockets) socket.destroy(); await Promise.all([new Promise(resolve => origin.close(resolve)), new Promise(resolve => activeProxy.close(resolve))]); });
  return {origin: 'http://origin.proxy.test:' + origin.address().port,
    proxy: parseProxyConfig((socks ? 'socks5://' : 'http://') + (auth ? 'ProxyUser7:ProxyPass7@' : '') + '127.0.0.1:' + activeProxy.address().port).proxy,
    proxyEvents, originEvents};
}

for (const settings of [{auth: false}, {auth: true}, {socks: true}]) test('Chrome, WebSocket and forwarded claim API use the same ' + (settings.socks ? 'SOCKS5' : settings.auth ? 'authenticated HTTP' : 'open HTTP') + ' proxy', {timeout: 20000}, async t => {
  const f = await networkFixture(t, settings);
  const launched = await launchBrowser({selection: 'chrome', allowFallback: false, proxy: f.proxy, log() {},
    launch: options => chromium.launch({...options, channel: undefined, executablePath: '/usr/bin/chromium', headless: true, args: [...options.args, '--no-sandbox']})});
  const browser = launched.browser; t.after(() => browser.close());
  const context = await browser.newContext(), page = await context.newPage();
  const session = {origin: f.origin, claimTransport: 'forward-once', skippedMedia: 0, active: {allow: () => true}};
  const policy = await installBrowserPolicy(context, page, session, {proxy: f.proxy});
  await page.goto(f.origin + '/', {waitUntil: 'load'});
  assert.equal(await page.locator('h1').textContent(), 'Proxy fixture');
  await page.waitForFunction(() => window.socketMessage === 'proxy-websocket-ok', null, {timeout: 5000});
  const response = await page.evaluate(() => new Promise((resolve, reject) => {
    const request = new XMLHttpRequest(); request.open('POST', '/server/chat/grabred');
    request.setRequestHeader('content-type', 'application/json');
    request.onload = () => resolve(JSON.parse(request.responseText)); request.onerror = () => reject(Error('claim failed'));
    request.send(JSON.stringify({red_id: 9001}));
  }));
  assert.equal(response.code, 1); assert.equal(response.id, 9001);
  assert.equal(policy.stats.forwarded, 1);
  assert.equal(policy.stats.failed, 0);
  assert.equal(f.originEvents.filter(row => row.path === '/server/chat/grabred').length, 1);
  assert.ok(f.originEvents.every(row => row.proxyAuthorization === undefined));
  if (settings.socks) assert.ok(f.proxyEvents.filter(row => row.kind === 'socks-connect').length >= 3);
  else {
    assert.ok(f.proxyEvents.some(row => row.kind === 'request' && row.authenticated));
    assert.ok(f.proxyEvents.filter(row => row.kind === 'connect' && row.authenticated).length >= 1);
  }
});

test('wrong proxy credentials fail authentication without sending a claim or switching to a direct route', {timeout: 15000}, async t => {
  const f = await networkFixture(t, {auth: true}), bad = {...f.proxy, password: 'wrong-local-fixture-password'};
  const {browser} = await launchBrowser({selection: 'chrome', allowFallback: false, proxy: bad, log() {},
    launch: options => chromium.launch({...options, channel: undefined, executablePath: '/usr/bin/chromium', headless: true, args: [...options.args, '--no-sandbox']})});
  t.after(() => browser.close());
  const context = await browser.newContext(), page = await context.newPage();
  const session = {origin: f.origin, claimTransport: 'forward-once', active: {allow: () => true}};
  await installBrowserPolicy(context, page, session, {proxy: bad});
  await assert.rejects(page.goto(f.origin + '/'), error => proxyNavigationError(error) || session.proxyAuthFailed === true);
  assert.equal(f.originEvents.length, 0);
});
