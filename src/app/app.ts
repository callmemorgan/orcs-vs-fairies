import type { ControlProfiles } from '../game/Controls';
import type { mountCosmeticTools } from '../ui/CosmeticTools';
import type { HudCallbacks, mountHud } from '../ui/Hud';
import type { mountObjectivePanel } from '../ui/ObjectivePanel';
import type { ScenarioCampaignHost } from '../ui/ScenarioCampaignHost';
import type { mountSeedField } from '../ui/SeedField';
import type { mountSessionTools } from '../ui/SessionTools';
import type { StartMenu } from '../ui/StartMenu';
import type { ActiveMatch } from './active-match';
import type { BattlePanels } from './battle-panels';
import type { BattleReports } from './battle-reports';
import type { Benchmark } from './benchmark';
import type { CosmeticLoadouts } from './cosmetic-loadouts';
import type { LastStand } from './last-stand';
import type { Launcher } from './launcher';
import type { Modals } from './modals';
import type { OnlineMatch } from './online-match';
import type { PackageBadge } from './package-badge';
import type { PhotoControls } from './photo-controls';
import type { ReplayControl } from './replay-control';
import type { SaveControl } from './save-control';
import type { SkirmishSetup } from './skirmish-setup';
import type { SpectatorCamera } from './spectator-camera';

/**
 * The parts of the running application. `mountApplication` creates them in page order and
 * hands this object to each one. While a part is being created it may only read the parts
 * created before it. Callbacks can read all of them.
 */
export interface App {
  readonly root: HTMLElement;
  readonly menu: StartMenu;
  readonly controls: ControlProfiles;
  readonly seedField: ReturnType<typeof mountSeedField>;
  shell: ReturnType<typeof mountHud>;
  hud: HudCallbacks;
  match: ActiveMatch;
  modals: Modals;
  launcher: Launcher;
  skirmish: SkirmishSetup;
  stand: LastStand;
  replay: ReplayControl;
  reports: BattleReports;
  camera: SpectatorCamera;
  saves: SaveControl;
  online: OnlineMatch;
  loadouts: CosmeticLoadouts;
  benchmark?: Benchmark;
  sessionTools: ReturnType<typeof mountSessionTools>;
  campaign: ScenarioCampaignHost;
  objectives: ReturnType<typeof mountObjectivePanel>;
  cosmetics: ReturnType<typeof mountCosmeticTools>;
  packages: PackageBadge;
  photo: PhotoControls;
  /** Arrives with the engine, so a running match always has it. */
  battlePanels?: BattlePanels;
}

export const errorText = (error: unknown, fallback: string) => error instanceof Error ? error.message : fallback;
