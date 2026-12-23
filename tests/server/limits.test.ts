import { afterEach, describe, expect, it, vi } from 'vitest';
import { mkdtemp, rm } from 'node:fs/promises';
import type { IncomingMessage } from 'node:http';
import { connect } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { WebSocket } from 'ws';
import { DatabaseSync } from 'node:sqlite';
import { createRtsServer, type ServerOptions } from '../../src/server/server';
import { RateLimiter, addressGroup, clientAddressReader } from '../../src/server/limits';

const cleanup: Array<() => unknown> = [];
afterEach(async () => { while (cleanup.length) await cleanup.pop()!(); });
const wait = (ms: number) => new Promise(resolve => setTimeout(resolve, ms));
/** Waits for a state instead of guessing how long a busy machine needs to reach it. */
async function until(what: string, reached: () => unknown) {
  for (const deadline = performance.now() + 20_000; !await reached(); await wait(20)) if (performance.now() > deadline) throw new Error(`Timed out waiting until ${what}.`);
}
/** Long enough for a healthy client to answer even when the test process is starved. */
const HEARTBEAT = 1000;

async function setup(options: Partial<ServerOptions> = {}) {
  const dataDir = await mkdtemp(join(tmpdir(), 'ovf-limits-'));
  cleanup.push(() => rm(dataDir, { recursive: true, force: true }));
  const server = await createRtsServer({ dataDir, port: 0, spectatorDelaySeconds: 0, ...options });
  cleanup.push(() => server.close());
  return { server, dataDir };
}

async function player(url: string, username: string) {
  let cookie = '';
  const client = (url: string) => {
    const request = async (path: string, body?: unknown) => {
      const response = await fetch(url + path, {
        method: body === undefined ? 'GET' : 'POST',
        headers: { Cookie: cookie, 'Content-Type': 'application/json' },
        ...(body === undefined ? {} : { body: JSON.stringify(body) }),
      });
      cookie = response.headers.get('set-cookie')?.split(';')[0] ?? cookie;
      return { status: response.status, data: await response.json() as Record<string, any> };
    };
    return {
      request,
      async join(matchId: string, role = 'player') {
        const { data } = await request(`/api/matches/${matchId}/ticket`, { role });
        const socket = new WebSocket(`${url.replace('http', 'ws')}/ws?ticket=${data.ticket}`, { headers: { Cookie: cookie } });
        cleanup.push(() => socket.terminate());
        await new Promise((resolve, reject) => { socket.once('message', resolve); socket.once('error', reject); });
        return socket;
      },
    };
  };
  const { data: { account } } = await client(url).request('/api/auth/register', { username, password: 'correct-horse-battery' });
  return { account, at: client, ...client(url) };
}
type Player = Pick<Awaited<ReturnType<typeof player>>, 'request' | 'join'>;
const soloSettings = { mapSize: 'small', players: [{ factionId: 'orcs', teamId: 0, controller: 'human' }, { factionId: 'fairies', teamId: 1, controller: 'ai' }] };

/** A one-person match against the computer. */
async function soloMatch(host: Player) {
  let { data } = await host.request('/api/lobbies', { settings: soloSettings });
  for (const action of ['ready', 'start']) ({ data } = await host.request(`/api/lobbies/${data.lobby.id}/${action}`, { expectedRevision: data.lobby.revision, ...(action === 'ready' ? { ready: true } : {}) }));
  expect(data.lobby?.matchId, JSON.stringify(data)).toBeTruthy();
  return data.lobby;
}
const tickOf = async (user: Player, matchId: string) => (await user.request('/api/matches')).data.matches.find((match: { id: string }) => match.id === matchId);
/** The server's timer runs in this process, so a match that is still simulated always advances during the wait. */
const stopped = async (user: Player, matchId: string) => { const before = (await tickOf(user, matchId)).tick; await wait(100); return (await tickOf(user, matchId)).tick === before; };
async function surrender(socket: WebSocket) {
  const acknowledged = new Promise((resolve, reject) => {
    socket.on('message', data => { if (JSON.parse(data.toString()).kind === 'commandAck') resolve(undefined); });
    socket.once('close', () => reject(new Error('The connection closed before the surrender was acknowledged.')));
  });
  socket.send(JSON.stringify({ kind: 'command', protocolVersion: 1, clientSeq: 1, observedTick: 0, command: { type: 'surrender' } }));
  await acknowledged;
}

