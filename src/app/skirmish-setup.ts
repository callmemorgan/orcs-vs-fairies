import { ContentLibrary } from '../core/content-registry';
import { createGame, createMatch } from '../core/simulation';
import type { FactionId, GameState, MapSize } from '../core/types';
import type { Biome } from '../core/world-types';
import { mountModLibrary } from '../ui/ModLibrary';
import type { SkirmishOptions } from '../ui/SkirmishOptions';
import { SkirmishRoster } from '../ui/SkirmishRoster';
import { errorText, type App } from './app';

const LIBRARY_KEY = 'ovf-mod-library-v1';

/** The advanced half of the start screen: teams, rules and mods. Turns every choice into a match. */
export class SkirmishSetup {
  readonly library = new ContentLibrary();
  private readonly roster: SkirmishRoster;
  /** Skirmishes from the start screen can be fought again with the same setup. */
  private readonly rematches = new WeakMap<GameState, () => void>();

  /** `host` already holds the computer player's options. */
  constructor(private readonly app: App, host: HTMLElement, private readonly ai: SkirmishOptions, private readonly biome: () => Biome | undefined) {
    const { menu } = app;
    this.roster = new SkirmishRoster(host);
    this.updateRoster();
    menu.onSetupChange(() => this.updateRoster());
    this.restoreLibrary();
    this.roster.setContent(this.library.bundle());
    mountModLibrary(menu.advancedBody, {
      installed: () => this.library.list(),
      install: input => {
        const admitted = this.library.install(input);
        localStorage.setItem(LIBRARY_KEY, JSON.stringify(this.library.list()));
        this.roster.setContent(this.library.bundle());
        return admitted;
      },
      launch: id => { this.start(id as FactionId, menu.opponent, menu.mapSize, menu.seed); },
    });
  }

  /** The land the next match takes place on. */
  get land() { return this.biome(); }
  get opponentAi() { return this.ai.value; }
  /** The installed mods, or null without any. */
  installedContent() { return this.library.list().length ? this.library.bundle() : null; }
  rematch(state: GameState) { return this.rematches.get(state); }

  /** Keeps the team list in step with the quick setup above it. */
  updateRoster() { this.roster.updateDefaults(this.app.menu.faction, this.app.menu.opponent, this.ai.value); }

  /** Returns false, with the reason on screen, when this setup cannot start. */
  start(faction: FactionId, opponent: FactionId, mapSize: MapSize, seed: number): boolean {
    const { app } = this;
    try {
      this.roster.setContent(this.library.bundle());
      const state = app.benchmark?.createGame() ?? this.createState(faction, opponent, mapSize, seed);
      app.campaign.clear();
      app.match.supersede();
      app.seedField.markPlayed();
      this.rematches.set(state, () => this.start(faction, opponent, mapSize, seed));
      app.launcher.launch({ state });
      return true;
    } catch (error) {
      if (this.roster.enabled) app.menu.openAdvanced();
      app.shell.notice(errorText(error, 'Cannot start this skirmish.'));
      return false;
    }
  }

  private createState(faction: FactionId, opponent: FactionId, mapSize: MapSize, seed: number): GameState {
    const modded = faction.includes(':') || opponent.includes(':'), biome = this.biome();
    if (!modded && !this.roster.enabled) return createGame(faction, seed, opponent, { mapSize, biome, ai: [{}, this.ai.value] });
    return createMatch({
      ...(modded || this.library.list().length ? { content: this.library.bundle() } : {}),
      map: { seed, size: mapSize, biome },
      players: this.roster.getPlayers(faction, opponent, this.ai.value),
      rules: this.roster.getRules(),
    });
  }

  private restoreLibrary() {
    try {
      const installed = localStorage.getItem(LIBRARY_KEY);
      if (installed) this.library.restore(JSON.parse(installed));
    } catch (error) {
      console.error('Installed mods could not be restored', error);
    }
  }
}
