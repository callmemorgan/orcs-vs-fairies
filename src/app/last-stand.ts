import { soundscape } from '../audio/soundscape';
import type { StandState } from '../core/last-stand';
import { createStand, dailyStand, dayOf, type StandSetup } from '../core/last-stand-match';
import { FACTIONS } from '../core/content';
import type { BuiltinFactionId, GameState } from '../core/types';
import { mountLastStandHud } from '../ui/LastStandHud';
import { mountLastStandMenu } from '../ui/LastStandMenu';
import { matchDuration } from '../ui/MatchResult';
import { standTitle, waves } from '../ui/stand-text';
import { errorText, type App } from './app';
import { loadedEngine } from './engine';
import { StandRecords } from './last-stand-records';

export interface StandOutcome { title: string; eyebrow: string; description: string; again: string }

const storage = () => { try { return window.localStorage; } catch { return null; } };
const randomSeed = () => Math.floor(Math.random() * 1_000_000);

/** Starts Last Stands, shows their waves, sounds their horns and keeps the best results. */
export class LastStand {
  private readonly records = new StandRecords(storage());
  private readonly hud: ReturnType<typeof mountLastStandHud>;
  private readonly menu: ReturnType<typeof mountLastStandMenu>;
  private readonly outcomes = new WeakMap<GameState, StandOutcome>();
  private heard?: { state: GameState; wave: number; held: number; phase: StandState['phase']; boons: number; warned: boolean };

  constructor(private readonly app: App) {
    const { root, match, modals, shell } = app;
    this.hud = mountLastStandHud(root, {
      state: () => match.state ?? undefined,
      side: () => match.side,
      canCommand: () => !!match.scene?.canIssueCommands && !modals.active,
      command: command => match.dispatch(match.side, command),
      center: (x, y) => match.scene?.centerOn(x, y),
      onScreen: (x, y) => {
        const view = match.scene?.cameras?.main, engine = loadedEngine();
        if (!view || !engine) return undefined;
        const at = engine.runtime.project(x, y);
        return { x: (at.x - view.worldView.x) * view.zoom / match.density, y: (at.y - view.worldView.y) * view.zoom / match.density };
      },
      bounds: () => shell.battlefieldBounds(),
    });
    this.menu = mountLastStandMenu(root, {
      today: () => dailyStand(dayOf(new Date())),
      best: (faction, battlefield, allied) => this.records.best(faction, battlefield, allied),
      bestToday: day => this.records.daily(day),
      start: setup => this.start(setup),
      onVisibility: open => modals.set('last-stand', open),
    });
  }

  openMenu() { this.menu.open(this.app.menu.faction, this.app.menu.opponent as BuiltinFactionId); }

  start(setup: Omit<StandSetup, 'seed'> & { seed?: number }): boolean {
    const { app } = this;
    try {
      const state = createStand({ ...setup, seed: setup.seed ?? randomSeed() });
      app.campaign.clear();
      app.match.supersede();
      app.launcher.launch({ state });
      return true;
    } catch (error) {
      console.error('Could not start the stand', error);
      app.shell.notice(errorText(error, 'Could not start the stand.'));
      return false;
    }
  }

  /** The same banner and land, on new ground. A daily stand is the same battle again. */
  again(state: GameState): (() => void) | undefined {
    const setup = this.setupOf(state);
    return setup && (() => { this.start(setup.daily ? { ...setup, seed: state.seed } : setup); });
  }
  private setupOf(state: GameState): Omit<StandSetup, 'seed'> | undefined {
    const { stand } = state.rules ?? {}, factions = state.players.map(player => player.faction);
    if (!stand || !factions.every(faction => Object.hasOwn(FACTIONS, faction))) return undefined;
    const [faction, ...others] = factions as BuiltinFactionId[], raiders = others.pop()!;
    return { faction, raiders, ...(others.length ? { ally: others[0] } : {}), ...stand };
  }

  /** What the result card says, once the stronghold has fallen. */
  outcome(): StandOutcome | undefined {
    const { state, scene, recorder } = this.app.match, stand = state?.objectives.stand;
    if (!state || !stand || stand.phase !== 'fallen') return undefined;
    const known = this.outcomes.get(state);
    if (known) return known;
    const setup = this.setupOf(state), played = !!scene && !scene.readOnly && !!recorder && state.controllers[0] === 'human';
    const added = played && setup ? this.records.add({ waves: stand.held, seconds: state.time }, { faction: setup.faction, battlefield: setup.battlefield, allied: !!setup.ally, daily: setup.daily, day: dayOf(new Date()) }) : undefined;
    const held = `Your stronghold stood for ${matchDuration(state.time)} and beat ${waves(stand.held)}. ${stand.slain} raiders fell before its gates.`;
    const record = !added ? '' : added.best ? added.previous ? ` A new best${setup?.daily ? ' for today' : ''}, up from ${waves(added.previous.waves)} in ${matchDuration(added.previous.seconds)}.` : ' That is the mark to beat.' : ` Your best${setup?.daily ? ' today' : ''} is ${waves(added.previous!.waves)} in ${matchDuration(added.previous!.seconds)}.`;
    const outcome = { title: `${waves(stand.held)} beaten`, eyebrow: (standTitle(state.rules) || 'Last Stand').toUpperCase(), description: held + record, again: 'Again' };
    this.outcomes.set(state, outcome);
    return outcome;
  }

  update() {
    const { state, scene } = this.app.match;
    this.hud.update(!!scene && !scene.photoMode);
    if (state) this.listen(state);
  }

  /** Horns for the waves, from the effects that the soundscape already has. */
  private listen(state: GameState) {
    const stand = state.objectives?.stand;
    if (!stand) { this.heard = undefined; return; }
    const { wave, held, phase, boons } = stand, before = this.heard?.state === state ? this.heard : undefined;
    const warned = phase === 'prepare' && stand.nextTick - state.tick <= 200;
    this.heard = { state, wave, held, phase, boons: boons.length, warned };
    // A jump in a replay is not news.
    if (!before || wave < before.wave || wave > before.wave + 1 || document.hidden) return;
    if (wave > before.wave) { soundscape.play('horn'); if (stand.leader !== null) soundscape.play('curse'); }
    else if (held > before.held) soundscape.play('learned');
    else if (boons.length > before.boons) soundscape.play('finished');
    else if (warned && !before.warned) soundscape.play('alert', { volume: .5 });
  }
}
