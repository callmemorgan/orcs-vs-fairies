import { campaignRulesCompatibility, createCampaignProfile, prepareCampaignMission, refreshSoldier } from './campaign';
import { conquestRulesCompatibility, createConquestProfile, prepareConquestBattle, validateCarriedStanding } from './conquest';
import { earlierRules } from './rules-order';
import type { CampaignProfile } from './campaign';
import type { ConquestProfile } from './conquest-types';

/*
 * A profile records the rules that its battles ran under, because only those rules can replay them.
 * After an update the finished battles stay in the profile byte for byte, marked as `carried`, and
 * everything after them is played, recorded and checked under the current rules. The server still
 * gives rewards only for campaigns that it can replay from the first chapter.
 *
 * Both functions take a decoded profile, do not change it, and always give the same result.
 */
export interface ProfileMigration<T> {
  profile: T;
  /** The revision the profile comes from. Profiles from before 4.0.0 do not name one. */
  from: string | undefined;
  /** An unfinished battle starts again from its beginning. */
  restarted: boolean;
}

/** Null when the profile needs no update, or comes from a newer game and must wait for one. */
export function migrateCampaignProfile(profile: CampaignProfile): ProfileMigration<CampaignProfile> | null {
  if (campaignRulesCompatibility(profile).compatible || !earlierRules(profile.simulationRevision)) return null;
  let next: CampaignProfile = {
    ...createCampaignProfile(profile.campaignId, profile.id), choiceId: profile.choiceId, revision: profile.revision + 1,
    history: structuredClone(profile.history), ...(profile.history.length ? { carried: { chapters: profile.history.length } } : {}),
  };
  if (profile.active) {
    const run = prepareCampaignMission(next);
    run.recorder.destroy();
    next = run.profile;
  }
  return { profile: next, from: profile.simulationRevision, restarted: !!profile.active };
}

export function migrateConquestProfile(profile: ConquestProfile): ProfileMigration<ConquestProfile> | null {
  if (conquestRulesCompatibility(profile).compatible || !earlierRules(profile.simulationRevision)) return null;
  let next = createConquestProfile(profile.faction, profile.id);
  if (profile.history.length) {
    const { turn, treasury, regions, relations } = structuredClone(profile);
    const army = profile.army.map(soldier => refreshSoldier(profile.faction, soldier));
    validateCarriedStanding(profile, { decisions: profile.history.length, turn, regions, relations });
    next = {
      ...next, turn, treasury, regions, relations, army, history: structuredClone(profile.history),
      carried: structuredClone({ decisions: profile.history.length, turn, treasury, regions, relations, army }),
    };
  }
  if (profile.active) {
    const run = prepareConquestBattle(next, profile.active.regionId, profile.active.mode);
    run.recorder.destroy();
    next = run.profile;
  }
  return { profile: next, from: profile.simulationRevision, restarted: !!profile.active };
}
