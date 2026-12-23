import { pageOptions } from './page-options';

/** Phaser with the battlefield, and the panels that only make sense during a match. */
export interface Engine {
  runtime: typeof import('../game/engine-runtime');
  panels: typeof import('../ui/match-panels');
}

let engine: Engine | undefined;
let enginePromise: Promise<Engine> | undefined;
let manifest: unknown;
let manifestPromise: Promise<unknown> | undefined;

/** The engine, once it has arrived. */
export const loadedEngine = () => engine;

export function loadEngine(): Promise<Engine> {
  return enginePromise ??= Promise.all([import('../game/engine-runtime'), import('../ui/match-panels')]).then(
    ([runtime, panels]) => engine = { runtime, panels },
    error => { enginePromise = undefined; throw error; },
  );
}

/** The list of artwork, once it has arrived. The battlefield fetches it again when this is missing. */
export const loadedManifest = () => manifest;

export function loadManifest(): Promise<unknown> {
  if (typeof fetch !== 'function' || pageOptions.placeholderArt) return Promise.resolve(undefined);
  return manifestPromise ??= fetch('/assets/manifest.json')
    .then(response => response.ok ? response.json() : undefined)
    .then(data => manifest = data && typeof data === 'object' ? data : undefined)
    .catch(() => { manifestPromise = undefined; return undefined; });
}
