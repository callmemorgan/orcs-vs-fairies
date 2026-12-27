// HTTP and WebSocket transport. Blood owns each room, validates every
// order and advances the authoritative simulation in exact 50 ms steps.
import { createServer } from 'node:http';
import { mkdirSync, readFileSync, readdirSync, createReadStream } from 'node:fs';
import { createHash, randomInt, randomUUID } from 'node:crypto';
import { extname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { WebSocket, WebSocketServer } from 'ws';
import { Standings, monthNow } from './standings.mjs';
import { Runtime } from '../../blood/web/runtime.mjs';

const type = {
  '.wasm': 'application/wasm', '.mjs': 'text/javascript', '.html': 'text/html',
  '.json': 'application/json', '.webp': 'image/webp', '.avif': 'image/avif', '.bin': 'application/octet-stream',
};
const site = fileURLToPath(new URL('../../dist-blood/', import.meta.url));

const digest = data => createHash('sha256').update(data).digest('hex');

// `proxied` trusts CF-Connecting-IP and marks cookies Secure. Only set it when
// every connection arrives through the HTTPS tunnel.
export async function serve({host = '127.0.0.1', port = 4180, database = ':memory:', proxied = false,
  revision = 'local', heartbeat = 30000, connections = 16} = {}) {
  const engine = readFileSync(join(site, 'ovf.wasm'));
  const engineHash = digest(engine);
  const wasm = await WebAssembly.compile(engine);
  const standings = new Standings(database, {secure:proxied});
  const address = req => (proxied && req.headers['cf-connecting-ip']) || req.socket.remoteAddress;
  const files = new Set(readdirSync(site, {recursive:true}).filter(file => type[extname(file)]));
  const html = readFileSync(join(site, 'index.html'), 'utf8')
    .replace('<head>', '<head>\n  <meta name="ovf-match" content="/battle">');
  const tags = new Map([...files].map(file =>
    [file, '"' + digest(file === 'index.html' ? html : readFileSync(join(site, file))).slice(0,32) + '"']));
  const server = createServer((req, res) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    if (req.method !== 'GET' && req.method !== 'HEAD') return res.writeHead(405).end();
    const path = req.url.split('?')[0].slice(1) || 'index.html';
    if (path === 'api/health') {
      const activeMatches = [...rooms.values()].filter(room => room.playing).length;
      res.writeHead(200, {'Content-Type':'application/json', 'Cache-Control':'no-store'});
      res.end(JSON.stringify({ok:true, revision, engineHash, activeMatches, waitingRooms:rooms.size - activeMatches}));
      return;
    }
    if (path === 'standings' && req.method === 'GET') {
      try { standings.table(req,res,address(req)); }
      catch { res.writeHead(503).end(); }
      return;
    }
    if (!files.has(path)) return res.writeHead(404).end();
    const headers = {'Cache-Control':'no-cache', ETag:tags.get(path)};
    // Cloudflare weakens the tag when it compresses a response.
    const known = req.headers['if-none-match']?.split(',').map(tag => tag.trim().replace(/^W\//, ''));
    if (known?.includes(headers.ETag)) return res.writeHead(304, headers).end();
    res.writeHead(200, {...headers, 'Content-Type': type[extname(path)]});
    if (req.method === 'HEAD') return res.end();
    if (path === 'index.html') return res.end(html);
    const file = createReadStream(join(site, path));
    file.on('error', () => res.destroy());
    file.pipe(res);
  });
  const sockets = new WebSocketServer({server, path:'/battle', maxPayload:16384, perMessageDeflate:false});
  const rooms = new Map();
  const visitors = new Map();

  function send(peer, data) {
    if (peer.readyState !== WebSocket.OPEN) return;
    if (peer.bufferedAmount > 1048576) { peer.terminate(); return; }
    peer.send(data);
  }
  function shutdown(room) {
    if (!rooms.delete(room.code)) return;
    room.game.close();
    for (const client of room.peers) client.close();
    for (const viewer of room.observers) viewer.close();
  }
  function flush(room) {
    for (const {to, event} of room.game.drain()) {
      if (event.kind === 'start' && !room.playing) {
        room.playing = true;
        if (room.ranked) room.month = monthNow();
      }
      const payload = JSON.stringify(event);
      if (to == null) {
        for (const client of room.peers) send(client, payload);
        for (const viewer of room.observers) send(viewer, payload);
      } else send(room.peers[to], payload);
    }
  }
  function reject(peer, text) {
    send(peer, JSON.stringify({kind:'closed', text}));
    peer.close();
  }
  function create(ranked) {
    if (rooms.size >= 64) return;
    let code;
    do { code = randomInt(100000,1000000); } while (rooms.has(code));
    const game = new Runtime(new WebAssembly.Instance(wasm), code, true);
    const room = {game, code, ranked, match:randomUUID(), players:[], peers:[], observers:new Set(), playing:false, created:Date.now()};
    rooms.set(code, room);
    return room;
  }

  sockets.on('connection', (peer, request) => {
    peer.on('error', () => peer.terminate());
    const origin = request.headers.origin;
    if (origin && origin !== 'http://' + request.headers.host && origin !== 'https://' + request.headers.host) {
      return reject(peer, 'Connect from the same game server.');
    }
    const visitor = address(request);
    const open = visitors.get(visitor) ?? 0;
    if (open >= connections) return reject(peer, 'Too many connections from this network.');
    visitors.set(visitor, open + 1);
    peer.once('close', () => {
      const left = visitors.get(visitor) - 1;
      if (left) visitors.set(visitor, left);
      else visitors.delete(visitor);
    });
    peer.alive = true;
    peer.on('pong', () => { peer.alive = true; });
    const timer = setTimeout(() => peer.close(), 15000);
    let room, index, opened = Date.now(), count = 0;
    peer.on('message', (data, binary) => {
      if (peer.readyState !== WebSocket.OPEN) return;
      if (Date.now() - opened >= 1000) { opened = Date.now(); count = 0; }
      if (binary || ++count > 80) return reject(peer, 'Invalid message or too many orders.');
      try {
        if (!room) {
          const packet = JSON.parse(data.toString('utf8'));
          if (packet?.kind === 'watch') {
            const target = rooms.get(packet.code);
            if (!target?.playing || target.ranked || target.observers.size >= 16) return reject(peer, 'Choose a match in progress.');
            const history = target.game.recording();
            if (!history) return reject(peer, 'Recording unavailable.');
            room = target;
            room.observers.add(peer);
            clearTimeout(timer);
            send(peer, JSON.stringify({kind:'watch', code:packet.code, text:history}));
            return;
          }
          const ranked = packet?.ranked === true;
          const player = ranked && standings.identify(request);
          if (ranked && !player) return reject(peer,'Open Standings to create a player number in this browser.');
          const target = packet?.kind === 'create' ? create(ranked) : packet?.kind === 'join' ? rooms.get(packet.code) : null;
          if (!target || target.playing) return reject(peer, 'Room unavailable. Check the number and try again.');
          if (target.ranked !== ranked) return reject(peer, 'Both players must choose the same ranked setting.');
          if (ranked && target.players.includes(player)) return reject(peer, 'Each ranked player needs their own browser profile.');
          if (ranked && packet.kind === 'create') {
            if (!packet.challenge || packet.challenge.ranked !== true) {
              shutdown(target);
              return reject(peer, 'Choose ranked settings.');
            }
            packet.challenge.seed = randomInt(0x100000000);
          }
          index = target.peers.length;
          if (!target.game.load(index, JSON.stringify(packet))) {
            if (index === 0) shutdown(target);
            return reject(peer, 'Invalid room settings.');
          }
          room = target;
          if (ranked) room.players.push(player);
          room.peers.push(peer);
          clearTimeout(timer);
        } else if (index == null || !rooms.has(room.code) || !room.game.load(index, data)) {
          return reject(peer, 'Invalid match message.');
        }
        flush(room);
      } catch (error) {
        if (room) shutdown(room);
        else reject(peer, 'Invalid room request.');
      }
    });
    peer.on('close', () => {
      clearTimeout(timer);
      if (!room || rooms.get(room.code) !== room) return;
      if (room.observers.delete(peer)) return;
      if ((!room.ranked || !room.playing) && !room.peers.some(client => client.readyState === WebSocket.OPEN)) return shutdown(room);
      room.game.depart(index);
      flush(room);
      if (!room.playing) shutdown(room);
    });
  });
  await new Promise((ok, failed) => {
    server.once('error', failed);
    server.listen(port, host, ok);
  });
  const ticker = setInterval(() => {
    for (const room of rooms.values()) {
      if (!room.playing) {
        if (Date.now() - room.created > 600000) shutdown(room);
        continue;
      }
      try {
        const active = room.game.tick();
        if (!active && room.ranked) standings.record(room);
        flush(room);
        if (!active) shutdown(room);
      } catch (error) {
        console.error('A Blood match stopped', error);
        shutdown(room);
      }
    }
  }, 50);
  // Proxies close quiet sockets, which would drop a host waiting for an opponent.
  const pulse = setInterval(() => {
    for (const peer of sockets.clients) {
      if (peer.alive === false) { peer.terminate(); continue; }
      peer.alive = false;
      peer.ping();
    }
  }, heartbeat);
  return {
    address: server.address(),
    async close() {
      clearInterval(ticker);
      clearInterval(pulse);
      for (const room of rooms.values()) shutdown(room);
      for (const peer of sockets.clients) peer.terminate();
      sockets.close();
      standings.close();
      await new Promise(resolve => server.close(resolve));
    },
  };
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const directory = process.env.DATA_DIR ?? fileURLToPath(new URL('../../work/',import.meta.url));
  mkdirSync(directory,{recursive:true});
  const instance = await serve({database:join(directory,'blood-rankings.sqlite'),host:process.env.HOST ?? '127.0.0.1', port:Number(process.env.PORT ?? 4180),
    proxied:process.env.BEHIND_CLOUDFLARE === '1', revision:process.env.REVISION});
  console.log(`Orcs vs Fairies is listening at http://${instance.address.address}:${instance.address.port}`);
  for (const signal of ['SIGTERM','SIGINT']) process.once(signal, () => { void instance.close(); });
}
