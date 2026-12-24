import { writeFileSync, mkdirSync } from 'node:fs';
import { campaignArmy, checkpointCampaignMission, chooseCampaignBranch, completeCampaignMission, createCampaignProfile, prepareCampaignMission } from '../../src/core/campaign';
import { checkpointConquestBattle, completeConquestBattle, createConquestProfile, prepareConquestBattle, proposeConquest, waitConquestTurn } from '../../src/core/conquest';
import { stepScenario } from '../../src/core/scenarios';
import { createSessionFile } from '../../src/core/session-storage';
import { createGame, stepGame, isGameOver } from '../../src/core/simulation';
import { MatchRecorder } from '../../src/core/replays';
import { SIMULATION_REVISION } from '../../src/core/versions';
import { solveMission, steerMission } from './mission-strategy';
import { solveConquest, steerConquest } from './conquest-strategy';
/* Plays a campaign, a realm and a skirmish with the game it is bundled with. capture-rules-profiles.sh runs it inside old releases. */
const out = process.argv[2]; mkdirSync(out, { recursive: true });
if (process.argv[3] !== SIMULATION_REVISION) throw new Error(`This commit has rules ${SIMULATION_REVISION}.`);
const write = (name: string, value: unknown) => { const t = JSON.stringify(value); writeFileSync(`${out}/${name}.json`, t); console.log(SIMULATION_REVISION, name, t.length); };
let p = createCampaignProfile('campaign-orcs', 'veteran-orcs');
for (let i = 0; i < 4; i++) {
  if (i === 2) p = chooseCampaignBranch(p, Object.values((await import('../../src/scenarios/campaigns')).CAMPAIGNS['campaign-orcs'].choice.options)[0].id);
  const run = prepareCampaignMission(p); p = run.profile;
  for (let t = 0; t < 200 && run.session.runtime.outcome === 'playing'; t++) { steerMission(run.session); stepScenario(run.session); }
  const active = checkpointCampaignMission(p, run.session, run.recorder);
  if (i === 0) write('campaign-first-battle', active);
  if (i === 2) { write('campaign-active', active); write('campaign-active-session', createSessionFile(run.session.state, undefined, undefined, { kind: 'campaign', profile: active })); }
  solveMission(run.session); console.log(i, run.session.runtime.outcome, run.session.state.tick);
  if (run.session.runtime.outcome !== 'won') break;
  p = completeCampaignMission(active, run.session, run.recorder.archive()); run.recorder.destroy();
  if (i === 1) write('campaign-between', p);
  if (i === 3) write('campaign-finished', p);
}
console.log('army', campaignArmy(p).map(s => [s.entity.role, s.entity.maxHp, s.entity.veteran?.rank, s.artifacts?.length].join('/')).join(' '));
let c = createConquestProfile('orcs', 'old-realm');
c = proposeConquest(c, { type: 'tribute', faction: 'fairies', amount: 100 });
c = proposeConquest(c, { type: 'truce', faction: 'fairies', turns: 4 });
c = waitConquestTurn(c);
let run = prepareConquestBattle(c, 'quarry'); solveConquest(run.session); console.log('quarry', run.session.runtime.outcome);
c = completeConquestBattle(run.profile, run.session, run.recorder.archive()); run.recorder.destroy();
write('conquest-between', c);
write('conquest-between-session', createSessionFile(run.session.state, undefined, undefined, { kind: 'conquest', profile: c }));
c = waitConquestTurn(c);
const { reachableConquestRegions } = await import('../../src/core/conquest');
console.log(reachableConquestRegions(c).map(r => `${r}:${c.regions[r].owner}`));
const next = reachableConquestRegions(c).find(r => !['orcs', 'fairies'].includes(c.regions[r].owner))!;
run = prepareConquestBattle(c, next);
for (let t = 0; t < 200 && run.session.runtime.outcome === 'playing'; t++) { steerConquest(run.session); stepScenario(run.session); }
write('conquest-active', checkpointConquestBattle(run.profile, run.session, run.recorder));

const state = createGame('orcs', 4127, 'fairies', { mapSize: 'small', controllers: ['ai', 'ai'] }), recorder = new MatchRecorder(state);
for (let i = 0; i < 40000 && !isGameOver(state); i++) stepGame(state, .05);
write('replay', recorder.export()); recorder.dispose();
write('replay-result', { winner: state.winner, draw: state.draw, time: state.time, tick: state.tick });
