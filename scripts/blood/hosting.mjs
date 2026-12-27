// Behaviour the public deployment depends on: release health, revalidation,
// cookies behind HTTPS, connection limits and keeping quiet lobbies alive.
import { once } from 'node:events';
import { equal, match, ok } from 'node:assert/strict';
import { setTimeout as delay } from 'node:timers/promises';
import { WebSocket } from 'ws';
import { serve } from './server.mjs';

const service = await serve({port:0, proxied:true, revision:'abc', heartbeat:100, connections:2});
const host = '127.0.0.1:' + service.address.port;
const get = (path, headers = {}) => fetch('http://' + host + path, {headers});
const dial = (ip, options = {}) => new WebSocket('ws://' + host + '/battle',
  {origin:'https://' + host, headers:{'CF-Connecting-IP':ip}, ...options});
try {
  const health = await (await get('/api/health')).json();
  equal(health.ok, true);
  equal(health.revision, 'abc');
  equal(health.activeMatches, 0);
  match(health.engineHash, /^[0-9a-f]{64}$/);

  const page = await get('/');
  equal(page.status, 200);
  ok((await page.text()).includes('name="ovf-match"'));
  for (const path of ['/', '/ovf.wasm']) {
    const first = await get(path);
    await first.arrayBuffer();
    equal((await get(path, {'If-None-Match':'W/' + first.headers.get('etag')})).status, 304);
    equal((await get(path, {'If-None-Match':'"other"'})).status, 200);
  }
  equal((await get('/../package.json')).status, 404);
  match((await get('/standings')).headers.get('set-cookie'), /; Secure/);
  let limited = 0;
  for (let i=0; i<61; i++) limited += (await get('/standings', {'CF-Connecting-IP':'192.0.2.9'})).status === 429;
  equal(limited, 1);

  const a = dial('192.0.2.1'), silent = dial('192.0.2.1', {autoPong:false});
  await Promise.all([once(a,'open'), once(silent,'open')]);
  const extra = dial('192.0.2.1');
  const [refusal] = await once(extra, 'message');
  equal(JSON.parse(refusal).kind, 'closed');
  await once(extra, 'close');
  const other = dial('192.0.2.2');
  await once(other, 'open');
  if (silent.readyState !== WebSocket.CLOSED) await once(silent, 'close');
  await delay(300);
  equal(a.readyState, WebSocket.OPEN);
  equal(other.readyState, WebSocket.OPEN);
  const again = dial('192.0.2.1');
  await once(again, 'open');
  await delay(150);
  equal(again.readyState, WebSocket.OPEN);

  // A rejected peer that then sends a broken frame must not stop the server.
  const foreign = dial('192.0.2.3', {origin:'https://elsewhere.invalid'});
  await once(foreign, 'open');
  foreign._socket.write(Buffer.from([0xff,0xff,0xff,0xff]));
  await once(foreign, 'close');
  equal((await get('/api/health')).status, 200);
  console.log('Hosting checks passed for health, caching, cookies, limits and heartbeats.');
} finally {
  await service.close();
}
