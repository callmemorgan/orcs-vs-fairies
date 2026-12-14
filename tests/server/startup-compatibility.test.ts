import { afterEach, describe, expect, it, vi } from 'vitest';
import { createHash } from 'node:crypto';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { WebSocket } from 'ws';
import { createRtsServer } from '../../src/server/server';
import { compatibilityFingerprint, serverCompatibilityFingerprint } from '../../src/server/compatibility';
import { checkRestore } from '../../src/server/restore-check';
import type { CommandAck, LobbyObservation, ServerMessage, SnapshotMessage } from '../../src/online/protocol';

class Client {
  cookie = '';
  constructor(public url: string) {}
  async request(path: string, value?: unknown) {
    const response = await fetch(this.url + path, {
      method: value === undefined ? 'GET' : 'POST',
      headers: {
        ...(this.cookie ? { Cookie: this.cookie } : {}),
        ...(value === undefined ? {} : { 'Content-Type': 'application/json' }),
      },
      ...(value === undefined ? {} : { body: JSON.stringify(value) }),
    });
    const cookie = response.headers.get('set-cookie');
    if (cookie) this.cookie = cookie.split(';')[0];
    return { status: response.status, data: await response.json() as Record<string, any> };
  }
  async register(username: string) {
    const result = await this.request('/api/auth/register', { username, password: 'correct-horse-battery' });
    expect(result.status).toBe(200);
    return result.data.account;
  }
  async socket(matchId: string, role = 'player', perspective = 0) {
    const result = await this.request(`/api/matches/${matchId}/ticket`, { role, perspective });
    expect(result.status).toBe(200);
    const peer = new WirePeer(this.url.replace(/^http/, 'ws') + `/ws?ticket=${result.data.ticket}`, this.cookie);
    await peer.next(message => message.kind === 'hello');
    return peer;
  }
}

class WirePeer {
  readonly ws: WebSocket;
  readonly messages: ServerMessage[] = [];
  private waiters: Array<{
    predicate: (message: ServerMessage) => boolean;
    resolve: (message: ServerMessage) => void;
    reject: (error: Error) => void;
    timer: ReturnType<typeof setTimeout>;
  }> = [];
  constructor(url: string, cookie: string) {
    this.ws = new WebSocket(url, { headers: { Cookie: cookie } });
    this.ws.on('message', data => {
      const message = JSON.parse(data.toString()) as ServerMessage;
      const waiter = this.waiters.find(entry => entry.predicate(message));
      if (waiter) {
        this.waiters.splice(this.waiters.indexOf(waiter), 1);
        clearTimeout(waiter.timer);
        waiter.resolve(message);
      } else this.messages.push(message);
    });
    this.ws.on('error', error => {
      for (const waiter of this.waiters) {
        clearTimeout(waiter.timer);
        waiter.reject(error);
      }
      this.waiters = [];
    });
  }
  next(predicate: (message: ServerMessage) => boolean, timeout = 4000): Promise<ServerMessage> {
    const index = this.messages.findIndex(predicate);
    if (index >= 0) return Promise.resolve(this.messages.splice(index, 1)[0]);
    return new Promise((resolve, reject) => {
      const waiter = {
        predicate,
        resolve,
        reject,
        timer: setTimeout(() => {
          this.waiters = this.waiters.filter(item => item !== waiter);
          reject(new Error('Timed out waiting for network message.'));
        }, timeout),
      };
      this.waiters.push(waiter);
    });
  }
  send(value: unknown) { this.ws.send(JSON.stringify(value)); }
  async snapshot(afterTick = -1) { return await this.next(message => message.kind === 'snapshot' && message.tick > afterTick) as SnapshotMessage; }
  async command(clientSeq: number, command: unknown, observedTick = 0) {
    this.send({ kind: 'command', protocolVersion: 1, clientSeq, observedTick, command });
    return await this.next(message => message.kind === 'commandAck' && message.clientSeq === clientSeq) as CommandAck;
  }
  close() { this.ws.terminate(); }
}

const cleanup: Array<() => Promise<unknown>> = [];
afterEach(async () => {
  vi.restoreAllMocks();
  while (cleanup.length) await cleanup.pop()!();
});

async function setup(options: { competitionNow?: () => number; tickIntervalMs?: number } = {}) {
  const directory = await mkdtemp(join(tmpdir(), 'ovf-compat-'));
  cleanup.push(() => rm(directory, { recursive: true, force: true }));
  const server = await createRtsServer({ dataDir: directory, port: 0, spectatorDelaySeconds: 0, ...options });
  cleanup.push(() => server.close());
  const host = new Client(server.url);
  const guest = new Client(server.url);
  await host.register('host');
  await guest.register('guest');
  return { directory, server, host, guest };
}

