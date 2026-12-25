/**
 * Every browser check, with what it needs.
 *
 * server: 'source' uses the Vite development server and works on uncommitted changes.
 *         'hosted' uses the built client served by the Node server.
 *         'sealed' does too, and the check also compares the build with HEAD, so commit first.
 *         'none' means the check starts what it needs itself.
 * run:    receives { url, out, head, sealed } and returns { args, env, before }. `before` lists commands to run first.
 */
const node = (...args) => [process.execPath, ...args];
/** Bundles and runs a TypeScript fixture generator. */
const generate = (entry, ...args) => node('scripts/verify-browser/run-ts.mjs', entry, ...args);

export const CHECKS = [
  { name: 'appearance', server: 'source' },
  { name: 'controls', server: 'source' },
  { name: 'touch', server: 'source', run: ({ url, out }) => ({ args: [url, out] }) },
  { name: 'whole_game', server: 'source', run: ({ url, out }) => ({ args: [url, `${out}/save.json`, out], before: [generate('scripts/sessions/generate-save.ts', `${out}/save.json`)] }) },
  { name: 'planning', server: 'source' },
  { name: 'coach', server: 'source' },
  { name: 'factions', server: 'source', run: ({ url }) => ({ env: { OVF_FACTIONS_URL: url } }) },
  { name: 'tactics', server: 'source', run: ({ url }) => ({ env: { OVF_TACTICS_URL: url } }) },
  { name: 'assembled_coach', server: 'source' },
  { name: 'assembled_planning', server: 'source' },
  { name: 'assembled_allied', server: 'hosted', run: ({ url, out }) => ({ args: [url, '.'], env: { OVF_ALLIED_BROWSER_PROOF_OUTPUT: out } }) },
  { name: 'specialists', server: 'source', run: ({ url, out }) => ({ args: [url], env: { OVF_SPECIALIST_EVIDENCE: out }, before: [generate('scripts/specialists/scenario.ts')] }) },
  { name: 'sessions', server: 'source', run: ({ url, out }) => ({ args: [url, `${out}/replay.json`], before: [generate('scripts/sessions/generate-replay.ts', `${out}/replay.json`)] }) },
  { name: 'conquest', server: 'source', run: ({ url, out }) => ({ args: [url, out] }) },

  { name: 'online_client', server: 'none' },
  { name: 'modes_ui', server: 'none' },
  { name: 'competitions', server: 'none', run: ({ out }) => ({ args: [], env: { OVF_COMPETITION_PROOF_DIR: out } }) },
  { name: 'assembled_online', server: 'hosted', run: ({ url, out }) => ({ args: [url], env: { OVF_ONLINE_MAIN_PROOF_DIR: out } }) },
  { name: 'assembled_coop', server: 'hosted', run: ({ url, out }) => ({ args: [url], env: { OVF_COOP_PROOF_DIR: out } }) },

  { name: 'editors', server: 'sealed', run: ({ url, out }) => ({ args: [url], env: { OVF_EDITOR_EVIDENCE_DIR: `${out}/run`, OVF_EDITOR_PLAY: '1' } }) },
  { name: 'scenario_editor', server: 'sealed', run: ({ url, out }) => ({ args: [url], env: { OVF_EDITOR_EVIDENCE_DIR: `${out}/run` } }) },
  { name: 'community_browser', server: 'sealed', run: ({ out }) => ({ args: [], env: { OVF_EDITOR_EVIDENCE_DIR: `${out}/run` } }) },
  { name: 'community_mod', server: 'sealed', run: ({ out }) => ({ args: [], env: { OVF_EDITOR_EVIDENCE_DIR: `${out}/run` } }) },
  { name: 'mods', server: 'sealed', run: ({ url, out, sealed }) => ({ args: [url], env: { ...sealed.env, OVF_MOD_FIXTURE_DIR: `${out}/fixtures`, OVF_MOD_EVIDENCE_DIR: `${out}/run` }, before: [sealed.native('mod-fixture', `${out}/fixtures`)] }) },
  { name: 'world', server: 'sealed', run: ({ url, out, sealed }) => ({ args: [url, `${out}/run`], env: sealed.env }) },
  { name: 'world_actions', server: 'sealed', run: ({ url, out, sealed }) => ({ args: [url, `${out}/run`, `${out}/fixtures`], env: sealed.env, before: [sealed.native('generate', `${out}/fixtures`)] }) },
];

/** Kept for the evidence they produced. Each needs inputs that this repository does not generate. */
export const RETIRED = {
  assembled_modes: 'runs through scripts/modes/run.mjs with a frozen proof directory',
  assembled_roster: 'needs a version 1 save captured from an early build',
  campaign_cosmetics: 'needs a frozen campaign server bundle and a source commit',
  combined_combat: 'needs inputs sealed with its --freeze option',
  economy_combined_ui: 'needs an evidence directory from verify_economy_ui and a frozen preview',
  economy_ui: 'needs the frozen build made by scripts/economy/prepare-final-proof.mjs',
  layered_scenario_editor: 'needs the two-level map that verify_editors exports (set OVF_EDITOR_MAP_FIXTURE)',
  minimap_levels: 'needs a pinned commit and its proof directory',
  scenarios: 'its walkthrough of The Long Shot skips the artifact objective that the mission has since gained',
  settlement_runtime_ui: 'needs a mixed settlement save (scripts/economy/generate-scenario.ts --mixed)',
};