describe('server limits', { retry: 2 }, () => {
  it('counts requests in windows and forgets expired ones', () => {
    const limiter = new RateLimiter(2, 1000);
    expect([limiter.allow('a', 0), limiter.allow('a', 1), limiter.allow('a', 2), limiter.allow('b', 2)]).toEqual([true, true, false, true]);
    expect(limiter.allow('a', 1000)).toBe(true);
    limiter.prune(1500); expect(limiter.size).toBe(1);
    limiter.prune(5000); expect(limiter.size).toBe(0);
  });

  it('believes X-Forwarded-For only from listed proxies', () => {
    const from = (remoteAddress: string, forwarded?: string) => ({ socket: { remoteAddress }, headers: { 'x-forwarded-for': forwarded } }) as unknown as IncomingMessage;
    const cluster = clientAddressReader(['10.42.0.0/16', 'fd00::/8']);
    expect(cluster(from('::ffff:10.42.3.9', 'forged, 203.0.113.7'))).toBe('203.0.113.7');
    expect(cluster(from('fd00::5', '2001:db8::1'))).toBe('2001:db8::1');
    expect(cluster(from('192.0.2.4', '203.0.113.7'))).toBe('192.0.2.4');
    expect(cluster(from('127.0.0.1', '203.0.113.7'))).toBe('127.0.0.1');
    expect(cluster(from('10.42.3.9', 'nonsense'))).toBe('10.42.3.9');
    expect(clientAddressReader([], true)(from('::ffff:127.0.0.1', '203.0.113.7'))).toBe('203.0.113.7');
    for (const wrong of ['pods', '10.0.0.0/33', '10.0.0.0/', '10.0.0.0/8/1']) expect(() => clientAddressReader([wrong])).toThrow('Trusted proxy');
  });

  it('limits open lobbies, running matches and writes per account', async () => {
    const { server } = await setup({ limits: { openLobbiesPerAccount: 2, runningMatches: 1, writesPerMinute: 12 } });
    const host = await player(server.url, 'host');
    await soloMatch(host);
    await host.request('/api/lobbies', {}); await host.request('/api/lobbies', {});
    expect((await host.request('/api/lobbies', {})).status).toBe(429);
    const other = await player(server.url, 'other');
    expect((await other.request('/api/challenges/daily/start', {})).status).toBe(503);
    let last = 0;
    for (let i = 0; i < 12 && last !== 429; i++) last = (await host.request('/api/unknown', {})).status;
    expect(last).toBe(429);
    expect((await host.request('/api/lobbies')).status).toBe(200);
  });

  it('limits how many matches one account keeps running, and resuming counts', async () => {
    const { server } = await setup({ tickIntervalMs: 5, limits: { runningMatchesPerAccount: 1 }, retention: { idleMatchPauseMs: 80 } });
    const host = await player(server.url, 'host'), first = await soloMatch(host);
    await until('the first match pauses', () => stopped(host, first.matchId));
    const second = await soloMatch(host), socket = await host.join(second.matchId);
    const refused = { status: 429, data: { error: expect.stringContaining('already have 1 matches running') } };
    expect(await host.request('/api/challenges/daily/start', {})).toMatchObject(refused);
    expect(await host.request(`/api/matches/${first.matchId}/ticket`, { role: 'player' })).toMatchObject(refused);
    expect((await host.request(`/api/matches/${second.matchId}/ticket`, { role: 'player' })).status).toBe(200);
    expect((await (await player(server.url, 'other')).request('/api/challenges/daily/start', {})).status).toBeLessThan(300);
    socket.terminate(); await until('the first match can be resumed', async () => (await host.request(`/api/matches/${first.matchId}/ticket`, { role: 'player' })).status === 200);
  });

  it('counts all addresses of an IPv6 /64 as one client', () => {
    expect(addressGroup('2001:db8:0:7::1')).toBe('2001:db8:0:7::/64');
    expect(addressGroup('2001:DB8:0:7:ffff:1:2:3')).toBe('2001:db8:0:7::/64');
    expect(addressGroup('2001:db8:0:8::1')).not.toBe(addressGroup('2001:db8:0:7::1'));
    expect([addressGroup('::1'), addressGroup('2001:db8::'), addressGroup('fe80::1%eth0')]).toEqual(['0:0:0:0::/64', '2001:db8:0:0::/64', 'fe80:0:0:0::/64']);
    expect([addressGroup('203.0.113.7'), addressGroup('::ffff:cb00:7107'), addressGroup('unknown')]).toEqual(['203.0.113.7', '203.0.113.7', 'unknown']);
  });

  it('applies the sign-in limit to a whole IPv6 network', async () => {
    const { server } = await setup({ trustProxy: true, limits: { authAttemptsPerMinute: 2 } });
    const attempt = async (address: string) => (await fetch(`${server.url}/api/auth/login`, { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Forwarded-For': address }, body: JSON.stringify({ username: 'nobody', password: 'correct-horse-battery' }) })).status;
    expect([await attempt('2001:db8::1'), await attempt('2001:db8::2'), await attempt('2001:db8::3'), await attempt('2001:db8:0:1::1')]).toEqual([401, 401, 429, 401]);
  });

  it('pauses a match nobody is connected to and resumes it for a returning player', async () => {
    const { server } = await setup({ tickIntervalMs: 5, retention: { idleMatchPauseMs: 80 } });
    const host = await player(server.url, 'host'), { matchId } = await soloMatch(host);
    const socket = await host.join(matchId);
    const tick = async () => (await tickOf(host, matchId)).tick, attended = await tick();
    await until('the attended match advances', async () => await tick() > attended + 20);
    socket.terminate();
    await until('the match pauses', () => stopped(host, matchId));
    const paused = await tick();
    await wait(200); expect(await tick()).toBe(paused);
    await host.join(matchId);
    await until('the match resumes', async () => await tick() > paused);
  });

  it('reclaims finished matches, idle lobbies and expired sessions, and keeps the record', async () => {
    const { server, dataDir } = await setup({ tickIntervalMs: 5, retention: { heartbeatMs: HEARTBEAT, finishedMatchMs: 60 } });
    const host = await player(server.url, 'host'), other = await player(server.url, 'other');
    const database = new DatabaseSync(join(dataDir, 'server.sqlite')); cleanup.push(() => database.close());
    database.prepare('INSERT INTO sessions(token,user_id,expires) VALUES(?,?,?)').run('old', host.account.id, 5);
    const { id, matchId } = await soloMatch(host), socket = await host.join(matchId);
    await surrender(socket);
    await until('the match is finished', async () => (await tickOf(host, matchId)).finished);
    expect((await other.request('/api/lobbies')).data.lobbies).toEqual([]);
    expect((await host.request('/api/lobbies')).data.lobbies).toMatchObject([{ id, finished: true }]);
    socket.terminate();
    await until('the match is archived', async () => (await tickOf(host, matchId)).archived);
    expect(await tickOf(host, matchId)).toMatchObject({ finished: true, archived: true, reason: 'finished' });
    expect(await host.request(`/api/matches/${matchId}/ticket`, { role: 'spectator' })).toMatchObject({ status: 409, data: { error: expect.stringContaining('finished') } });
    expect((await host.request(`/api/competitions/results/${matchId}`)).status).toBe(200);
    expect(database.prepare('SELECT count(*) AS frames FROM frames WHERE match_id=?').get(matchId)!.frames).toBe(1);
    expect(database.prepare('SELECT finished FROM matches WHERE id=?').get(matchId)!.finished).toBe(1);
    expect(database.prepare("SELECT token FROM sessions WHERE token='old'").get()).toBeUndefined();
  });

  it('keeps an open lobby while a member looks at it and removes it afterwards', async () => {
    // Moving the clock by minutes makes the length of each real step irrelevant.
    const realNow = Date.now.bind(Date), minutes = 60_000; let ahead = 0;
    const clock = vi.spyOn(Date, 'now').mockImplementation(() => realNow() + ahead); cleanup.push(() => clock.mockRestore());
    const { server } = await setup({ retention: { heartbeatMs: 50, idleLobbyMs: 30 * minutes } });
    const host = await player(server.url, 'host'), other = await player(server.url, 'other');
    const { data: { lobby } } = await host.request('/api/lobbies', {});
    for (let i = 0; i < 3; i++) {
      await host.request('/api/lobbies'); ahead += 20 * minutes; await wait(150);
      expect((await other.request(`/api/lobbies/${lobby.id}`)).status).toBe(200);
    }
    ahead += 20 * minutes;
    await until('the lobby is removed', async () => (await other.request(`/api/lobbies/${lobby.id}`)).status === 404);
  });

  it('removes a lobby when its last member leaves', async () => {
    const { server } = await setup(), host = await player(server.url, 'host');
    const { data: { lobby } } = await host.request('/api/lobbies', {});
    expect((await host.request(`/api/lobbies/${lobby.id}/leave`, { expectedRevision: lobby.revision })).status).toBe(200);
    expect((await host.request(`/api/lobbies/${lobby.id}`)).status).toBe(404);
  });

  it('holds an unfinished match after a restart until a player returns', async () => {
    const { server, dataDir } = await setup({ tickIntervalMs: 5 });
    const host = await player(server.url, 'host'), { matchId } = await soloMatch(host);
    await host.join(matchId);
    await until('the match has advanced', async () => (await tickOf(host, matchId)).tick > 0);
    await server.close();
    const restarted = await createRtsServer({ dataDir, port: 0, tickIntervalMs: 5 }); cleanup.push(() => restarted.close());
    // The session cookie was issued by the first server and is still valid.
    const back = host.at(restarted.url), held = (await tickOf(back, matchId)).tick;
    expect(held).toBeGreaterThan(0);
    await wait(150); expect((await tickOf(back, matchId)).tick).toBe(held);
    await back.join(matchId);
    await until('the match resumes', async () => (await tickOf(back, matchId)).tick > held);
  });

  it('opens one rematch lobby with the same settings for all former players', async () => {
    const { server } = await setup({ tickIntervalMs: 5 });
    const host = await player(server.url, 'host'), guest = await player(server.url, 'guest'), stranger = await player(server.url, 'stranger');
    let { data: { lobby } } = await host.request('/api/lobbies', { settings: { mapSize: 'small', factions: ['dwarves', 'undead'] } });
    const act = async (user: Player, action: string, value = {}) => { const result = await user.request(`/api/lobbies/${lobby.id}/${action}`, { expectedRevision: lobby.revision, ...value }); expect(result.status, JSON.stringify(result.data)).toBe(200); lobby = result.data.lobby; };
    await act(guest, 'join'); await act(host, 'ready', { ready: true }); await act(guest, 'ready', { ready: true }); await act(host, 'start');
    expect((await host.request(`/api/lobbies/${lobby.id}/rematch`, {})).status).toBe(409);
    await surrender(await guest.join(lobby.matchId));
    await until('the match is finished', async () => (await tickOf(host, lobby.matchId)).finished);
    expect((await stranger.request(`/api/lobbies/${lobby.id}/rematch`, {})).status).toBe(403);
    const first = await guest.request(`/api/lobbies/${lobby.id}/rematch`, {}), second = await host.request(`/api/lobbies/${lobby.id}/rematch`, {});
    expect(second.data.lobby.id).toBe(first.data.lobby.id);
    expect(second.data.lobby).toMatchObject({ settings: lobby.settings, matchId: null, hostId: guest.account.id, seats: [{ account: { id: host.account.id }, ready: false }, { account: { id: guest.account.id }, ready: false }] });
  });

  it('disconnects clients that stop answering and survives aborted upgrades', async () => {
    const { server } = await setup({ retention: { heartbeatMs: HEARTBEAT }, limits: { spectatorsPerMatch: 1 } });
    const host = await player(server.url, 'host'), { matchId } = await soloMatch(host);
    const healthy = await host.join(matchId); let pings = 0; healthy.on('ping', () => { pings++; });
    const spectator = await host.join(matchId, 'spectator'), closed = new Promise(resolve => spectator.once('close', resolve));
    // A paused socket receives pings but never answers, like a laptop that lost its network.
    (spectator as unknown as { _socket: { pause(): void } })._socket.pause();
    await until('the silent spectator is dropped', async () => (await host.request(`/api/matches/${matchId}/ticket`, { role: 'spectator' })).status === 200);
    (spectator as unknown as { _socket: { resume(): void } })._socket.resume(); await closed;
    // Two pings: the first was answered, or the second would have been a disconnect.
    await until('the answering player was asked twice', () => pings >= 2); expect(healthy.readyState).toBe(WebSocket.OPEN);

    for (let i = 0; i < 40; i++) {
      const socket = connect(server.port, '127.0.0.1'); socket.on('error', () => {});
      await new Promise(resolve => socket.once('connect', resolve));
      socket.write('GET /ws?ticket=x HTTP/1.1\r\nHost: x\r\nConnection: Upgrade\r\nUpgrade: websocket\r\n\r\n');
      if (i % 2) await wait(1);
      socket.resetAndDestroy();
    }
    const invalid = connect(server.port, '127.0.0.1'); let reply = '';
    invalid.on('data', data => { reply += data; }); invalid.write('GET // HTTP/1.1\r\nHost: x\r\nConnection: close\r\n\r\n');
    await new Promise(resolve => invalid.once('close', resolve)); expect(reply).toContain('400');
    expect((await fetch(`${server.url}/api/health`)).status).toBe(200);
  });
});
