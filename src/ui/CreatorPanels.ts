import type { ContentBundle } from '../core/content-registry';
import { createContentBundle, decodeContentPackage } from '../core/content-registry';
import type { AiConfig } from '../core/ai-policy';
import { createMatch } from '../core/simulation';
import type { GameState } from '../core/types';
import { createEditedMatch } from '../editor/launch';
import { canonicalMapHash } from '../editor/map-package';
import type { MapPackage } from '../editor/map-package';
import { communityPackageValidators } from '../editor/package-validation';
import { decodeScenarioPackage } from '../editor/scenario-package';
import type { ScenarioPackage } from '../editor/scenario-package';
import { CommunityLibrary } from '../online/community-client';
import type { CommunityInstalledRecord } from '../online/community-client';
import { mountCommunityBrowser } from './CommunityBrowser';
import { mountEditorTools } from './EditorTools';

export interface PackageIdentity { packageHash: string; worldHash: string; label?: string }

export interface CreatorHost {
  toolbar: HTMLElement;
  blocked: (panel: 'editor' | 'community') => boolean;
  onOpen: (panel: 'editor' | 'community', open: boolean) => void;
  localMods: () => ContentBundle | null;
  opponentAi: () => AiConfig;
  launchMatch: (state: GameState, identity: PackageIdentity) => void;
  /** Starts an authored scenario. The label also names it in the running-package badge. */
  launchScenario: (definition: unknown, identity: PackageIdentity) => void;
}

/** The editor and the community browser share an installed library, so they load as one chunk. */
export function mountCreatorPanels(root: HTMLElement, host: CreatorHost) {
  const library = new CommunityLibrary({ validators: communityPackageValidators });
  const playScenario = (pkg: ScenarioPackage, label?: string) => {
    host.launchScenario(pkg.scenario, { packageHash: pkg.hash, worldHash: pkg.map.contentHash, label });
  };
  const createModMatch = (record: CommunityInstalledRecord) => {
    const pkg = decodeContentPackage(record.package);
    return createMatch({
      content: createContentBundle(library.packagesFor(record.hash)),
      map: { seed: 4127, size: 'small' },
      players: [
        { id: 0, teamId: 0, factionId: pkg.factions[0].id, controller: 'human' },
        { id: 1, teamId: 1, factionId: 'orcs', controller: 'ai', ai: host.opponentAi() },
      ],
    });
  };

  const editor = mountEditorTools(root, {
    toolbar: host.toolbar,
    blocked: () => host.blocked('editor'),
    onOpen: open => host.onOpen('editor', open),
    contentOptions: () => {
      const local = host.localMods();
      return [
        ...(local ? [{ id: 'local-mods', label: 'Installed local mods', content: local }] : []),
        ...library.list().filter(record => record.kind === 'mod').map(record => ({
          id: record.hash,
          label: `${record.title} ${record.version}`,
          content: createContentBundle(library.packagesFor(record.hash)),
        })),
      ];
    },
    playMap: pkg => host.launchMatch(createEditedMatch(pkg), { packageHash: pkg.hash, worldHash: canonicalMapHash(pkg.map) }),
    playScenario: pkg => playScenario(pkg),
  });
  mountCommunityBrowser(root, {
    library,
    toolbar: host.toolbar,
    blocked: () => host.blocked('community'),
    onOpen: open => host.onOpen('community', open),
    getPublishedPackage: () => editor.getMap(),
    getPublishedScenario: () => editor.getScenarioPackage(),
    play: record => {
      const label = `${record.title} · version ${record.version}`;
      if (record.kind === 'scenario') return playScenario(decodeScenarioPackage(record.package), label);
      const state = record.kind === 'map' ? createEditedMatch(record.package as MapPackage) : createModMatch(record);
      const pkg = record.package as { hash: string; contentHash?: string };
      host.launchMatch(state, { packageHash: pkg.hash, worldHash: pkg.contentHash ?? '', label });
    },
  });
  return editor;
}
