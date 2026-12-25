import type { ToolAction } from '../game/Controls';

/** Where each launcher lives, in display order. Launchers are matched by their visible name. */
export type ToolGroup = 'match' | 'session' | 'play' | 'workshop';
/** `action` names the rebindable control; `shortcut` is its default, used until bindings are known. */
export interface ToolEntry { group: ToolGroup; icon: string; shortcut?: string; action?: ToolAction }

/** 24 × 24 stroke outlines used as CSS masks, so launchers keep plain text content. */
export const TOOL_CATALOG: Readonly<Record<string, ToolEntry>> = {
  'Objectives': { group: 'match', action: 'toolObjectives', shortcut: 'Shift+O', icon: 'M12 4a8 8 0 1 0 0 16 8 8 0 0 0 0-16M12 8.5a3.5 3.5 0 1 0 0 7 3.5 3.5 0 0 0 0-7M12 2v3M12 19v3M2 12h3M19 12h3' },
  'Production': { group: 'match', action: 'toolProduction', shortcut: 'Shift+P', icon: 'M5 20l8.5-9.5M9 6l4-3 7 7-4 4z' },
  'Economy and settlements': { group: 'match', action: 'toolEconomy', shortcut: 'Shift+E', icon: 'M12 4c4 0 7 1.3 7 3s-3 3-7 3-7-1.3-7-3 3-3 7-3M5 7v5c0 1.7 3 3 7 3s7-1.3 7-3V7M5 12v5c0 1.7 3 3 7 3s7-1.3 7-3v-5' },
  'Settlement planning': { group: 'match', action: 'toolPlanning', shortcut: 'Shift+B', icon: 'M3.5 11.5L12 4l8.5 7.5M6 10v10h12V10M10 20v-6h4v6' },
  'Tactics': { group: 'match', action: 'toolTactics', shortcut: 'Shift+T', icon: 'M5 10l7-5 7 5M5 15l7-5 7 5M5 20l7-5 7 5' },
  'Faction powers': { group: 'match', action: 'toolFaction', shortcut: 'Shift+F', icon: 'M13 3L5 14h6l-1 7 8-11h-6z' },
  'Ally requests': { group: 'match', action: 'toolAllies', shortcut: 'Shift+R', icon: 'M4 5h16v11h-9l-5 4v-4H4zM8 9h8M8 12h5' },
  'Saves': { group: 'session', icon: 'M5 4h11l3 3v13H5zM8 4v5h7V4M8 20v-6h8v6' },
  'Replay': { group: 'session', icon: 'M4 12a8 8 0 1 0 2.5-5.8M4 3.5v4.5h4.5M10.5 9l5 3-5 3z' },
  'Analysis': { group: 'session', icon: 'M4 20h16M7 16.5v-5M12 16.5V6M17 16.5V9' },
  'Photo mode': { group: 'session', icon: 'M4 8h4l2-3h4l2 3h4v11H4zM12 10a3.3 3.3 0 1 0 0 6.6 3.3 3.3 0 0 0 0-6.6' },
  'Controls': { group: 'session', icon: 'M3 7h18v10H3zM7 10.5h.01M10.5 10.5h.01M14 10.5h.01M17.5 10.5h.01M8 14h8' },
  'Display settings': { group: 'session', icon: 'M3 5h18v11H3zM9 20h6M12 16v4M7 9h4M7 12h7' },
  'Sound settings': { group: 'session', icon: 'M4 9.5v5h3.5L12 18.5v-13L7.5 9.5zM15 9.5a3.5 3.5 0 0 1 0 5M17.5 7a7 7 0 0 1 0 10' },
  'Report a bug': { group: 'session', icon: 'M8 9V8a4 4 0 0 1 8 0v1M7 10h10v5a5 5 0 0 1-10 0zM3 9l4 3M3 16h4M21 9l-4 3M21 16h-4M12 11v8' },
  'Missions and realms': { group: 'play', icon: 'M9 4L4 6v14l5-2 6 2 5-2V4l-5 2zM9 4v14M15 6v14' },
  'Online': { group: 'play', icon: 'M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18M3 12h18M12 3c5 5 5 13 0 18M12 3c-5 5-5 13 0 18' },
  'Competitions': { group: 'play', icon: 'M5 4l10 11M19 4L9 15M13 17l4-4M7 13l4 4M16 16l3 4M8 16l-3 4' },
  'Tournaments': { group: 'play', icon: 'M8 4h8v6a4 4 0 0 1-8 0zM8 6H4c0 4 2 5 4 5M16 6h4c0 4-2 5-4 5M12 14v5M8 20h8' },
  'Map and scenario editor': { group: 'workshop', icon: 'M4 20l1-5L16 4l4 4L9 19zM13 7l4 4' },
  'Community packages': { group: 'workshop', icon: 'M4 8l8-4 8 4v9l-8 4-8-4zM4 8l8 4 8-4M12 12v9' },
  'Cosmetics': { group: 'workshop', icon: 'M5 19h14M5 16L3 7l5 4 4-6 4 6 5-4-2 9z' },
};
export const MORE_ICON = 'M5 7h14M5 12h14M5 17h14';
export const UNKNOWN_TOOL: ToolEntry = { group: 'workshop', icon: 'M12 5v14M5 12h14' };
export const TOOL_GROUP_LABELS: Readonly<Record<ToolGroup, string>> = { match: 'Command', session: 'Records and settings', play: 'Play', workshop: 'Workshop' };

export const iconMask = (path: string): string =>
  `url("data:image/svg+xml,${encodeURIComponent(`<svg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 24 24' fill='none' stroke='#000' stroke-width='1.8' stroke-linecap='round' stroke-linejoin='round'><path d='${path}'/></svg>`)}")`;
