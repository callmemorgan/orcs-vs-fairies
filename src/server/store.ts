import { DatabaseSync } from 'node:sqlite';
import { createHash } from 'node:crypto';
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import type { Account, CommandAck, LobbySettings, LobbySeat, PlayerObservation } from '../online/protocol';
import type { GameState, Side, DraftState, MatchConfig as CoreMatchConfig } from '../core/types';
import { saveGame, loadGame } from '../core/saves';
import type { CompetitionEntry } from '../online/competitions';
import { CompetitionStore } from './competitions';
import { CosmeticStore } from './cosmetics';

export interface StoredLobby {
  id:string; hostId:string; revision:number; settings:LobbySettings;
  seats:LobbySeat[]; seed:number; matchId:string|null; draft?:DraftState; draftDeadlineAt?:number;
  ranked?:boolean; dailyDate?:string; rematchId?:string;
}
export interface MatchConfig extends LobbySettings { seed:number; matchConfig?:CoreMatchConfig; competition?:CompetitionEntry; participants?:Array<{side:Side;account:Account}> }
export interface StoredMatch {
  id:string; lobbyId:string; config:MatchConfig; tick:number;
  save:ReturnType<typeof saveGame>; memory:ResourceMemory[]; generation:number[];
  checkpointTick:number; finished:boolean;
  engineHash:string; stateHash:string;
}
export type ResourceMemory=PlayerObservation['resources'];
export interface StoredCommand {
  side:Side; clientSeq:number; payload:string; appliedTick:number; ordinal:number;
  command:unknown; ack:CommandAck;
}
export interface StoredFrame { tick:number; views:PlayerObservation[] }

