// A separate in-memory database exercises month rollover and repeated final
// callbacks with the result of a real server-side Blood duel.
import { strictEqual as eq } from 'node:assert';
import { readFile } from 'node:fs/promises';
import { Runtime } from '../../blood/web/runtime.mjs';
import { Standings, monthNow } from './standings.mjs';

const compiled = await WebAssembly.compile(await readFile('dist-blood/ovf.wasm'));
const game = new Runtime(new WebAssembly.Instance(compiled),701234,true);
const storage = new Standings(':memory:');
function board(client, month='') {
  let result;
  storage.table({url:'/standings?month='+month,headers:client,socket:{}}, {
    setHeader(name,value) { if (name==='Set-Cookie') client.cookie = value.split(';')[0]; },
    writeHead(code) { eq(code,200); return this; },
    end(data) { result = JSON.parse(data); },
  });
  return result;
}
const a = {}, b = {};
const current = monthNow(), older = (Number(current.slice(0,4))-1)+'-12';
const fixture = {game, month:older, match:'previous-season', players:[board(a).player.id,board(b).player.id]};
try {
  eq(game.load(0, JSON.stringify({kind:'create',ranked:true,challenge:{ranked:true}})),true);
  eq(game.load(1, JSON.stringify({kind:'join',ranked:true,code:701234})),true);
  storage.record(fixture);
  eq(board(a).leaders.length,0);
  game.depart(1);
  eq(game.tick(),false);
  eq(game.result(),0);
  storage.record(fixture);
  storage.record(fixture);
  const last = board(a,older);
  eq(last.player.rating,1016);
  eq(last.player.wins,1);
  eq(last.later,current);
  eq(board(b,older).player.rating,984);
  eq(board(b).player.rating,1000);
  eq(board(a).earlier,older);
  eq(board(a).leaders.length,0);
  console.log('Rankings count a finish once, preserve the starting month and reset for a new season.');
} finally {
  game.close();
  storage.close();
}