async function launch(host: Client, guest: Client, ranked = false) {
  let result = await host.request('/api/lobbies', { settings: { mapSize: 'small', factions: ['orcs', 'fairies'] }, ...(ranked ? { ranked: true } : { seed: 4127 }) });
  expect(result.status).toBe(201);
  let lobby = result.data.lobby as LobbyObservation;
  result = await guest.request(`/api/lobbies/${lobby.id}/join`, { expectedRevision: lobby.revision });
  expect(result.status).toBe(200);
  lobby = result.data.lobby;
  result = await host.request(`/api/lobbies/${lobby.id}/ready`, { expectedRevision: lobby.revision, ready: true });
  expect(result.status).toBe(200);
  lobby = result.data.lobby;
  result = await guest.request(`/api/lobbies/${lobby.id}/ready`, { expectedRevision: lobby.revision, ready: true });
  expect(result.status).toBe(200);
  lobby = result.data.lobby;
  result = await host.request(`/api/lobbies/${lobby.id}/start`, { expectedRevision: lobby.revision });
  expect(result.status).toBe(200);
  return result.data.lobby as LobbyObservation;
}

describe('stored match startup compatibility and health visibility', () => {
  it('suspends an unfinished incompatible match without crashing, preserves all rows, serves new matches, and resumes on rollback', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const { directory, server, host, guest } = await setup();
    const lobby = await launch(host, guest);
    const matchId = lobby.matchId!;
    const peer = await host.socket(matchId);
    cleanup.push(async () => peer.close());
    const initial = await peer.snapshot();
    const worker = initial.view.entities.find(entity => entity.role === 'worker')!;
    const resource = initial.view.resources.find(node => node.kind === 'wood')!;
    const ack = await peer.command(1, { type: 'gather', ids: [worker.id], target: resource.id });
    expect(ack.accepted).toBe(true);
    const beforeStop = await peer.snapshot(ack.appliedTick);
    await server.close();

    // Simulate an older server build having created this match.
    const db = new DatabaseSync(join(directory, 'server.sqlite'));
    const originalRow = db.prepare('SELECT * FROM matches WHERE id=?').get(matchId) as Record<string, unknown>;
    const originalHash = originalRow.engine_hash as string;
    const originalCommands = db.prepare('SELECT * FROM commands WHERE match_id=? ORDER BY tick, ordinal').all(matchId);
    const originalFrames = db.prepare('SELECT * FROM frames WHERE match_id=? ORDER BY tick').all(matchId);
    db.prepare('UPDATE matches SET engine_hash=? WHERE id=?').run('older-build-fingerprint', matchId);
    db.close();

    // New build starts without crashing and reports the suspended match in /api/health.
    const upgraded = await createRtsServer({ dataDir: directory, port: 0, spectatorDelaySeconds: 0 });
    cleanup.push(() => upgraded.close());
    host.url = guest.url = upgraded.url;

    const health = (await host.request('/api/health')).data;
    expect(health).toMatchObject({
      ok: true,
      engineHash: originalHash,
      activeMatches: 0,
      pausedMatches: 0,
      storedMatches: 1,
      incompatibleMatches: 1,
      suspendedMatches: 1,
    });
    expect(warn).toHaveBeenCalledWith(expect.stringContaining(matchId));

    // Ticket requests for the suspended match fail cleanly with 409 instead of 404.
    const ticket = await host.request(`/api/matches/${matchId}/ticket`, { role: 'player' });
    expect(ticket.status).toBe(409);
    expect(ticket.data.error).toContain('suspended');

    // Participant match listing surfaces the suspended match clearly.
    const listed = (await host.request('/api/matches')).data.matches;
    expect(listed).toEqual([
      expect.objectContaining({
        id: matchId,
        lobbyId: lobby.id,
        finished: false,
        failed: false,
        archived: true,
        reason: 'incompatible-build',
      }),
    ]);

    // New matches on the upgraded build still launch and advance normally.
    const freshLobby = await launch(host, guest);
    const freshPeer = await host.socket(freshLobby.matchId!);
    cleanup.push(async () => freshPeer.close());
    await freshPeer.snapshot();
    expect((await host.request('/api/health')).data).toMatchObject({
      activeMatches: 1,
      storedMatches: 2,
      incompatibleMatches: 1,
      suspendedMatches: 1,
    });
    await upgraded.close();

    // The suspended match's SQLite data was never deleted or mutated.
    const verifyDb = new DatabaseSync(join(directory, 'server.sqlite'));
    const preservedRow = verifyDb.prepare('SELECT * FROM matches WHERE id=?').get(matchId) as Record<string, unknown>;
    expect({ ...preservedRow, engine_hash: originalHash }).toEqual(originalRow);
    expect(verifyDb.prepare('SELECT * FROM commands WHERE match_id=? ORDER BY tick, ordinal').all(matchId)).toEqual(originalCommands);
    expect(verifyDb.prepare('SELECT * FROM frames WHERE match_id=? ORDER BY tick').all(matchId)).toEqual(originalFrames);

    // Simulate rolling back to the original compatible build for matchId.
    verifyDb.prepare('UPDATE matches SET engine_hash=? WHERE id=?').run(originalHash, matchId);
    verifyDb.close();

    const rolledBack = await createRtsServer({ dataDir: directory, port: 0, spectatorDelaySeconds: 0 });
    cleanup.push(() => rolledBack.close());
    host.url = rolledBack.url;

    expect((await host.request('/api/health')).data).toMatchObject({
      activeMatches: 2,
      incompatibleMatches: 0,
      suspendedMatches: 0,
    });
    const resumed = await host.socket(matchId);
    cleanup.push(async () => resumed.close());
    const resumedFrame = await resumed.snapshot();
    expect(resumedFrame.tick).toBeGreaterThanOrEqual(beforeStop.tick);
    expect(await resumed.command(1, { type: 'gather', ids: [worker.id], target: resource.id })).toEqual(ack);
  });

  it('archives a finished incompatible match cleanly while keeping competition results and cosmetics readable', async () => {
    vi.spyOn(console, 'log').mockImplementation(() => {});
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    const { directory, server, host, guest } = await setup();
    const lobby = await launch(host, guest, true);
    const matchId = lobby.matchId!;
    const peer = await guest.socket(matchId);
    cleanup.push(async () => peer.close());
    await peer.snapshot();
    expect(await peer.command(1, { type: 'surrender' })).toMatchObject({ accepted: true });
    const beforeResult = (await host.request(`/api/competitions/results/${matchId}`)).data;
    expect(beforeResult.finished).toBe(true);
    await server.close();

    const db = new DatabaseSync(join(directory, 'server.sqlite'));
    db.prepare('UPDATE matches SET engine_hash=? WHERE id=?').run('old-finished-engine', matchId);
    db.close();

    const restarted = await createRtsServer({ dataDir: directory, port: 0, spectatorDelaySeconds: 0 });
    cleanup.push(() => restarted.close());
    host.url = guest.url = restarted.url;

    expect((await host.request('/api/health')).data).toMatchObject({
      ok: true,
      activeMatches: 0,
      pausedMatches: 0,
      storedMatches: 1,
      incompatibleMatches: 1,
      suspendedMatches: 0,
    });

    // Participants can still inspect historical ranked results and cosmetics.
    expect((await host.request(`/api/competitions/results/${matchId}`)).data).toMatchObject({
      result: beforeResult.result,
      finished: true,
      failed: false,
      archived: true,
    });
    expect((await host.request(`/api/matches/${matchId}/cosmetics`)).status).toBe(200);
    expect((await host.request(`/api/matches/${matchId}/ticket`, { role: 'player' })).status).toBe(409);
  });

  it('isolates a compatible match that fails recovery instead of crash-looping startup', async () => {
    const errorLog = vi.spyOn(console, 'error').mockImplementation(() => {});
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    const { directory, server, host, guest } = await setup();
    const lobby = await launch(host, guest);
    const matchId = lobby.matchId!;
    const peer = await host.socket(matchId);
    cleanup.push(async () => peer.close());
    await peer.snapshot();
    await server.close();

    const db = new DatabaseSync(join(directory, 'server.sqlite'));
    db.prepare('UPDATE matches SET state_hash=? WHERE id=?').run('tampered-state-hash', matchId);
    db.close();

    const restarted = await createRtsServer({ dataDir: directory, port: 0, spectatorDelaySeconds: 0 });
    cleanup.push(() => restarted.close());
    host.url = restarted.url;

    expect((await host.request('/api/health')).data).toMatchObject({
      ok: true,
      activeMatches: 0,
      storedMatches: 1,
      incompatibleMatches: 1,
      suspendedMatches: 1,
    });
    expect(errorLog).toHaveBeenCalledWith(expect.stringContaining(matchId));
    expect((await host.request('/api/matches')).data.matches[0]).toMatchObject({
      id: matchId,
      archived: true,
      reason: 'recovery-failed',
    });
  });

  it('allows starting a new daily challenge when an earlier daily run was suspended by a server upgrade', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    const clock = () => Date.UTC(2026, 9, 15, 12, 0, 0);
    const { directory, server, host } = await setup({ competitionNow: clock });
    const first = await host.request('/api/challenges/daily/start', {});
    expect(first.status).toBe(201);
    const oldMatchId = first.data.lobby.matchId as string;
    await server.close();

    const db = new DatabaseSync(join(directory, 'server.sqlite'));
    db.prepare('UPDATE matches SET engine_hash=? WHERE id=?').run('old-daily-engine', oldMatchId);
    db.close();

    const upgraded = await createRtsServer({ dataDir: directory, port: 0, spectatorDelaySeconds: 0, competitionNow: clock });
    cleanup.push(() => upgraded.close());
    host.url = upgraded.url;

    const second = await host.request('/api/challenges/daily/start', {});
    expect(second.status).toBe(201);
    expect(second.data.lobby.matchId).not.toBe(oldMatchId);
  });

  it('reports pausedMatches in /api/health when a live match fails persistence', async () => {
    const { directory, host, guest } = await setup();
    const lobby = await launch(host, guest, true);
    const matchId = lobby.matchId!;
    const peer = await guest.socket(matchId);
    cleanup.push(async () => peer.close());
    await peer.snapshot();

    const db = new DatabaseSync(join(directory, 'server.sqlite'));
    db.exec("CREATE TRIGGER reject_hosted_award BEFORE INSERT ON competition_results BEGIN SELECT RAISE(ABORT,'award rejected'); END;");
    peer.send({ kind: 'command', protocolVersion: 1, clientSeq: 1, observedTick: 0, command: { type: 'surrender' } });
    expect(await peer.next(message => message.kind === 'error')).toMatchObject({ code: 'storage-failure' });
    db.close();

    expect((await host.request('/api/health')).data).toMatchObject({
      ok: true,
      activeMatches: 0,
      pausedMatches: 1,
      storedMatches: 1,
      incompatibleMatches: 0,
      suspendedMatches: 0,
    });
  });

  it('reports match compatibility in checkRestore and supports opt-in fail-fast mode', async () => {
    const { directory, server, host, guest } = await setup();
    const finishedLobby = await launch(host, guest);
    const finishedPeer = await host.socket(finishedLobby.matchId!);
    cleanup.push(async () => finishedPeer.close());
    await finishedPeer.snapshot();
    await finishedPeer.command(1, { type: 'surrender' });

    const unfinishedLobby = await launch(host, guest);
    const unfinishedPeer = await host.socket(unfinishedLobby.matchId!);
    cleanup.push(async () => unfinishedPeer.close());
    await unfinishedPeer.snapshot();
    await server.close();

    const db = new DatabaseSync(join(directory, 'server.sqlite'));
    db.prepare('UPDATE matches SET engine_hash=?').run('previous-engine-hash');
    db.close();

    const logs: string[] = [];
    const warnings: string[] = [];
    const logger = { log: (message: string) => logs.push(message), warn: (message: string) => warnings.push(message) };
    const currentHash = compatibilityFingerprint();

    // Default mode succeeds (avoids Recreate crash-loop) while logging both archived and unfinished matches.
    const report = checkRestore(directory, currentHash, { logger });
    expect(report.total).toBe(2);
    expect(report.compatible).toBe(0);
    expect(report.incompatibleFinished.map(match => match.id)).toEqual([finishedLobby.matchId]);
    expect(report.incompatibleUnfinished.map(match => match.id)).toEqual([unfinishedLobby.matchId]);
    expect(warnings.some(line => line.includes(unfinishedLobby.matchId!))).toBe(true);

    // Opt-in strict mode fails fast with a clear message naming the unfinished match.
    expect(() => checkRestore(directory, currentHash, { failOnIncompatible: true, logger })).toThrow(unfinishedLobby.matchId!);

    // If only finished incompatible matches remain, even strict mode passes.
    const db2 = new DatabaseSync(join(directory, 'server.sqlite'));
    db2.prepare('UPDATE matches SET finished=1 WHERE id=?').run(unfinishedLobby.matchId!);
    db2.close();
    expect(checkRestore(directory, currentHash, { failOnIncompatible: true, logger }).incompatibleUnfinished).toEqual([]);
  });

  it('computes identical production bundle fingerprints for rts-server.js and sibling check-restore.mjs', async () => {
    const bundleDir = await mkdtemp(join(tmpdir(), 'ovf-bundle-'));
    cleanup.push(() => rm(bundleDir, { recursive: true, force: true }));
    const serverBundle = join(bundleDir, 'rts-server.js');
    const restoreBundle = join(bundleDir, 'check-restore.mjs');
    const serverBytes = 'console.log("bundled server");\n';
    await writeFile(serverBundle, serverBytes);
    await writeFile(restoreBundle, 'console.log("different restore script");\n');

    const expected = createHash('sha256').update(serverBytes).digest('hex');
    expect(compatibilityFingerprint(serverBundle)).toBe(expected);
    expect(serverCompatibilityFingerprint(restoreBundle)).toBe(expected);
  });
});
