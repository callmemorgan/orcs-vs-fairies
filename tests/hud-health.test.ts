// @vitest-environment happy-dom
import { afterEach, expect, it, vi } from 'vitest';
import { FACTIONS } from '../src/core/content';
import { createGame, issueCommand, spawnDefinition } from '../src/core/simulation';
import { mountShell, type HudCallbacks } from '../src/ui/Hud';
import { canvasContextStub } from './helpers/canvas-context';

afterEach(()=>{vi.restoreAllMocks();document.body.replaceChildren();});

it('disguises enemy doubles in selection health, group totals and roster tooltips without changing simulation health',()=>{
  vi.spyOn(HTMLCanvasElement.prototype,'getContext').mockReturnValue(canvasContextStub());
  const root=document.createElement('div');document.body.append(root);
  const shell=mountShell(root,()=>{});shell.showGame();
  const callbacks={isMuted:()=>false,groups:()=>({}),cameraCorners:()=>[]} as unknown as HudCallbacks;
  const s=createGame('orcs',4127,'fairies',{controllers:['external','external']});
  const start=s.starts[1];
  const caster=spawnDefinition(s,1,'unit',FACTIONS.fairies.units.special.id,start.x+2,start.y+2);
  expect(caster.definitionId).toBe(FACTIONS.fairies.units.special.id);
  expect(issueCommand(s,1,{type:'ability',ids:[caster.id]})).toBe(true);
  const clones=s.entities.filter(e=>e.illusion);
  expect(clones).toHaveLength(2);
  expect(clones.every(e=>e.side===1&&e.definitionId===caster.definitionId)).toBe(true);
  for(const e of [caster,...clones])s.visible[0].add(Math.floor(e.y)*s.width+Math.floor(e.x));
  const clone=clones[0],rawMax=clone.maxHp;
  shell.update(s,[clone.id],callbacks);
  expect(root.querySelector('#selection-status')!.textContent).toContain('105 / 105 health');
  clone.hp=rawMax/2;
  shell.update(s,[clone.id],callbacks);
  expect(root.querySelector('#selection-status')!.textContent).toContain('53 / 105 health');
  expect(root.querySelector<HTMLElement>('#health-fill')!.style.width).toBe('50%');
  shell.update(s,[caster.id,clone.id],callbacks);
  expect(root.querySelector('#selection-status')!.textContent).toBe('158 / 210 group health');
  expect(root.querySelector<HTMLElement>(`[data-id="${clone.id}"]`)!.dataset.tooltip).toContain('53 / 105 health');
  expect(clone.hp).toBe(16);expect(clone.maxHp).toBe(32);
  // Owner-side doubles retain their true health in the same panel.
  shell.update(s,[clone.id],{...callbacks,side:()=>1});
  expect(root.querySelector('#selection-status')!.textContent).toContain('16 / 32 health');
  expect(clone.side).toBe(1);expect(clone.hp).toBe(16);expect(clone.maxHp).toBe(32);
});

it('keeps caravan controls passive and uses a real economic portrait asset',()=>{
 vi.spyOn(HTMLCanvasElement.prototype,'getContext').mockReturnValue(canvasContextStub());const root=document.createElement('div');document.body.append(root);const shell=mountShell(root,()=>{});shell.showGame();const cb={isMuted:()=>false,groups:()=>({}),cameraCorners:()=>[]} as unknown as HudCallbacks;
 const s=createGame('orcs',4127,'fairies',{controllers:['external','external']}),cart=s.entities.find(e=>e.side===0&&e.role==='worker')!;cart.definitionId='economy:caravan';s.economy!.caravans.push(cart.id);shell.update(s,[cart.id],cb);
 expect(root.querySelector<HTMLButtonElement>('[data-mode="build"]')?.hidden).toBe(true);expect(root.querySelector('[aria-label="Attack move"]')).toBeNull();expect(root.querySelector('#portrait img')?.getAttribute('src')).toBe('/assets/selection-economy-caravan.webp');expect(root.querySelector('[aria-label="Halt"]')).not.toBeNull();
});
it('includes pending caravan places in recruitment capacity and refreshes replaced producers',()=>{
 vi.spyOn(HTMLCanvasElement.prototype,'getContext').mockReturnValue(canvasContextStub());const root=document.createElement('div');document.body.append(root);const shell=mountShell(root,()=>{});shell.showGame();const cb={isMuted:()=>false,groups:()=>({}),cameraCorners:()=>[]} as unknown as HudCallbacks;
 const s=createGame('orcs',4127,'fairies',{controllers:['external','external']}),hq=s.entities.find(e=>e.side===0&&e.role==='hq')!;s.players[0].cap=s.players[0].population+1;s.economy!.recruits.push({producerId:hq.id,side:0,readyAt:18});shell.update(s,[hq.id],cb);const recruit=root.querySelector<HTMLButtonElement>('[aria-label="Scrapper"]')!;expect(recruit.getAttribute('aria-disabled')).toBe('true');expect(root.querySelector('#supply-label')?.textContent).toContain('+1');
 s.economy!.recruits=[];s.players[0].cap=100;const replacement={...hq,queue:Array(5).fill('worker')};s.entities=s.entities.map(e=>e.id===hq.id?replacement:e);shell.update(s,[hq.id],cb);expect(recruit.getAttribute('aria-disabled')).toBe('true');expect(recruit.dataset.tooltip).toContain('Queue full');
});

it('labels a spectated match and addresses the viewer neutrally',()=>{
  vi.spyOn(HTMLCanvasElement.prototype,'getContext').mockReturnValue(canvasContextStub());
  const root=document.createElement('div');document.body.append(root);
  const shell=mountShell(root,()=>{});shell.showGame();shell.ready();
  let watching=true;
  const callbacks={isMuted:()=>false,groups:()=>({}),cameraCorners:()=>[],isInspection:()=>watching,canCommand:()=>!watching} as unknown as HudCallbacks;
  const s=createGame('orcs',4127,'fairies',{controllers:['external','external']}),text=(id:string)=>root.querySelector(id)!.textContent;
  shell.update(s,[],callbacks);
  expect([text('#faction-label'),text('#selection-name'),text('#selection-status')]).toEqual(['SPECTATING','Nothing selected','Select a unit or building to inspect it.']);
  // Narrow screens hide the banner, so the orders panel repeats the label, also with a unit selected.
  expect(text('#command-hint')).toBe('SPECTATING');
  shell.update(s,[s.entities.find(e=>e.side===0&&e.role==='worker')!.id],callbacks);expect(text('#command-hint')).toBe('SPECTATING');
  watching=false;shell.update(s,[],callbacks);
  expect(text('#command-hint')).toBe('SELECT A UNIT');
  expect([text('#faction-label'),text('#selection-name')]).toEqual(['YOUR FACTION','Your command awaits']);
  expect(text('#selection-status')).toContain('Select a worker');
});
