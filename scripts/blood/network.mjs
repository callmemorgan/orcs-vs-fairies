// Real loopback sockets plus two independent Wasm clients. This covers the
// wire format, assignment, rejection, periodic checks and saved replay.
import { once } from 'node:events';
import { readFile } from 'node:fs/promises';
import { setTimeout as delay } from 'node:timers/promises';
import { equal, ok, deepEqual } from 'node:assert/strict';
import { WebSocket } from 'ws';
import { Runtime } from '../../blood/web/runtime.mjs';
import { serve } from './server.mjs';

const module = await WebAssembly.compile(await readFile('dist-blood/ovf.wasm'));
const service = await serve({port:0});
const address = '127.0.0.1:' + service.address.port;
const clients = [];
const errors = [];
const until = async (condition) => {
  for (let i=0; i<600; i++) {
    if (errors.length) throw errors[0];
    if (condition()) return;
    await delay(20);
  }
  throw new Error('Did not receive ' + condition);
};
async function player() {
  const game = new Runtime(new WebAssembly.Instance(module), 1);
  const peer = new WebSocket('ws://' + address + '/battle', {origin:'http://' + address});
  await once(peer, 'open');
  const events = [];
  peer.on('message', bytes => {
    try {
      game.load(-7, bytes);
      events.push(JSON.parse(bytes.toString()));
    } catch (error) { errors.push(error); }
  });
  function draw() { game.frame(1280,768,0); }
  function click(x,y) { game.input(1,x,y,1); game.input(2,x,y,1); draw(); }
  function key(value) { game.input(4,0,0,value); game.input(5,0,0,value); draw(); }
  function send() { for (const packet of game.drain()) peer.send(JSON.stringify(packet)); }
  game.load(-7, '{"kind":"available"}');
  draw();
  click(988,70);
  const client = {peer, game, key, click, send, events, draw, has:kind=>events.find(e=>e.kind===kind)};
  clients.push(client);
  return client;
}
try {
  const a = await player();
  a.click(435,664);
  a.send();
  await until(()=>a.has('waiting'));
  const code = a.has('waiting').code;
  ok(code >= 100000 && code <= 999999);
  const b = await player();
  b.click(385,215);
  for (const char of String(code)) b.key(char.charCodeAt(0));
  b.key(13);
  b.send();
  await until(()=>a.has('start') && b.has('start'));
  equal(a.has('start').side, 0);
  equal(b.has('start').side, 1);
  equal(b.has('start').setup.seats[1].faction, 'Fairies');
  for (const client of clients) {
    client.draw();
    client.key(32);
    client.key(90);
    client.send();
  }
  await until(()=>b.events.filter(e=>e.kind==='order').length === 2);
  b.peer.send(JSON.stringify({kind:'order', order:a.events.find(e=>e.kind==='order' && e.side===0).order}));
  await until(()=>b.has('error'));
  ok(!a.has('error'));
  const observer = await player();
  for (const char of String(code)) observer.key(char.charCodeAt(0));
  observer.click(890,665);
  observer.send();
  await until(()=>observer.has('watch'));
  observer.draw();
  const snapshot = JSON.parse(observer.has('watch').text);
  equal(snapshot.turns.length,2);
  observer.key(32);
  observer.key(90);
  deepEqual(observer.game.drain(),[]);
  await until(()=>a.events.some(e=>e.kind==='step' && e.tick>=100 && e.checksum!=null) &&
    b.events.some(e=>e.kind==='step' && e.tick>=100 && e.checksum!=null));
  deepEqual(a.game.drain(), []);
  deepEqual(b.game.drain(), []);
  const clientsClosed = Promise.all([once(a.peer,'close'),once(observer.peer,'close')]);
  b.peer.close();
  await clientsClosed;
  ok(!errors.length, errors.join('\n'));
  const result = JSON.parse(a.game.recording());
  equal(result.turns.length, 3);
  equal(result.turns.at(-1).order.action, 'Surrender');
  equal(result.turns.at(-1).side, 1);
  equal(result.checksum, a.events.at(-1).checksum);
  equal(a.game.step(0), result.checksum);
  equal(observer.game.step(0), result.checksum);
  equal(JSON.parse(observer.game.recording()).checksum, result.checksum);
  console.log('Two Wasm players and a late spectator stayed synchronized through a disconnect victory.');
} finally {
  await service.close();
  for (const p of clients) p.game.close();
}
