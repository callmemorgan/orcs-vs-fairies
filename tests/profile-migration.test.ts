import { readFileSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';
import { describe, expect, it } from 'vitest';
import { campaignArmy, campaignProgress, campaignRulesCompatibility, checkpointCampaignMission, chooseCampaignBranch, completeCampaignMission, createCampaignProfile, decodeCampaignProfile, prepareCampaignMission, refreshSoldier, verifyCanonicalCampaignVictory, type CampaignProfile } from '../src/core/campaign';
import { checkpointConquestBattle, completeConquestBattle, conquestRulesCompatibility, createConquestProfile, decodeConquestProfile, prepareConquestBattle, waitConquestTurn } from '../src/core/conquest';
import type { ConquestProfile } from '../src/core/conquest-types';
import { migrateCampaignProfile, migrateConquestProfile } from '../src/core/profile-migration';
import { earlierRules, laterRules } from '../src/core/rules-order';
import { SaveRepository, decodeSessionFile } from '../src/core/session-storage';
import { stepScenario } from '../src/core/scenarios';
import { SIMULATION_REVISION } from '../src/core/versions';
import { solveMission } from '../scripts/scenarios/mission-strategy';
import { solveConquest, steerConquest } from '../scripts/scenarios/conquest-strategy';

/** Profiles that the released game wrote under each revision. See their provenance file. */
const REVISIONS = ['4.0.2', '4.1.0', '4.2.0', '4.3.0'] as const;
const OLDER = REVISIONS.filter(revision => earlierRules(revision));
const real = <T>(revision: string, name: string): T => JSON.parse(gunzipSync(readFileSync(new URL(`./fixtures/rules-revisions/${revision}/${name}.json.gz`, import.meta.url))).toString());
const save3 = <T>(name: string): T => JSON.parse(readFileSync(new URL(`./fixtures/scenario-save3-3.2/${name}.json`, import.meta.url), 'utf8'));
const roster = (army: ReturnType<typeof campaignArmy>) => army.map(({ entity, label, artifacts }) => ({ id: entity.id, role: entity.role, label, veteran: entity.veteran?.rank, promotions: entity.veteran?.promotions, equipment: entity.equipment, artifacts }));

const upgradeCampaign = (input: unknown) => {
  const decoded = decodeCampaignProfile(input), before = JSON.stringify(decoded), migration = migrateCampaignProfile(decoded)!;
  expect(JSON.stringify(decoded)).toBe(before);
  expect(migrateCampaignProfile(decodeCampaignProfile(input))).toEqual(migration);
  return { decoded, ...migration };
};
const upgradeConquest = (input: unknown) => {
  const decoded = decodeConquestProfile(input), before = JSON.stringify(decoded), migration = migrateConquestProfile(decoded)!;
  expect(JSON.stringify(decoded)).toBe(before);
  expect(migrateConquestProfile(decodeConquestProfile(input))).toEqual(migration);
  return { decoded, ...migration };
};

describe('rules order', () => {
  it('compares revisions by number and treats missing ones as the oldest', () => {
    expect(earlierRules('4.2.0', '4.10.0')).toBe(true); expect(earlierRules('4.10.0', '4.2.0')).toBe(false);
    expect(earlierRules('4.2.0', '4.2.0')).toBe(false); expect(earlierRules(undefined)).toBe(true);
    expect(laterRules(SIMULATION_REVISION)).toBe(false); expect(laterRules('999.0.0')).toBe(true); expect(laterRules(undefined)).toBe(false);
  });
});

describe.each(OLDER)('campaigns from rules %s', revision => {
  it('keeps the chapters, route and army, and starts the unfinished battle again', () => {
    const raw = real<CampaignProfile>(revision, 'campaign-active'), { decoded, profile, from, restarted } = upgradeCampaign(raw);
    expect({ from, restarted }).toEqual({ from: revision, restarted: true });
    expect(profile.history).toEqual(raw.history); expect(profile.choiceId).toBe(raw.choiceId); expect(profile.id).toBe(raw.id);
    expect(profile.carried).toEqual({ chapters: 2 });
    expect(roster(campaignArmy(profile))).toEqual(roster(campaignArmy(decoded)));
    expect(campaignArmy(profile).some(soldier => soldier.entity.veteran!.rank > 0)).toBe(true);
    expect(profile.active!.missionId).toBe(raw.active!.missionId);
    expect(profile.active!.deployedIds).toEqual(raw.active!.deployedIds);
    expect(profile.active!.recording).toMatchObject({ commands: [], finalTick: 0, simulationRevision: SIMULATION_REVISION });
    expect(campaignRulesCompatibility(profile)).toMatchObject({ compatible: true, reason: null });
    expect(decodeCampaignProfile(JSON.stringify(profile))).toEqual(profile);
    expect(migrateCampaignProfile(profile)).toBeNull();
  });

  it('plays the rest of the campaign under the current rules, and still checks it', () => {
    let { profile } = upgradeCampaign(real(revision, 'campaign-between'));
    profile = chooseCampaignBranch(profile, 'bridge');
    while (profile.history.length < 4) {
      const run = prepareCampaignMission(profile);
      solveMission(run.session); expect(run.session.runtime.outcome).toBe('won');
      profile = decodeCampaignProfile(JSON.stringify(completeCampaignMission(run.profile, run.session, run.recorder.archive())));
      run.recorder.destroy();
    }
    expect(campaignProgress(profile)).toMatchObject({ finished: true, chapter: 4 });
    expect(profile.history.map(result => (result.recording as { simulationRevision: string }).simulationRevision)).toEqual([revision, revision, SIMULATION_REVISION, SIMULATION_REVISION]);
    expect(() => verifyCanonicalCampaignVictory(profile, profile.history[3].missionId)).toThrow('earlier rules');
    const altered = structuredClone(profile); altered.history[3].checkpoint.game.state.players[0].wood++;
    expect(() => decodeCampaignProfile(altered)).toThrow();
    const army = structuredClone(profile); army.history[2].deployedIds.pop();
    expect(() => decodeCampaignProfile(army)).toThrow('altered detachment');
  }, 60_000);

  it('keeps a finished campaign finished, and a first battle eligible for its reward', () => {
    const finished = upgradeCampaign(real(revision, 'campaign-finished')).profile;
    expect(campaignProgress(finished)).toMatchObject({ finished: true, chapter: 4 }); expect(campaignProgress(finished).readOnlyReason).toBeUndefined();
    expect(() => verifyCanonicalCampaignVictory(finished, finished.history[3].missionId)).toThrow('cannot replay');
    const first = upgradeCampaign(real(revision, 'campaign-first-battle')).profile;
    expect(first.carried).toBeUndefined(); expect(first.active!.missionId).toBe('orcs-1');
  });

  it('rejects changed chapters and false claims about their rules', () => {
    const { profile } = upgradeCampaign(real(revision, 'campaign-active'));
    for (const change of [
      (p: CampaignProfile) => { p.carried!.chapters = 3; }, (p: CampaignProfile) => { p.carried!.chapters = 0; },
      (p: CampaignProfile) => { (p.carried as unknown as Record<string, unknown>).extra = 1; },
      (p: CampaignProfile) => { p.history[0].checkpoint.game.state.players[0].wood++; },
      (p: CampaignProfile) => { p.history[0].deployedIds = [p.history[0].recording.initial.game.state.entities.find(e => e.side === 0 && e.kind === 'unit')!.id]; },
      (p: CampaignProfile) => { p.history[0].recording.simulationRevision = SIMULATION_REVISION; },
      (p: CampaignProfile) => { p.history[0].resultId = p.history[1].resultId; },
    ]) { const copy = structuredClone(profile); change(copy); expect(() => decodeCampaignProfile(copy), change.toString()).toThrow(); }
    const unmarked = structuredClone(profile); delete unmarked.carried;
    expect(campaignRulesCompatibility(decodeCampaignProfile(unmarked)).compatible).toBe(false);
    expect(migrateCampaignProfile(unmarked)).toBeNull();
  });
});

describe.each(OLDER)('realms from rules %s', revision => {
  it('keeps land, treasury, treaties and army, and plays on', () => {
    const raw = real<ConquestProfile>(revision, 'conquest-active'), { profile, restarted } = upgradeConquest(raw);
    expect(restarted).toBe(true); expect(profile.regions.quarry.owner).toBe('orcs');
    for (const key of ['turn', 'treasury', 'regions', 'relations', 'history'] as const) expect(profile[key]).toEqual(raw[key]);
    expect(roster(profile.army)).toEqual(roster(raw.army));
    expect(profile.active).toMatchObject({ regionId: raw.active!.regionId, mode: raw.active!.mode, deployedIds: raw.active!.deployedIds, recording: { commands: [], finalTick: 0 } });
    expect(decodeConquestProfile(JSON.stringify(profile))).toEqual(profile); expect(migrateConquestProfile(profile)).toBeNull();

    const run = prepareConquestBattle(profile, profile.active!.regionId, profile.active!.mode);
    solveConquest(run.session); expect(run.session.runtime.outcome).not.toBe('playing');
    let next = completeConquestBattle(run.profile, run.session, run.recorder.archive()); run.recorder.destroy();
    next = waitConquestTurn(decodeConquestProfile(JSON.stringify(next)));
    expect(next.turn).toBe(raw.turn + 2); expect(conquestRulesCompatibility(next).compatible).toBe(true);
    expect(decodeConquestProfile(JSON.stringify(next))).toEqual(next);
    const richer = structuredClone(next); richer.treasury.wood += 500;
    expect(() => decodeConquestProfile(richer)).toThrow('disagree');
  });

  it('rejects land, turns and alliances without a recorded decision', () => {
    const { profile } = upgradeConquest(real(revision, 'conquest-between'));
    for (const change of [
      (p: ConquestProfile) => { p.regions.grove.owner = 'orcs'; p.carried!.regions.grove.owner = 'orcs'; },
      (p: ConquestProfile) => { p.relations.fairies.alliance = true; p.carried!.relations.fairies.alliance = true; },
      (p: ConquestProfile) => { p.carried!.turn++; }, (p: ConquestProfile) => { p.carried!.decisions--; },
      (p: ConquestProfile) => { p.carried!.army.push(structuredClone(p.carried!.army[0])); },
      (p: ConquestProfile) => { p.carried!.treasury.ore = -1; },
    ]) { const copy = structuredClone(profile); change(copy); expect(() => decodeConquestProfile(copy), change.toString()).toThrow(); }
  });

  it('opens the save lists that hold them', () => {
    const file = real(revision, 'conquest-between-session'), campaign = real(revision, 'campaign-active-session');
    const slot = (id: string, file: unknown) => ({ id, name: id, updatedAt: '2026-12-23T10:00:00.000Z', autosave: id.startsWith('autosave'), time: 0, faction: 'orcs', opponent: 'orcs', file });
    const store = JSON.stringify({ version: 1, slots: [slot('autosave', file), slot('slot-1', campaign)] });
    expect(new SaveRepository({ getItem: () => store, setItem: () => {}, removeItem: () => {} }).list()).toHaveLength(2);
    const other = structuredClone(file) as { game: { state: { tick: number } } }; other.game.state.tick++;
    expect(() => decodeSessionFile(other)).toThrow();
  });
});

describe('profiles from before revisions were recorded', () => {
  it.each(['campaign-active', 'campaign-completed'])('carries on %s', name => {
    const raw = save3<CampaignProfile>(name), { profile, from, restarted } = upgradeCampaign(raw);
    expect(from).toBeUndefined(); expect(restarted).toBe(!!raw.active); expect(profile.history).toEqual(raw.history);
    expect(decodeCampaignProfile(JSON.stringify(profile))).toEqual(profile);
    const run = prepareCampaignMission(profile); stepScenario(run.session);
    expect(checkpointCampaignMission(run.profile, run.session, run.recorder).active!.recording.finalTick).toBe(1); run.recorder.destroy();
  });
  it.each(['conquest-active', 'conquest-completed'])('carries on %s', name => {
    const raw = save3<ConquestProfile>(name), { profile } = upgradeConquest(raw);
    expect(profile.regions).toEqual(raw.regions); expect(profile.treasury).toEqual(raw.treasury); expect(profile.history).toEqual(raw.history);
    expect(decodeConquestProfile(JSON.stringify(profile))).toEqual(profile);
  });
});

describe('several updates in a row', () => {
  /** Relabels a profile as if a still newer game had just been released, without changing the build. */
  const age = <T>(profile: T): T => JSON.parse(JSON.stringify(profile).replaceAll(`"simulationRevision":"${SIMULATION_REVISION}"`, '"simulationRevision":"4.1.9"'));

  it('leaves profiles from a newer game alone', () => {
    const campaign = { ...createCampaignProfile('campaign-orcs', 'from-tomorrow'), simulationRevision: '999.0.0' }, realm = { ...createConquestProfile('orcs', 'from-tomorrow'), simulationRevision: '999.0.0' };
    expect(migrateCampaignProfile(decodeCampaignProfile(campaign))).toBeNull(); expect(migrateConquestProfile(decodeConquestProfile(realm))).toBeNull();
    expect(campaignRulesCompatibility(campaign).reason).toContain('newer'); expect(conquestRulesCompatibility(realm).reason).toContain('Reload');
  });

  it('moves the starting point forward each time', () => {
    const between = upgradeConquest(real('4.0.2', 'conquest-between')).profile;
    const run = prepareConquestBattle(between, 'crossroads');
    for (let tick = 0; tick < 20; tick++) { steerConquest(run.session); stepScenario(run.session); }
    const active = checkpointConquestBattle(run.profile, run.session, run.recorder);
    solveConquest(run.session);
    const won = waitConquestTurn(completeConquestBattle(active, run.session, run.recorder.archive())); run.recorder.destroy();
    const aged = age(won); aged.active = null;
    const second = migrateConquestProfile(aged)!.profile;
    expect(second.carried!.decisions).toBe(won.history.length); expect(second.regions).toEqual(won.regions); expect(second.treasury).toEqual(won.treasury);
    expect(migrateConquestProfile(second)).toBeNull();
  });
});

describe('troops from earlier rules', () => {
  it('take the health of their kind now, and keep their share of it, rank and equipment', () => {
    const soldier = campaignArmy(createCampaignWithArmy())[0], before = structuredClone(soldier);
    expect(refreshSoldier('orcs', soldier)).toEqual(before);
    const weak = structuredClone(soldier); weak.entity.maxHp /= 2; weak.entity.hp = weak.entity.maxHp / 2;
    const fresh = refreshSoldier('orcs', weak).entity;
    expect(fresh.maxHp).toBe(before.entity.maxHp); expect(fresh.hp).toBe(before.entity.maxHp / 2); expect(fresh.veteran).toEqual(before.entity.veteran);
    const shielded = structuredClone(soldier); shielded.entity.maxShield = 40; shielded.entity.shield = 10;
    expect(refreshSoldier('orcs', shielded).entity.maxShield).toBeUndefined();
  });
  const createCampaignWithArmy = () => migrateCampaignProfile(decodeCampaignProfile(real('4.0.2', 'campaign-between')))!.profile;
});
