// Thin storage adapter for the optional self-hosted ranked ladder. The room
// supplies the final result and Blood computes the Elo change. A browser
// gets its opaque player cookie only when it uses the ranked feature.
import { DatabaseSync } from 'node:sqlite';
import { randomUUID } from 'node:crypto';

export const monthNow = () => new Date().toISOString().slice(0,7);

export class Standings {
  #db;
  #secure;
  #issued = new Map();
  #hour = 0;

  constructor(path, {secure = false} = {}) {
    this.#secure = secure;
    this.#db = new DatabaseSync(path);
    this.#db.exec(`
      CREATE TABLE IF NOT EXISTS players(id INTEGER PRIMARY KEY, token TEXT NOT NULL UNIQUE);
      CREATE TABLE IF NOT EXISTS rankings(
        month TEXT NOT NULL, id INTEGER NOT NULL REFERENCES players(id), rating INTEGER NOT NULL,
        wins INTEGER NOT NULL, losses INTEGER NOT NULL, draws INTEGER NOT NULL, PRIMARY KEY(month,id)
      );
      CREATE TABLE IF NOT EXISTS decisions(
        game TEXT PRIMARY KEY, month TEXT NOT NULL, first INTEGER NOT NULL, second INTEGER NOT NULL,
        outcome INTEGER NOT NULL CHECK(outcome IN (0,1,2)), delta INTEGER NOT NULL
      );
    `);
  }

  identify(request) {
    const key = request.headers.cookie?.match(/(?:^|;\s*)ovf-blood-player=([a-f0-9-]{36})(?:;|$)/)?.[1];
    return key && this.#db.prepare('SELECT id FROM players WHERE token=?').get(key)?.id;
  }
  // Each new browser stores a row, so cap how fast one address can add them.
  #admit(address) {
    const hour = Math.floor(Date.now() / 3600000);
    if (hour !== this.#hour) { this.#hour = hour; this.#issued.clear(); }
    const count = this.#issued.get(address) ?? 0;
    this.#issued.set(address, count + 1);
    return count < 60;
  }
  #row(id, month) {
    return this.#db.prepare('SELECT id,rating,wins,losses,draws FROM rankings WHERE id=? AND month=?').get(id, month)
      ?? {id,rating:1000,wins:0,losses:0,draws:0};
  }
  table(request, response, address) {
    const now = monthNow();
    const period = new URLSearchParams(request.url.split('?')[1]).get('month') || now;
    const months = this.#db.prepare('SELECT DISTINCT month FROM rankings UNION SELECT ? AS month ORDER BY month').all(now)
      .map(m=>m.month);
    const index = months.indexOf(period);
    if (index < 0) { response.writeHead(404).end(); return; }
    let id = this.identify(request);
    if (!id) {
      if (!this.#admit(address)) { response.writeHead(429).end(); return; }
      const token = randomUUID();
      id = this.#db.prepare('INSERT INTO players(token) VALUES (?)').run(token).lastInsertRowid;
      response.setHeader('Set-Cookie', 'ovf-blood-player=' + token + '; Path=/; HttpOnly; SameSite=Strict; Max-Age=31536000'
        + (this.#secure || request.socket.encrypted ? '; Secure' : ''));
    }
    const player = this.#row(id,period);
    const leaders = this.#db.prepare(`SELECT id,rating,wins,losses,draws FROM rankings
      WHERE month=? ORDER BY rating DESC,wins DESC,id ASC LIMIT 10`).all(period);
    response.writeHead(200, {'Content-Type':'application/json','Cache-Control':'private, no-store'});
    response.end(JSON.stringify({player,leaders,month:period,earlier:months[index-1],later:months[index+1]}));
  }
  record(room) {
    const {match,month,players,game} = room;
    const outcome = game.result();
    if (!month || players.length !== 2 || players[0] === players[1] || ![0,1,2].includes(outcome)) return;
    const db = this.#db;
    db.exec('BEGIN IMMEDIATE');
    try {
      const pair = players.map(id => this.#row(id,month));
      const delta = game.delta(pair[0].rating,pair[1].rating,outcome);
      const receipt = db.prepare('INSERT OR IGNORE INTO decisions VALUES (?,?,?,?,?,?)')
        .run(match, month, ...players, outcome, delta);
      if (receipt.changes) {
        const save = db.prepare('INSERT OR REPLACE INTO rankings VALUES (?,?,?,?,?,?)');
        for (const [side, row] of pair.entries()) {
          save.run(month,row.id,Math.max(0,row.rating+(side ? -delta : delta)),row.wins+Number(side===outcome),
            row.losses+Number(1-side===outcome),row.draws+Number(outcome===2));
        }
      }
      db.exec('COMMIT');
    } catch (error) {
      db.exec('ROLLBACK');
      throw error;
    }
  }
  close() { this.#db.close(); }
}
