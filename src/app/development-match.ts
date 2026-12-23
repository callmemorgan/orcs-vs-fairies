import type { App } from './app';
import { loadEngine, loadManifest } from './engine';

/** `?lab=1`: plays a match ahead without drawing it, then hands it over paused. */
export async function launchDevelopmentMatch({ root, shell, match, campaign, launcher }: App) {
  const token = match.supersede();
  root.inert = true;
  try {
    const [{ parseScenario, prepareTakeover }] = await Promise.all([import('../qa/scenario'), loadEngine(), loadManifest()]);
    const scenario = parseScenario(new URLSearchParams(location.search));
    shell.showGame(scenario.faction);
    const state = await prepareTakeover(scenario, () => new Promise<void>(resolve => requestAnimationFrame(() => resolve())));
    if (!match.isCurrent(token)) return;
    campaign.clear();
    launcher.launch({ state });
    if (match.scene?.state === state) { match.scene.paused = true; match.refreshHud(); }
  } catch (error) {
    console.error('Could not launch development scenario', error);
    if (match.isCurrent(token)) shell.showMenu();
  } finally {
    root.inert = false;
  }
}
