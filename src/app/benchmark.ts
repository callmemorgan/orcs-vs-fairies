import type Phaser from 'phaser';
import { createPerformanceGame, countPerformanceUnits, FrameCollector, PERFORMANCE_CENTER, PERFORMANCE_UNIT_COUNT } from '../qa/performance';
import type { App } from './app';

/** `?benchmark=1`: records frame times of a synthetic battle and shows the result. */
export class Benchmark {
  private collector = new FrameCollector();
  private centered = false;
  readonly createGame = createPerformanceGame;

  constructor(private readonly app: App) {}

  get summary() { return this.collector.summary(); }

  restart() {
    this.collector = new FrameCollector();
    this.centered = false;
  }

  noteHidden() { this.collector.noteHidden(performance.now()); }

  observe(game: Phaser.Game, runtime: typeof Phaser) {
    const { match } = this.app, { canvas } = game;
    let lastSample = -Infinity, rect = canvas.getBoundingClientRect();
    const refreshRect = () => { rect = canvas.getBoundingClientRect(); };
    const observer = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(refreshRect) : null;
    observer?.observe(canvas);
    window.addEventListener('resize', refreshRect);
    game.events.once(runtime.Core.Events.DESTROY, () => { observer?.disconnect(); window.removeEventListener('resize', refreshRect); });

    const sample = () => {
      const { scene } = match;
      if (!scene?.cameras?.main || match.game !== game || scene.state.time <= 0) return;
      if (!this.centered) {
        scene.centerOn(PERFORMANCE_CENTER.x, PERFORMANCE_CENTER.y);
        this.centered = true;
        refreshRect();
        return;
      }
      const now = performance.now();
      if (now <= lastSample) return;
      lastSample = now;
      const view = scene.cameras.main.worldView;
      const gl = game.renderer instanceof runtime.Renderer.WebGL.WebGLRenderer ? game.renderer.gl : null;
      const phase = this.collector.record(now, {
        units: countPerformanceUnits(scene.state, entity => view.contains(1600 + (entity.x - entity.y) * 32, 80 + (entity.x + entity.y) * 16)),
        viewport: { width: innerWidth, height: innerHeight },
        canvas: { width: rect.width, height: rect.height },
        drawingBuffer: { width: gl?.drawingBufferWidth ?? canvas.width, height: gl?.drawingBufferHeight ?? canvas.height },
        devicePixelRatio, renderDensity: match.density,
        documentVisible: document.visibilityState === 'visible',
        artLoaded: scene.artStatus.loaded && scene.artStatus.renderedUnits === PERFORMANCE_UNIT_COUNT,
        paused: scene.paused,
      });
      if (phase === 'complete') { game.events.off('postrender', sample); scene.paused = true; }
    };
    game.events.on('postrender', sample);
  }

  /** Starts the run and keeps its state on screen. */
  run() {
    const status = document.createElement('div');
    status.id = 'benchmark-status';
    status.style.cssText = 'position:fixed;top:90px;left:50%;transform:translateX(-50%);z-index:9999;background:#101c18;color:#eee;padding:12px;pointer-events:none';
    document.body.append(status);
    const timer = setInterval(() => {
      const { phase, averageFps, valid, invalidReasons } = this.summary;
      const verdict = phase !== 'complete' ? '' : valid ? ' · valid sample' : ` · INVALID: ${invalidReasons.join('; ')}`;
      status.textContent = `SYNTHETIC BENCHMARK · ${PERFORMANCE_UNIT_COUNT} units · ${phase} · ${averageFps?.toFixed(1) ?? '—'} FPS${verdict}`;
      if (phase === 'complete') clearInterval(timer);
    }, 1000);
    this.app.skirmish.start('orcs', 'fairies', 'medium', 4127);
  }
}
