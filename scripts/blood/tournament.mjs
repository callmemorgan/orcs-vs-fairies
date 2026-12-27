// Local runner for trusted executables listed in a tournament configuration.
// Only the referee talks to Blood. Agents receive just their own observation
// and receipts. The dashboard file is data only, with no command lines.
import { spawn, execFileSync } from 'node:child_process';
import { parseArgs } from 'node:util';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { resolve, join } from 'node:path';
import { deepStrictEqual, ok } from 'node:assert';

const {values} = parseArgs({options:{
  config:{type:'string',default:'scripts/tournaments/smoke.json'},
  out:{type:'string',default:'work/competition-'+Date.now()},
  exe:{type:'string',default:'work/ovf'},
}});
const exe = resolve(values.exe);
const config = JSON.parse(await readFile(values.config,'utf8'));
const { agents, seeds, bothSeats, decisionTicks, maxSeconds, responseTimeoutMs, maxCommandsPerTurn } = config;
const numbers = (v,lo,hi) => Number.isInteger(v) && v>=lo && v<=hi;
const factions = ['orcs','fairies','dwarves','undead','tideborn','automata'];
const capital = id => id[0].toUpperCase()+id.slice(1);
const width = {small:36,medium:48,large:64,huge:88}[config.mapSize];
ok(config.version===1 && typeof config.name==='string' && config.name.length<=100 && width && typeof bothSeats==='boolean','Invalid tournament format.');
ok(numbers(agents?.length,2,16) && new Set(agents.map(a=>a.id)).size===agents.length,'Use 2–16 agents with distinct ids.');
for (const agent of agents) {
  ok(typeof agent.name==='string' && agent.name.length && agent.name.length<=48 && factions.includes(agent.faction),'Invalid name or faction.');
  ok(Array.isArray(agent.command) && agent.command.length && agent.command.every(arg=>typeof arg==='string'),'Supply each command as a list.');
}
ok(Array.isArray(seeds) && seeds.length && seeds.every(seed=>numbers(seed,0,4294967295)),'Invalid map seeds.');
ok(numbers(maxSeconds,1,3600) && numbers(decisionTicks,1,1200) && numbers(responseTimeoutMs,1,60000)
    && numbers(maxCommandsPerTurn,1,100),'Invalid time or command limits.');
const schedule = [];
for (const seed of seeds) for (let a=0;a<agents.length;a++) for (let b=a+1;b<agents.length;b++) {
  schedule.push({ seed, seats:[a,b] });
  if (bothSeats) schedule.push({ seed, seats:[b,a] });
}
ok(schedule.length<=512,'Use at most 512 games in one tournament.');
const out = resolve(values.out);
await mkdir(resolve(out,'..'),{recursive:true});
await mkdir(out);

const children = new Set();
function stop() { for (const proc of children) proc.kill('SIGKILL'); }
process.on('exit',stop);
for (const signal of ['SIGTERM','SIGINT']) process.once(signal,()=>{stop();process.exit(1);});

class Participant {
  constructor(command,limit) {
    this.limit = limit;
    const [exe,...args] = command;
    this.child = spawn(exe,args,{stdio:['pipe','pipe','pipe']});
    children.add(this.child);
    this.child.stderr.resume();
    this.child.stdin.on('error',()=>this.fail('Could not deliver observation.'));
    this.child.on('error',e=>this.fail(e.message));
    this.child.on('close',()=>{ children.delete(this.child); this.fail('Agent stopped.'); });
    this.child.stdout.setEncoding('utf8');
    this.child.stdout.on('data',chunk=>{
      if (!this.waiting || this.failed) return this.fail('Unexpected extra output.');
      this.text+=chunk;
      if (this.text.length>this.limit) return this.fail('Response too long.');
      if (!this.text.includes('\n')) return;
      try {
        const data = JSON.parse(this.text);
        const answer = this.waiting;
        this.waiting = undefined;
        clearTimeout(this.timer);
        answer.resolve(data);
      } catch { this.fail('Invalid JSON response.'); }
    });
  }
  fail(message) {
    this.failed ??= message;
    clearTimeout(this.timer);
    this.waiting?.reject(new Error(this.failed));
    this.waiting = undefined;
  }
  request(message,timeout=15000) {
    return new Promise((resolve,reject)=>{
      if (this.failed) { reject(new Error(this.failed)); return; }
      this.text = '';
      this.waiting = {resolve,reject};
      this.timer = setTimeout(()=>this.fail('Response timed out.'),timeout);
      this.child.stdin.write(JSON.stringify(message)+'\n');
    });
  }
  close() { clearTimeout(this.timer); this.child.stdin.end(); this.child.kill('SIGKILL'); }
}