/** The transaction writes a tick and its receipts together before clients see either. */
export class ServerStore {
  readonly db:DatabaseSync;
  readonly competitions:CompetitionStore;
  readonly cosmetics:CosmeticStore;
  constructor(directory:string,readonly engineHash:string){
    mkdirSync(directory,{recursive:true});this.db=new DatabaseSync(join(directory,'server.sqlite'));
    this.db.exec(`PRAGMA journal_mode=WAL; PRAGMA foreign_keys=ON; PRAGMA busy_timeout=5000;
      CREATE TABLE IF NOT EXISTS users(id TEXT PRIMARY KEY,username TEXT NOT NULL UNIQUE COLLATE NOCASE,password TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS sessions(token TEXT PRIMARY KEY,user_id TEXT NOT NULL REFERENCES users(id),expires INTEGER NOT NULL);
      CREATE TABLE IF NOT EXISTS lobbies(id TEXT PRIMARY KEY,data TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS matches(id TEXT PRIMARY KEY,lobby_id TEXT NOT NULL,config TEXT NOT NULL,tick INTEGER NOT NULL,checkpoint_tick INTEGER NOT NULL,checkpoint TEXT NOT NULL,memory TEXT NOT NULL,generation TEXT NOT NULL,finished INTEGER NOT NULL DEFAULT 0);
      CREATE TABLE IF NOT EXISTS commands(match_id TEXT NOT NULL REFERENCES matches(id),side INTEGER NOT NULL,client_seq INTEGER NOT NULL,payload TEXT NOT NULL,tick INTEGER NOT NULL,ordinal INTEGER NOT NULL,command TEXT NOT NULL,ack TEXT NOT NULL,PRIMARY KEY(match_id,side,client_seq));
      CREATE INDEX IF NOT EXISTS command_ticks ON commands(match_id,tick,ordinal);
      CREATE TABLE IF NOT EXISTS frames(match_id TEXT NOT NULL REFERENCES matches(id),tick INTEGER NOT NULL,views TEXT NOT NULL,PRIMARY KEY(match_id,tick));`);
    const columns=new Set(this.db.prepare('PRAGMA table_info(matches)').all().map(row=>row.name));
    if(!columns.has('engine_hash'))this.db.exec("ALTER TABLE matches ADD COLUMN engine_hash TEXT NOT NULL DEFAULT ''");
    if(!columns.has('state_hash'))this.db.exec("ALTER TABLE matches ADD COLUMN state_hash TEXT NOT NULL DEFAULT ''");
    this.competitions=new CompetitionStore(this.db);
    this.cosmetics=new CosmeticStore(this.db);
  }
  userByName(username:string):({id:string;username:string;password:string})|undefined {
    return this.db.prepare('SELECT id,username,password FROM users WHERE username=? COLLATE NOCASE').get(username) as {id:string;username:string;password:string}|undefined;
  }
  addUser(account:Account,password:string){this.db.prepare('INSERT INTO users(id,username,password) VALUES(?,?,?)').run(account.id,account.username,password);}
  session(token:string,now:number):Account|undefined {
    return this.db.prepare('SELECT users.id,users.username FROM sessions JOIN users ON users.id=sessions.user_id WHERE sessions.token=? AND expires>?').get(token,now) as Account|undefined;
  }
  addSession(token:string,userId:string,expires:number){this.db.prepare('INSERT INTO sessions(token,user_id,expires) VALUES(?,?,?)').run(token,userId,expires);}
  deleteSession(token:string){this.db.prepare('DELETE FROM sessions WHERE token=?').run(token);}
  pruneSessions(now:number){this.db.prepare('DELETE FROM sessions WHERE expires<=?').run(now);}
  deleteLobby(id:string){this.db.prepare('DELETE FROM lobbies WHERE id=?').run(id);}
  /** Frames exist for delayed spectators. The final one still shows the result. */
  dropFrames(matchId:string,beforeTick:number){this.db.prepare('DELETE FROM frames WHERE match_id=? AND tick<?').run(matchId,beforeTick);}
  saveLobby(lobby:StoredLobby){this.db.prepare('INSERT INTO lobbies(id,data) VALUES(?,?) ON CONFLICT(id) DO UPDATE SET data=excluded.data').run(lobby.id,JSON.stringify(lobby));}
  lobbies():StoredLobby[]{return this.db.prepare('SELECT data FROM lobbies').all().map(row=>JSON.parse(row.data as string) as StoredLobby);}
  addMatch(id:string,lobbyId:string,config:MatchConfig,state:GameState,memory:ResourceMemory[],generation:number[]){
    this.db.prepare('INSERT INTO matches(id,lobby_id,config,tick,checkpoint_tick,checkpoint,memory,generation,engine_hash,state_hash) VALUES(?,?,?,?,?,?,?,?,?,?)').run(id,lobbyId,JSON.stringify(config),state.tick,state.tick,JSON.stringify(saveGame(state)),JSON.stringify(memory),JSON.stringify(generation),this.engineHash,this.hashState(state,memory));
  }
  startMatch(lobby:StoredLobby,state:GameState,memory:ResourceMemory[],generation:number[],frame:StoredFrame,matchConfig?:CoreMatchConfig,competition?:CompetitionEntry){
    if(!lobby.matchId)throw new Error('Started lobby requires a match ID.');
    this.db.exec('BEGIN IMMEDIATE');
    try{
      this.addMatch(lobby.matchId,lobby.id,{...lobby.settings,seed:lobby.seed,matchConfig,competition,participants:lobby.seats.flatMap(seat=>seat.account?[{side:seat.side,account:seat.account}]:[])},state,memory,generation);
      this.db.prepare('INSERT INTO frames(match_id,tick,views) VALUES(?,?,?)').run(lobby.matchId,frame.tick,JSON.stringify(frame.views));
      this.saveLobby(lobby);this.db.exec('COMMIT');
    }catch(error){this.db.exec('ROLLBACK');throw error;}
  }
  /** One match at a time, so startup memory does not grow with the number of stored matches. */
  *matches():Generator<StoredMatch>{
    for(const row of this.db.prepare('SELECT * FROM matches').iterate())yield {id:row.id as string,lobbyId:row.lobby_id as string,config:JSON.parse(row.config as string),tick:row.tick as number,checkpointTick:row.checkpoint_tick as number,save:JSON.parse(row.checkpoint as string),memory:JSON.parse(row.memory as string),generation:JSON.parse(row.generation as string),finished:!!row.finished,engineHash:row.engine_hash as string,stateHash:row.state_hash as string};
  }
  commands(matchId:string,afterTick=-1):StoredCommand[]{
    return this.db.prepare('SELECT * FROM commands WHERE match_id=? AND tick>? ORDER BY tick,ordinal').all(matchId,afterTick).map(row=>({side:row.side as Side,clientSeq:row.client_seq as number,payload:row.payload as string,appliedTick:row.tick as number,ordinal:row.ordinal as number,command:JSON.parse(row.command as string),ack:JSON.parse(row.ack as string)}));
  }
  frames(matchId:string,minimumTick:number):StoredFrame[]{return this.db.prepare('SELECT tick,views FROM frames WHERE match_id=? AND tick>=? ORDER BY tick').all(matchId,minimumTick).map(row=>({tick:row.tick as number,views:JSON.parse(row.views as string)}));}
  generation(matchId:string,generation:number[]){this.db.prepare('UPDATE matches SET generation=? WHERE id=?').run(JSON.stringify(generation),matchId);}
  matchConfiguration(matchId:string):MatchConfig|undefined{const row=this.db.prepare('SELECT config FROM matches WHERE id=?').get(matchId);return row?JSON.parse(row.config as string):undefined;}
  commitTick(matchId:string,state:GameState,commands:StoredCommand[],memory:ResourceMemory[]=[],frame?:StoredFrame,checkpoint=false,keepFrameTicks=2400){
    this.db.exec('BEGIN IMMEDIATE');
    try{
      const insert=this.db.prepare('INSERT INTO commands(match_id,side,client_seq,payload,tick,ordinal,command,ack) VALUES(?,?,?,?,?,?,?,?)');
      for(const entry of commands)insert.run(matchId,entry.side,entry.clientSeq,entry.payload,entry.appliedTick,entry.ordinal,JSON.stringify(entry.command),JSON.stringify(entry.ack));
      this.db.prepare('UPDATE matches SET tick=?,finished=? WHERE id=?').run(state.tick,state.winner!==null||state.draw?1:0,matchId);
      // Serializing the state costs more than simulating it. The commands after a checkpoint rebuild the ticks in between.
      if(checkpoint){
        const save=JSON.stringify(saveGame(state)),resources=JSON.stringify(memory);
        this.db.prepare('UPDATE matches SET checkpoint_tick=?,checkpoint=?,memory=?,state_hash=? WHERE id=?').run(state.tick,save,resources,this.hashText(save,resources),matchId);
      }
      if(frame){this.db.prepare('INSERT OR REPLACE INTO frames(match_id,tick,views) VALUES(?,?,?)').run(matchId,frame.tick,JSON.stringify(frame.views));this.db.prepare('DELETE FROM frames WHERE match_id=? AND tick<?').run(matchId,frame.tick-keepFrameTicks);}
      if(state.winner!==null||state.draw){
        const row=this.db.prepare('SELECT config FROM matches WHERE id=?').get(matchId);
        if(!row)throw new Error('Finished match must have a durable configuration.');
        const configuration=JSON.parse(row.config as string) as MatchConfig;
        this.competitions.finish(matchId,configuration.competition,state);
        if(!state.draw)for(const participant of configuration.participants??[]){
          if(state.teams[participant.side]===state.winningTeam)this.cosmetics.awardVerifiedVictory(`hosted:${matchId}`,participant.account.id,state.players[participant.side].faction);
        }
      }
      this.db.exec('COMMIT');
    }catch(error){this.db.exec('ROLLBACK');throw error;}
  }
  restore(match:StoredMatch){return loadGame(match.save);}
  private hashText(save:string,memory:string){return createHash('sha256').update(save).update(memory).digest('hex');}
  hashState(state:GameState,memory:ResourceMemory[]){return this.hashText(JSON.stringify(saveGame(state)),JSON.stringify(memory));}
  /** Checks a checkpoint after loading it, before its later commands are replayed. */
  verifyRecovery(match:StoredMatch,state:GameState,memory:ResourceMemory[]){
    if(match.engineHash!==this.engineHash)throw new Error(`Match ${match.id} requires its original server/simulation build. Preserve the database and run that compatible build.`);
    if(match.stateHash!==this.hashState(state,memory))throw new Error(`Match ${match.id} checkpoint differs from its durable state hash.`);
  }
  close(){this.db.close();}
}
