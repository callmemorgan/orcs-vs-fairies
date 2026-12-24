import type GameScene from '../game/GameScene';
import { scenarioSessionForState } from '../core/scenarios';
import type { App } from './app';

const REPORT_INTERVAL_MS = 5000;

const cameraOf = ({ cameras: { main } }: GameScene) => ({ x: main.scrollX, y: main.scrollY, zoom: main.zoom, width: main.width, height: main.height });

/**
 * Read-only views of the match for measurements and browser checks: `window.rts` and
 * `window.editorDiagnostics()`. Player actions stay in the interface.
 */
export function installDiagnostics(app: App) {
  const { match, online, packages, replay } = app;
  /** Both views start once the battlefield has a camera. */
  const readyScene = () => match.scene?.cameras?.main ? match.scene : null;

  Object.defineProperty(window, 'rts', { get: () => {
    const scene = readyScene();
    if (!scene) return null;
    const { connection, render } = online;
    return {
      state: scene.state, viewLevel: scene.viewLevel, viewSide: scene.viewSide, readOnly: scene.readOnly, selected: [...scene.selected],
      art: scene.artStatus, cosmetics: scene.cosmeticStatus, fps: match.game?.loop.actualFps, paused: scene.paused, audio: scene.audioStatus,
      mode: connection ? 'online' : replay.player ? 'replay' : 'local', simulationEnabled: scene.simulationEnabled,
      get activeScenario() {
        const session = scenarioSessionForState(scene.state);
        return session ? structuredClone({ definition: session.definition, runtime: session.runtime, simulationRevision: session.simulationRevision }) : null;
      },
      online: connection ? {
        status: connection.status, role: render?.role, side: match.side, delayTicks: connection.connectionInfo?.delayTicks,
        pendingCommands: connection.pendingCommands, privateSides: [...(render?.privateSides ?? [])],
      } : null,
      camera: cameraOf(scene),
    };
  } });

  Object.defineProperty(window, 'editorDiagnostics', { writable: false, value: () => {
    const scene = readyScene();
    if (!scene) return null;
    const { state } = scene, { scenario } = state, identity = packages.identity(state);
    return {
      packageHash: identity?.packageHash ?? '', worldHash: identity?.worldHash ?? '', tick: state.tick,
      width: state.width, height: state.height, terrain: [...state.terrain], selected: [...scene.selected], viewLevel: scene.viewLevel, camera: cameraOf(scene),
      ...structuredClone({
        starts: state.starts, resources: state.resources, players: state.players, world: state.world, entities: state.entities, content: state.content ?? null,
        art: scene.artStatus, scenario: scenario ? { runtime: scenario.runtime, definition: scenario.definition, entities: state.entities } : null,
      }),
    };
  } });
}

/** `?qa`: posts the state of the match to the development server, which writes it to `work/`. */
export function reportToDevelopmentServer({ match, benchmark }: App) {
  setInterval(() => {
    const { scene, game } = match;
    if (!scene || !game) return;
    const { state } = scene, { x, y, zoom } = cameraOf(scene);
    const report = {
      at: new Date().toISOString(), time: state.time, fps: game.loop.actualFps,
      viewport: { width: innerWidth, height: innerHeight }, drawingBuffer: { width: game.canvas.width, height: game.canvas.height }, renderDensity: match.density,
      art: scene.artStatus, audio: scene.audioStatus, camera: { x, y, zoom }, benchmark: benchmark?.summary, paused: scene.paused,
      mapSize: state.mapSize, seed: state.seed, draw: state.draw, winner: state.winner, selected: scene.selected, players: state.players,
      entities: state.entities.map(({ path: _path, ...entity }) => entity), resources: state.resources, visible: state.visible.map(cells => cells.size),
    };
    void fetch('/__qa', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(report) }).catch(() => {});
  }, REPORT_INTERVAL_MS);
}
