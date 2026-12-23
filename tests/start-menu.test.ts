// @vitest-environment happy-dom
import { existsSync, readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { afterEach, expect, it, vi } from 'vitest';
import { ControlProfiles } from '../src/game/Controls';
import { mountMenuSidebar } from '../src/ui/MenuSidebar';
import { mountStartMenu } from '../src/ui/StartMenu';
import { TOOL_CATALOG } from '../src/ui/toolCatalog';

afterEach(() => document.body.replaceChildren());

/** Modules that the first script contains: everything reachable without a dynamic or type import. */
function staticImports(file: string, seen = new Set<string>()): Set<string> {
  if (seen.has(file)) return seen;
  seen.add(file);
  const source = readFileSync(file, 'utf8');
  for (const [, path] of source.matchAll(/^(?:import|export)\s+(?!type\b)(?:[^'";]*?\sfrom\s+)?['"](\.[^'"]+)['"]/gm)) {
    const target = `${resolve(dirname(file), path)}.ts`;
    if (existsSync(target)) staticImports(target, seen);
  }
  return seen;
}

it('keeps the simulation, the match interface and session tools out of the first download', () => {
  const src = resolve('src'), loaded = [...staticImports(resolve(src, 'main.ts'))].map(file => file.slice(src.length + 1));
  expect(loaded).toContain('ui/StartMenu.ts');
  expect(loaded.filter(file => /^(scenarios|online|qa|tournament)\//.test(file))).toEqual([]);
  expect(loaded.filter(file => file.startsWith('core/')).sort()).toEqual(['core/ai-policy.ts', 'core/content.ts']);
  expect(loaded).not.toContain('ui/Hud.ts');
});

it('starts a skirmish with the chosen setup and rejects a bad seed', () => {
  const onStart = vi.fn(), menu = mountStartMenu(document.body, onStart);
  const begin = document.querySelector<HTMLButtonElement>('.begin-match')!;
  document.querySelector<HTMLButtonElement>('[data-faction="undead"]')!.click();
  begin.click();
  expect(onStart).toHaveBeenLastCalledWith('undead', 'fairies', 'medium', 4127);
  menu.seedInput.value = '-1';
  begin.click();
  expect(onStart).toHaveBeenCalledTimes(1);
  menu.showLoading('undead', { opponents: ['fairies'] });
  expect([menu.loading, menu.menu.hidden]).toEqual([true, true]);
  menu.show();
  expect([menu.loading, menu.menu.hidden, document.body.dataset.screen]).toEqual([false, false, 'menu']);
});

it('waits for the tools after an early click and then opens the one that was asked for', async () => {
  let arrive!: () => void;
  const arrived = new Promise<void>(resolve => { arrive = resolve; }), opened = vi.fn();
  const sidebar = mountMenuSidebar(document.body, new ControlProfiles(null), () => arrived);
  const standIns = Array.from(document.querySelectorAll<HTMLButtonElement>('.session-toolbar .tool-group button'));
  for (const button of standIns) expect(TOOL_CATALOG).toHaveProperty([button.textContent!]);
  const online = standIns.find(button => button.textContent === 'Online')!;
  online.focus();
  online.click();
  expect(online.getAttribute('aria-busy')).toBe('true');
  const toolbar = document.createElement('nav'), real = document.createElement('button');
  toolbar.className = 'session-toolbar';
  real.textContent = 'Online';
  real.onclick = opened;
  toolbar.append(real);
  document.body.append(toolbar);
  sidebar.replace();
  expect(document.activeElement).toBe(real);
  arrive();
  await vi.waitFor(() => expect(opened).toHaveBeenCalledTimes(1));
  expect(online.isConnected).toBe(false);
});