async function match({seed,seats},index) {
  const referee = new Participant([exe,'--referee'], 9*1024*1024);
  const players = seats.map(i=>new Participant(agents[i].command,131072));
  const stats = seats.map(()=>({accepted:0,rejected:0,receipts:[],fault:''}));
  async function ask(op,data={}) {
    const result = await referee.request({op,...data});
    if (!result.ok) throw new Error(result.error);
    return result.result;
  }
  const setup = {
    seed, width, age:config.startingAge ?? 1, resources:config.startingResources,
    seats:seats.map((i,team)=>({faction:capital(agents[i].faction),team,control:'External'})),
  };
  let requestId=0;
  try {
    let status = await ask('begin',{config:setup});
    const limit = maxSeconds*20;
    while (!status.finished && status.tick < limit) {
      const views = [await ask('view',{side:0}),await ask('view',{side:1})];
      const answers = await Promise.all(views.map(async (observation,side)=>{
        const turn = {protocol:'orcs-vs-fairies/tournament-agent', version:1, type:'turn',
          requestId:++requestId, observation, receipts:stats[side].receipts};
        stats[side].receipts = [];
        try {
          const data = await players[side].request(turn,responseTimeoutMs);
          if (data?.requestId!==turn.requestId || !Array.isArray(data.commands) || data.commands.length>maxCommandsPerTurn)
            throw new Error('Invalid decision or too many commands.');
          return data.commands;
        } catch (error) {
          stats[side].fault = error.message.slice(0,160);
          return [{type:'surrender'}];
        }
      }));
      for (const [side,commands] of answers.entries()) {
        for (const command of commands) {
          const accepted = await ask('order',{side,command});
          stats[side][accepted?'accepted':'rejected']++;
          stats[side].receipts.push({command,accepted});
        }
      }
      status = await ask('step',{ticks:Math.min(decisionTicks,limit-status.tick)});
    }
    const report = await ask('report');
    const recording = await ask('save');
    const path = join(out,'game-'+(index+1)+'.json');
    await writeFile(path,JSON.stringify(recording),{flag:'wx'});
    const replayed = JSON.parse(execFileSync(exe,['--replay',path],{encoding:'utf8'}));
    deepStrictEqual(replayed, report, 'Recording did not reconstruct the result.');
    const state = stats.every(s=>s.fault) ? 'double forfeit' : stats.some(s=>s.fault) ? 'forfeit'
      : !status.finished ? 'time limit' : status.draw ? 'draw' : 'battle';
    const winner = state==='double forfeit' ? null : report.winner;
    console.log('Game',index+1, seats.map(i=>agents[i].name).join(' vs '), state,
      winner==null?'':agents[seats[winner]].name+' wins', 'at tick',report.tick, '· replay verified');
    return {seats,state,winner,recording,stats:stats.map(({receipts,...summary})=>summary)};
  } finally { for (const proc of [referee,...players]) proc.close(); }
}
const records=[];
for (const [index,game] of schedule.entries()) records.push(await match(game,index));
// Partition large competitions into independently openable dashboard files.
let batch = [], size = 0, part = 1;
async function saveBatch() {
  const path = join(out,part===1?'tournament.json':'tournament-'+part+'.json');
  await writeFile(path,JSON.stringify({format:'ovf-blood-tournament',version:1,name:config.name,
    participants:agents.map(agent=>({name:agent.name,faction:capital(agent.faction)})),games:batch}),{flag:'wx'});
  console.log('Open this dashboard in Blood',path);
  part++; batch=[]; size=0;
}
for (const item of records) {
  const bytes = Buffer.byteLength(JSON.stringify(item));
  if (size+bytes>8000000 && batch.length) await saveBatch();
  batch.push(item); size+=bytes;
}
if (batch.length) await saveBatch();
