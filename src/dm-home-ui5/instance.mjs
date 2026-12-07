import {createServer} from 'node:net';
import {createHash} from 'node:crypto';
import {realpath} from 'node:fs/promises';

// An OS-owned loopback listener disappears on exit/crash: no stale lock file.
// No settings, URLs or session values are served over this socket.
export async function acquireInstance(root, portOverride) {
  let canonical = await realpath(root);
  if (process.platform === 'win32') canonical = canonical.toLowerCase();
  const port = portOverride ?? (20000 + createHash('sha256').update(canonical).digest().readUInt32BE(0) % 40000);
  const server = createServer(socket => { socket.end(); });
  await new Promise((resolve, reject) => {
    server.once('error', () => reject(Error('DM_HOME_UI5_DANG_CHAY_HOAC_CONG_BAN')));
    server.listen({host: '127.0.0.1', port, exclusive: true}, resolve);
  });
  server.unref();
  return () => new Promise(resolve => server.close(resolve));
}
