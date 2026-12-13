import { technologyTree } from './TechnologyTree';
import { researchRequirement, playerAge, AGE_NAMES } from '../core/progression';
import { observedHealth, PlayerView } from '../core/observation';
import { ABILITIES, FACTIONS, UPGRADES } from '../core/content';
import type { BuildingRole, Cost, Entity, FactionId, GameState, MapSize, TerrainKind, UnitRole, UpgradeId } from '../core/types';
import './style.css';
import './factionChrome.css';
import { createTooltip } from './Tooltip';
import { abilityTargetReason } from './availability';

export interface HudCallbacks {
  build:(role:BuildingRole)=>void; train:(role:UnitRole)=>void; cancelTrain:(id:number,index:number,expectedQueue:string)=>void; research:(upgrade:UpgradeId,building?:number)=>void; ability:()=>void; clearRally:()=>void; toggleGate?:()=>void;
  stop:()=>void; hold:()=>void; attackMove:()=>void; select:(ids:number[])=>void; pause:()=>void; restart:()=>void; center:(x:number,y:number)=>void;
  toggleMuted:()=>void; isMuted:()=>boolean;
  cameraCorners:()=>Array<{x:number;y:number}>; groups:()=>Record<string,number[]>; recallGroup:(group:string)=>void;
}
const traits:Record<FactionId,string>={orcs:'Armored troops • Battle momentum',fairies:'Swift archers • Illusions & healing',dwarves:'Engineers • Emplaced firepower',undead:'Expendable ranks • Raise the fallen',tideborn:'Amphibious troops • Healing surge',automata:'Recharging shields • Ward Engines'};
const art=(id:string)=>`/assets/selection-${id}.png`;
const costMarkup=(cost:Cost)=>`<span class="cost wood">${cost.wood}<i>wood</i></span><span class="cost ore">${cost.ore}<i>ore</i></span>${cost.crystal?`<span class="cost crystal">${cost.crystal}<i>crystal</i></span>`:''}`;
const escape = (value:string) => value.replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]!));
const costText = (cost:Cost) => `${cost.wood} wood · ${cost.ore} ore${cost.crystal?` · ${cost.crystal} crystal`:""}`;
const ORDER_LABELS:Record<string,string>={idle:'Ready',hold:'Holding position',move:'Moving',attackMove:'Advancing',attack:'Attacking',build:'Building'};
const MINIMAP_COLORS:Record<TerrainKind,string>={grass:'#45654a',road:'#8e8058',mud:'#69593f',water:'#316579',shallows:'#609690',rock:'#7c8386',bridge:'#b49a6b'};
const MINIMAP_RGB:Record<TerrainKind,readonly [number,number,number]>={
  grass:[0x45,0x65,0x4a],road:[0x8e,0x80,0x58],mud:[0x69,0x59,0x3f],
  water:[0x31,0x65,0x79],shallows:[0x60,0x96,0x90],rock:[0x7c,0x83,0x86],bridge:[0xb4,0x9a,0x6b],
};

interface ActionEntry {
  button:HTMLButtonElement;
  stateEl:HTMLElement;
  cost?:Cost;
  train?:boolean;
  unitRole?:UnitRole;
  buildRole?:BuildingRole;
  entity?:Entity;
  ability?:boolean;
  upgrade?:UpgradeId;
  description:string;
  name:string;
  hotkey?:string;
  lastDisabled:string;
  lastState:string;
  lastTooltip:string;
  lastCooldown:string;
}
interface RosterEntry {
  id:number;
  button:HTMLButtonElement;
  bar:HTMLElement;
  lastWidth:string;
  lastTooltip:string;
}
interface QueueRowEntry {
  producerId:number;
  buttons:HTMLButtonElement[];
  timeEl:HTMLElement|null;
  barEl:HTMLElement|null;
  lastDisabled:boolean;
  lastTime:string;
  lastWidth:string;
  queueJson:string;
}

export function mountShell(root:HTMLElement,onStart:(faction:FactionId,opponent:FactionId,mapSize:MapSize,seed:number)=>void) {
  delete root.dataset.uiFaction;
  let faction:FactionId='orcs';
  let callbacks:HudCallbacks|undefined;
  let paused=false;
  let state:GameState|undefined;
  const playerView=new PlayerView(0);
  let actionsKey='';
  let actionMode:'build'|'recruit'|'orders'='build';
  let noticeUntil=0;
  const actions:ActionEntry[] = [];
  let rosterEntries:RosterEntry[] = [];
  let queueEntries:QueueRowEntry[] = [];
  let groupButtons:Array<{key:string;button:HTMLButtonElement;active:boolean}> = [];
  root.innerHTML=`
  <main class="war-shell">
    <div id="game-canvas" aria-label="Skirmish battlefield"></div>
    <section class="war-menu" aria-label="Start a skirmish">
      <div class="menu-mist"></div><div class="menu-content">
        <div class="eyebrow">THE BATTLE FOR THE ELDERWOOD</div>
        <h1>Orcs <span>vs</span> Fairies</h1>
        <p class="menu-intro">Choose your banner</p>
        <div class="faction-grid">
          ${Object.values(FACTIONS).map(f=>`<button class="faction-card ${f.id}-card ${f.id==='orcs'?'selected':''}" data-faction="${f.id}" aria-pressed="${f.id==='orcs'}"><img class="faction-portrait" src="/assets/portrait-${f.id}.png" alt="" /><span class="faction-type">${f.id}</span><strong>${escape(f.name)}</strong><span class="faction-trait">${escape(traits[f.id])}</span></button>`).join('')}
        </div>
        <div class="banner-brief"><strong id="banner-brief-name">Ironclad</strong><span id="banner-brief-description">${escape(FACTIONS.orcs.description)}</span></div><div class="match-settings"><label class="opponent-label" for="opponent">AI opponent</label>
        <select id="opponent">${Object.values(FACTIONS).map(f=>`<option value="${f.id}" ${f.id==='fairies'?'selected':''}>${escape(f.id[0].toUpperCase()+f.id.slice(1))} · ${escape(f.name)}</option>`).join('')}</select>
        <label for="map-size">Map size</label><select id="map-size"><option value="small">Small · 36 × 36</option><option value="medium" selected>Medium · 48 × 48</option><option value="large">Large · 64 × 64</option><option value="huge">Huge · 88 × 88</option></select><label for="map-seed">Seed</label><input id="map-seed" type="number" min="0" max="4294967295" step="1" value="4127" /></div>
        <button class="primary begin-match">Begin skirmish <span>→</span></button>

        <div class="menu-guide"><span><kbd>Drag</kbd> Select army</span><span><kbd>Right click</kbd> Give orders</span><span><kbd>A</kbd> Attack-move</span><span><kbd>Arrows</kbd> Pan camera</span></div>
        <p class="menu-objective">Gather wood, ore and crystal, build your settlement, then destroy all enemy strongholds.</p>
      </div>
    </section>
    <section class="war-hud" hidden aria-label="Game controls">
      <header class="resource-bar panel"><div class="banner"><img class="banner-icon" id="banner-portrait" src="/assets/portrait-orcs.png" alt="" /><div><small>YOUR FACTION</small><strong id="faction-name"></strong></div></div>
        <div class="resource" title="Workers gather wood from trees"><span class="wood-symbol">♠</span><div><small>WOOD</small><b id="wood">0</b></div></div>
        <div class="resource" title="Workers gather ore from deposits"><span class="ore-symbol">◆</span><div><small>ORE</small><b id="ore">0</b></div></div>
        <div class="resource" title="Crystal funds advanced troops and defensive towers"><span class="crystal-symbol">◆</span><div><small>CRYSTAL</small><b id="crystal">0</b></div></div>
        <div class="resource" title="Build a depot to raise your population limit"><span>⚑</span><div><small id="supply-label">SUPPLY</small><b id="population">0 / 0</b></div></div>
        <div class="match-clock" id="clock">00:00</div><button id="technology-button" class="small-button">Technologies</button><button id="sound-button" class="small-button" aria-pressed="false">Mute sound</button><button id="pause-button" class="small-button">Pause</button><button id="restart-button" class="small-button">Restart</button>
      </header>
      <div class="objective-tag">Destroy all enemy strongholds</div>
      <div class="notice" role="status" aria-live="polite" hidden></div>
      <footer class="tactical-bar">
        <section class="minimap-panel panel"><div class="panel-label">ELDERWOOD <span>TACTICAL MAP</span></div><canvas id="minimap" width="216" height="216" title="Click to move your camera" aria-label="Tactical map; click to center the camera"></canvas></section>
        <section class="selection-panel panel"><div class="panel-label">SELECTION <span id="selection-count">NO UNITS</span></div><div class="selection-content"><div class="portrait" id="portrait" tabindex="0">⚑</div><div class="selection-details"><h2 id="selection-name">Your command awaits</h2><div class="health-track" hidden><div id="health-fill"></div></div><div class="construction-track" hidden><i></i></div><p id="selection-status">Select a worker to gather resources or raise your first buildings.</p><p id="selection-description" hidden></p><div id="selection-stats"></div></div></div><div class="selection-roster" id="selection-roster"></div><div id="production-queue"></div><div class="saved-groups" id="saved-groups" aria-label="Control groups"></div><div class="key-guide"><span><kbd>F2</kbd> Army</span><span><kbd>Shift</kbd> Add selection</span><span><kbd>Ctrl + 1–9</kbd> Set group</span><span><kbd>1–9</kbd> Recall group</span><span><kbd>Space</kbd> Home</span></div></section>
        <section class="command-panel panel"><div class="panel-label">ORDERS <span id="command-hint">SELECT A UNIT</span><nav id="command-tabs" aria-label="Command category" hidden><button data-mode="build">Build</button><button data-mode="recruit">Recruit</button><button data-mode="orders">Orders</button></nav></div><div id="action-buttons"></div><div class="command-note"><span id="order-hint">Right-click to give orders</span> <span><kbd>Esc</kbd> Cancel</span></div></section>
      </footer>
    </section>
    <div class="loading-battle" role="status" hidden><span>Preparing the battlefield…</span></div>
    <section class="game-overlay" hidden><div class="overlay-card panel"><div class="eyebrow" id="overlay-eyebrow">SKIRMISH</div><h2 id="overlay-title">Battle paused</h2><p id="overlay-description">Take a moment to plan your next move.</p><button id="resume-button" class="primary">Return to battle</button><button id="overlay-restart" class="small-button">New skirmish</button></div></section>
  </main>`;
  const tree=technologyTree(root,(id,building)=>callbacks?.research(id,building));
  const el=<T extends HTMLElement=HTMLElement>(selector:string)=>root.querySelector<T>(selector)!;
  const tooltip=createTooltip(root);

  // Cache every static DOM node once instead of running ~30 querySelectors every 100ms.
  const menu=el('.war-menu'),hud=el('.war-hud'),overlay=el('.game-overlay');
  const resourceBar=el('.resource-bar'),tacticalBar=el('.tactical-bar');
  const loadingBattle=el('.loading-battle'),noticeEl=el('.notice');
  const factionNameEl=el('#faction-name'),bannerPortrait=el<HTMLImageElement>('#banner-portrait');
  const bannerBriefName=el('#banner-brief-name'),bannerBriefDesc=el('#banner-brief-description');
  const opponentSelect=el<HTMLSelectElement>('#opponent'),mapSizeSelect=el<HTMLSelectElement>('#map-size'),mapSeedInput=el<HTMLInputElement>('#map-seed');
  const woodEl=el('#wood'),oreEl=el('#ore'),crystalEl=el('#crystal'),popEl=el('#population'),supplyLabelEl=el('#supply-label');
  const supplyHostEl=popEl.parentElement!.parentElement!;
  const clockEl=el('#clock'),objectiveEl=el('.objective-tag');
  const soundBtn=el<HTMLButtonElement>('#sound-button'),pauseBtn=el<HTMLButtonElement>('#pause-button');
  const resumeBtn=el<HTMLButtonElement>('#resume-button');
  const overlayEyebrow=el('#overlay-eyebrow'),overlayTitle=el('#overlay-title'),overlayDesc=el('#overlay-description');
  const selCountEl=el('#selection-count'),selNameEl=el('#selection-name'),portraitEl=el('#portrait');
  const healthTrack=el('.health-track'),healthFill=el('#health-fill');
  const constructionTrack=el('.construction-track'),constructionFill=constructionTrack.querySelector<HTMLElement>('i')!;
  const selStatusEl=el('#selection-status'),selDescEl=el('#selection-description'),selStatsEl=el('#selection-stats');
  const rosterEl=el('#selection-roster'),queueEl=el('#production-queue'),groupHostEl=el('#saved-groups');
  const commandTabsEl=el('#command-tabs'),commandHintEl=el('#command-hint'),orderHintEl=el('#order-hint'),actionButtonsEl=el('#action-buttons');
  const modeButtons=Array.from(root.querySelectorAll<HTMLButtonElement>('[data-mode]'));
  const factionCards=Array.from(root.querySelectorAll<HTMLButtonElement>('[data-faction]'));

  el<HTMLButtonElement>('#technology-button').onclick=()=>tree.open();

  // Cached layout bounds avoid forcing synchronous reflow after DOM writes on every 100ms tick.
  let cachedBounds:{top:number;bottom:number}|null=null;
  const invalidateBounds=()=>{cachedBounds=null;};
  window.addEventListener('resize',invalidateBounds);
  const battlefieldBounds=()=>{
    if(!cachedBounds||(cachedBounds.top===0&&cachedBounds.bottom===0)){
      cachedBounds={top:resourceBar.getBoundingClientRect().bottom,bottom:tacticalBar.getBoundingClientRect().top};
    }
    return cachedBounds;
  };

  // Cached DOM-diff state so steady-state HUD ticks trigger zero DOM/style invalidations.
  let lastSoundMuted:boolean|null=null;
  let lastObjective='';
  let lastPortraitTooltip='';
  let lastStatsHtml='';
  let lastOrderHint='';
  let lastSupplyKey='';
  let lastHealthWidth='';
  let lastConstructionWidth='';
  let lastOverlayHidden:boolean|null=null;
  let lastOverlayKey='';
  let lastNoticeHidden=true;

  const setTextNode=(node:HTMLElement,text:string)=>{if(node.textContent!==text)node.textContent=text;};
  // The host also owns the tooltip and native technology dialog.
  const applyFaction=(id:FactionId)=>{
    if(root.dataset.uiFaction===id)return;
    root.dataset.uiFaction=id;
    setTextNode(factionNameEl,FACTIONS[id].name);
    bannerPortrait.src=`/assets/portrait-${id}.png`;
  };
  const notice=(text:string)=>{setTextNode(noticeEl,text);if(lastNoticeHidden){noticeEl.hidden=false;lastNoticeHidden=false;}noticeUntil=performance.now()+4500;};
  const reset=()=>{
    tooltip.hide();loadingBattle.hidden=true;paused=false;overlay.hidden=true;lastOverlayHidden=true;lastOverlayKey='';
    actionsKey='';actionMode='build';
    rosterEl.dataset.ids='';rosterEl.replaceChildren();rosterEntries=[];
    queueEl.dataset.key='';queueEl.replaceChildren();queueEntries=[];
    groupHostEl.dataset.key='';groupHostEl.replaceChildren();groupButtons=[];
    lastStatsHtml='';lastPortraitTooltip='';lastSupplyKey='';lastObjective='';lastOrderHint='';
    lastHealthWidth='';lastConstructionWidth='';
    invalidateBounds();
  };
  factionCards.forEach(button=>button.addEventListener('click',()=>{
    faction=button.dataset.faction as FactionId;
    setTextNode(bannerBriefName,FACTIONS[faction].name);setTextNode(bannerBriefDesc,FACTIONS[faction].description);
    factionCards.forEach(card=>{const active=card.dataset.faction===faction;card.classList.toggle('selected',active);card.setAttribute('aria-pressed',String(active));});
  }));
  modeButtons.forEach(button=>button.addEventListener('click',()=>{actionMode=button.dataset.mode as 'build'|'recruit'|'orders';actionsKey='';}));
  el('.begin-match').addEventListener('click',()=>{
    const seed=Number(mapSeedInput.value);mapSeedInput.setCustomValidity('');
    if(!mapSeedInput.value.trim()||!Number.isSafeInteger(seed)||seed<0||seed>4294967295){mapSeedInput.setCustomValidity('Enter a whole-number seed from 0 to 4294967295.');mapSeedInput.reportValidity();return;}
    onStart(faction,opponentSelect.value as FactionId,mapSizeSelect.value as MapSize,seed);
  });
  const togglePause=()=>{if(!callbacks||(state?.winner!==null||state?.draw))return;paused=!paused;callbacks.pause();};
  pauseBtn.addEventListener('click',togglePause);
  soundBtn.addEventListener('click',()=>callbacks?.toggleMuted());
  resumeBtn.addEventListener('click',togglePause);
  el('#restart-button').addEventListener('click',()=>{reset();callbacks?.restart();});
  el('#overlay-restart').addEventListener('click',()=>{reset();callbacks?.restart();});
  window.addEventListener('keydown',event=>{if(menu.hidden&&!overlay.hidden)return;if(!menu.hidden||event.repeat||event.ctrlKey||event.metaKey||event.altKey||(event.target as HTMLElement).closest('input,textarea,select'))return;const key=event.key.toUpperCase();if(document.querySelector('dialog[open]'))return;if(!['Z','C','B','V','N','M'].includes(key))return;const action=actions.find(a=>a.hotkey===key);if(action){event.preventDefault();action.button.click();}});

  const map=el<HTMLCanvasElement>('#minimap'),ctx=map.getContext('2d')!;
  map.addEventListener('click',event=>{if(!state)return;const rect=map.getBoundingClientRect();callbacks?.center((event.clientX-rect.left)/rect.width*state.width,(event.clientY-rect.top)/rect.height*state.height);});

  // Offscreen 1-pixel-per-tile terrain/fog cache turns 2,304–7,744 fillRects/tick into 1 drawImage!
  let terrainCanvas:HTMLCanvasElement|null=null;
  let terrainCtx:CanvasRenderingContext2D|null=null;
  let terrainImg:ImageData|null=null;
  let terrainStates=new Uint8Array(0);
  let terrainStateRef:GameState|undefined;
  let terrainTick=-1,terrainVisSize=-1,terrainExpSize=-1;
  const canBlitTerrain=typeof ctx.drawImage==='function';
  function ensureTerrainBuffer(s:GameState):boolean{
    if(!canBlitTerrain)return false;
    if(!terrainCanvas||terrainCanvas.width!==s.width||terrainCanvas.height!==s.height||terrainStateRef!==s){
      terrainCanvas=document.createElement('canvas');
      terrainCanvas.width=s.width;terrainCanvas.height=s.height;
      terrainCtx=terrainCanvas.getContext('2d');
      if(!terrainCtx||typeof terrainCtx.createImageData!=='function'||typeof terrainCtx.putImageData!=='function'){
        terrainCanvas=null;terrainCtx=null;terrainImg=null;return false;
      }
      terrainImg=terrainCtx.createImageData(s.width,s.height);
      const data=terrainImg.data;
      for(let i=0;i<data.length;i+=4){data[i]=0x07;data[i+1]=0x0e;data[i+2]=0x10;data[i+3]=255;}
      terrainStates=new Uint8Array(s.width*s.height);
      terrainStateRef=s;terrainTick=-1;terrainVisSize=-1;terrainExpSize=-1;
    }
    const vis0=s.visible[0],exp0=s.explored[0];
    if(s.tick===terrainTick&&vis0.size===terrainVisSize&&exp0.size===terrainExpSize)return true;
    terrainTick=s.tick;terrainVisSize=vis0.size;terrainExpSize=exp0.size;
    const total=s.width*s.height,data=terrainImg!.data,terrain=s.terrain;
    let dirty=false;
    for(let i=0;i<total;i++){
      const next=vis0.has(i)?2:exp0.has(i)?1:0;
      if(terrainStates[i]===next)continue;
      terrainStates[i]=next;dirty=true;
      const o=i*4;
      if(next===2){const rgb=MINIMAP_RGB[terrain[i]];data[o]=rgb[0];data[o+1]=rgb[1];data[o+2]=rgb[2];}
      else if(next===1){data[o]=0x22;data[o+1]=0x34;data[o+2]=0x2d;}
      else {data[o]=0x07;data[o+1]=0x0e;data[o+2]=0x10;}
    }
    if(dirty)terrainCtx!.putImageData(terrainImg!,0,0);
    return true;
  }

  function drawMinimap(s:GameState) {
    const cw=map.width/s.width,ch=map.height/s.height;
    const vis0=s.visible[0],exp0=s.explored[0],w=s.width;
    if(ensureTerrainBuffer(s)){
      ctx.imageSmoothingEnabled=false;
      ctx.drawImage(terrainCanvas!,0,0,map.width,map.height);
    }else{
      ctx.fillStyle='#070e10';ctx.fillRect(0,0,map.width,map.height);
      const tileW=Math.ceil(cw),tileH=Math.ceil(ch);
      let lastColor='#070e10';
      for(const i of exp0){
        const color=vis0.has(i)?MINIMAP_COLORS[s.terrain[i]]:'#22342d';
        if(color!==lastColor){ctx.fillStyle=color;lastColor=color;}
        ctx.fillRect((i%w)*cw,Math.floor(i/w)*ch,tileW,tileH);
      }
    }
    let lastColor='';
    for(const r of playerView.remembered(s)){
      if(r.amount<=0)continue;
      const i=Math.floor(r.y)*w+Math.floor(r.x);
      if(!exp0.has(i))continue;
      const color=r.kind==='wood'?'#688c53':r.kind==='crystal'?'#b497e7':'#b49c76';
      if(color!==lastColor){ctx.fillStyle=color;lastColor=color;}
      ctx.fillRect(r.x*cw-1,r.y*ch-1,2,2);
    }
    const entities=s.entities;
    for(let idx=0;idx<entities.length;idx++){
      const e=entities[idx];
      if(e.hp<=0||(e.side===1&&!vis0.has(Math.floor(e.y)*w+Math.floor(e.x))))continue;
      const color=e.side===0?'#d0eb96':'#ee785a';
      if(color!==lastColor){ctx.fillStyle=color;lastColor=color;}
      const size=e.kind==='building'?5:3;
      ctx.fillRect(e.x*cw-size/2,e.y*ch-size/2,size,size);
    }
    const corners=callbacks?.cameraCorners()??[];
    if(corners.length){
      ctx.strokeStyle='#fff0b6';ctx.lineWidth=1.5;ctx.beginPath();
      for(let i=0;i<corners.length;i++){
        const p=corners[i];
        if(i===0)ctx.moveTo(p.x*cw,p.y*ch);else ctx.lineTo(p.x*cw,p.y*ch);
      }
      ctx.closePath();ctx.stroke();
    }
  }
  return {
    showMenu:()=>{tree.close();reset();delete root.dataset.uiFaction;menu.hidden=false;hud.hidden=true;},
    showGame:(id:FactionId=faction)=>{reset();applyFaction(id);menu.hidden=true;hud.hidden=false;loadingBattle.hidden=false;invalidateBounds();},
    ready:()=>{loadingBattle.hidden=true;invalidateBounds();},
    battlefieldBounds,
    notice,
    update:(s:GameState,selected:number[],cb:HudCallbacks)=>{
      state=s;callbacks=cb;if(!menu.hidden)return;const player=s.players[0],definition=FACTIONS[player.faction];
      applyFaction(player.faction);tree.update(s,paused);
      const muted=cb.isMuted();
      if(muted!==lastSoundMuted){
        lastSoundMuted=muted;
        setTextNode(soundBtn,muted?'Enable sound':'Mute sound');
        soundBtn.setAttribute('aria-pressed',String(muted));
      }
      setTextNode(woodEl,Math.floor(player.wood).toString());
      setTextNode(oreEl,Math.floor(player.ore).toString());
      setTextNode(crystalEl,Math.floor(player.crystal).toString());
      setTextNode(popEl,`${player.population} / ${player.cap}`);
      const age=playerAge(player);
      const objectiveText=`${AGE_NAMES[age]} · Destroy all enemy strongholds · ${s.mapSize} · seed ${s.seed}`;
      if(objectiveText!==lastObjective){lastObjective=objectiveText;objectiveEl.textContent=objectiveText;}
      setTextNode(clockEl,`${Math.floor(s.time/60).toString().padStart(2,'0')}:${Math.floor(s.time%60).toString().padStart(2,'0')}`);
      if(!lastNoticeHidden&&performance.now()>noticeUntil){noticeEl.hidden=true;lastNoticeHidden=true;}

      const selectedSet=selected.length>1?new Set(selected):null;
      const singleId=selected.length===1?selected[0]:-1;
      const vis0=s.visible[0],w=s.width;
      const entities:Entity[]=[];
      const own:Entity[]=[];
      let reserved=0;
      for(let i=0;i<s.entities.length;i++){
        const e=s.entities[i];
        if(e.hp<=0)continue;
        if(e.side===0)reserved+=e.queue.length;
        if(selectedSet?!selectedSet.has(e.id):e.id!==singleId)continue;
        if(e.side!==0&&!vis0.has(Math.floor(e.y)*w+Math.floor(e.x)))continue;
        const observed=e.side===0?e:{...e,...observedHealth(s,0,e)};
        entities.push(observed);
        if(e.side===0)own.push(e);
      }
      const first=entities[0];
      const entityDef=first?(first.kind==='unit'?FACTIONS[s.players[first.side].faction].units[first.role as UnitRole]:FACTIONS[s.players[first.side].faction].buildings[first.role as BuildingRole]):null;
      setTextNode(selCountEl,entities.length?`${entities.length} SELECTED`:'NO UNITS');
      setTextNode(selNameEl,entities.length>1?`${entities.length} selected`:entityDef?.name??'Your command awaits');
      const portraitId=entityDef?.id??'';
      if(portraitEl.dataset.asset!==portraitId){portraitEl.dataset.asset=portraitId;portraitEl.innerHTML=portraitId?`<img src="/assets/selection-${portraitId}.png" alt="${escape(entityDef!.name)}" />`:'⚑';}
      const hideHealth=!first;
      if(healthTrack.hidden!==hideHealth)healthTrack.hidden=hideHealth;
      if(first){
        const hw=`${Math.max(0,first.hp/first.maxHp)*100}%`;
        if(hw!==lastHealthWidth){lastHealthWidth=hw;healthFill.style.width=hw;}
        let status=`${Math.ceil(first.hp)} / ${first.maxHp} health`;
        if(first.progress<1)status+=` · Building ${Math.floor(first.progress*100)}%`;
        else if(first.kind==='unit'){
          const gatherTarget=first.order.type==='gather'?first.order.target:undefined;
          const resource=gatherTarget!==undefined?s.resources.find(r=>r.id===gatherTarget):undefined;
          const orderLabel=resource?`Gathering ${resource.kind}`:ORDER_LABELS[first.order.type]??first.order.type;
          status+=` · ${orderLabel}`;
        }
        if(first.entrenchedAt!==undefined)status+=s.time-first.entrenchedAt>=3?' · Emplaced':' · Preparing emplacement';
        if(first.maxShield)status+=` · Shield ${Math.ceil(first.shield??0)}/${first.maxShield}`;
        if((first.surgeUntil??0)>s.time)status+=' · Surging';
        if(first.raised)status+=' · Raised · '+Math.ceil(first.expires-s.time)+'s remaining';
        if(first.rally)status+=' · Rally set';
        if(first.role==='gate')status+=first.gateOpen?' · Gate open':' · Gate closed';
        if(first.research)status+=` · Researching ${UPGRADES[first.research].name} ${Math.floor(first.researchProgress*100)}%`;
        if(first.side===1)status+=' · Enemy';
        setTextNode(selStatusEl,status);
      }else{
        setTextNode(selStatusEl,'Select a worker to gather resources or raise your first buildings.');
      }
      const hideConstruction=!first||(first.progress>=1&&!first.research)||entities.length>1;
      if(constructionTrack.hidden!==hideConstruction)constructionTrack.hidden=hideConstruction;
      if(first&&!hideConstruction){
        const cw=`${(first.progress<1?first.progress:first.researchProgress)*100}%`;
        if(cw!==lastConstructionWidth){lastConstructionWidth=cw;constructionFill.style.width=cw;}
      }
      if(entities.length>1){
        let hp=0,maxHp=0;
        for(let i=0;i<entities.length;i++){hp+=entities[i].hp;maxHp+=entities[i].maxHp;}
        const hw=`${hp/maxHp*100}%`;
        if(hw!==lastHealthWidth){lastHealthWidth=hw;healthFill.style.width=hw;}
        setTextNode(selStatusEl,`${Math.ceil(hp)} / ${maxHp} group health`);
      }

      const groups=cb.groups();
      let groupKey='';
      for(const k in groups){const ids=groups[k];if(ids.length)groupKey+=`${k}:${ids.join(',')};`;}
      if(groupHostEl.dataset.key!==groupKey){
        groupHostEl.dataset.key=groupKey;groupHostEl.replaceChildren();groupButtons=[];
        for(const [key,ids] of Object.entries(groups)){
          if(!ids.length)continue;
          const button=document.createElement('button');
          button.className='group-shortcut';button.dataset.group=key;
          button.setAttribute('aria-label',`Recall group ${key}`);
          button.dataset.tooltip=`<h3>Control group ${key}</h3><p>${ids.length} ${ids.length===1?'unit':'units'} • Click or press ${key} to recall. Ctrl + ${key} replaces this group with your selection.</p>`;
          button.innerHTML=`<kbd>${key}</kbd><span>${ids.length}</span>`;
          button.addEventListener('click',()=>callbacks?.recallGroup(key));
          groupHostEl.append(button);
          groupButtons.push({key,button,active:false});
        }
      }
      for(let i=0;i<groupButtons.length;i++){
        const entry=groupButtons[i];
        const ids=groups[entry.key]??[];
        const active=ids.length===selected.length&&ids.every(id=>selectedSet?selectedSet.has(id):id===singleId);
        if(active!==entry.active){entry.active=active;entry.button.classList.toggle('active',active);}
      }

      const descText=entityDef?.description??'';
      setTextNode(selDescEl,descText);
      const hideDesc=!descText;
      if(selDescEl.hidden!==hideDesc)selDescEl.hidden=hideDesc;
      const portraitTip=entityDef?`<h3>${escape(entityDef.name)}</h3><p>${escape(entityDef.description)}</p>${first?.kind==='building'&&(first.role==='hq'||first.role==='barracks')?'<p>Right-click open ground to set a rally point for new units.</p>':''}`:'<h3>Select a unit</h3><p>Click a unit or drag across your army. Shift adds to your selection. F2 selects combat units.</p>';
      if(portraitTip!==lastPortraitTooltip){lastPortraitTooltip=portraitTip;portraitEl.dataset.tooltip=portraitTip;}

      let statsHtml='';
      if(first?.kind==='unit'&&entityDef&&'damage' in entityDef){
        let damageFactor=1,armorBonus=0;
        if(first.side===0){
          for(let i=0;i<player.upgrades.length;i++){
            const u=UPGRADES[player.upgrades[i]];
            if(u.appliesTo===first.role){damageFactor*=u.effects.damage??1;armorBonus+=u.effects.armor??0;}
          }
        }
        const atk=Number((entityDef.damage*damageFactor).toFixed(1));
        statsHtml=`<span title="${first.side===0?'Attack damage with researched upgrades; combat bonuses apply separately':'Base attack damage; enemy research is private'}">ATK <b>${atk}</b></span><span title="${first.side===0?'Armor with researched upgrades':'Base armor; enemy research is private'}">ARM <b>${entityDef.armor+armorBonus}</b></span><span title="Weapon range">RNG <b>${entityDef.range}</b></span>${first.carried?`<span>Carrying <b>${Math.floor(first.carried)} ${first.carriedKind}</b></span>`:''}`;
      }
      if(statsHtml!==lastStatsHtml){lastStatsHtml=statsHtml;selStatsEl.innerHTML=statsHtml;}

      const rosterKey=entities.length>1?entities.map(e=>e.id).join(','):'';
      if(rosterEl.dataset.ids!==rosterKey){
        rosterEl.dataset.ids=rosterKey;rosterEl.replaceChildren();rosterEntries=[];
        if(entities.length>1){
          const rosterIds=entities.map(x=>x.id);
          for(let i=0;i<entities.length;i++){
            const e=entities[i];
            const d=e.kind==='unit'?FACTIONS[s.players[e.side].faction].units[e.role as UnitRole]:FACTIONS[s.players[e.side].faction].buildings[e.role as BuildingRole];
            const button=document.createElement('button');
            button.className='roster-unit';button.dataset.id=String(e.id);
            button.setAttribute('aria-label',`Select ${d.name} ${e.id}`);
            button.innerHTML=`<img src="${art(d.id)}" alt=""/><span class="mini-health"><i></i></span>`;
            const eid=e.id;
            button.addEventListener('click',event=>callbacks?.select(event.shiftKey?rosterIds.filter(x=>x!==eid):[eid]));
            rosterEl.append(button);
            rosterEntries.push({id:eid,button,bar:button.querySelector<HTMLElement>('i')!,lastWidth:'',lastTooltip:''});
          }
        }
      }
      if(rosterEntries.length){
        const entityById=new Map<number,Entity>();
        for(let i=0;i<entities.length;i++)entityById.set(entities[i].id,entities[i]);
        for(let i=0;i<rosterEntries.length;i++){
          const entry=rosterEntries[i],e=entityById.get(entry.id);
          if(!e)continue;
          const rw=`${e.hp/e.maxHp*100}%`;
          if(rw!==entry.lastWidth){entry.lastWidth=rw;entry.bar.style.width=rw;}
          const name=(e.kind==='unit'?FACTIONS[s.players[e.side].faction].units[e.role as UnitRole]:FACTIONS[s.players[e.side].faction].buildings[e.role as BuildingRole]).name;
          const tip=`<h3>${escape(name)}</h3><p>${Math.ceil(e.hp)} / ${e.maxHp} health</p><p>Click to select. Shift-click to remove from this selection.</p>`;
          if(tip!==entry.lastTooltip){entry.lastTooltip=tip;entry.button.dataset.tooltip=tip;}
        }
      }

      const casters:Entity[]=[];
      let hasWorkers=false,hasUnits=false;
      let selectedProducer:Entity|undefined;
      for(let i=0;i<own.length;i++){
        const e=own[i];
        if(e.kind==='unit'){
          hasUnits=true;
          if(e.role==='worker')hasWorkers=true;
          if(!e.illusion&&definition.units[e.role as UnitRole]?.ability)casters.push(e);
        }else if(!selectedProducer&&(e.role==='hq'||e.role==='barracks')){
          selectedProducer=e;
        }
      }
      const abilityIds=casters.length?[...new Set(casters.map(e=>definition.units[e.role as UnitRole].ability!))]:[];
      const abilityName=abilityIds.length===1?ABILITIES[abilityIds[0]].name:'Use abilities';
      if(actionMode==='build'&&!hasWorkers)actionMode=selectedProducer?'recruit':'orders';
      if(actionMode==='recruit'&&!selectedProducer)actionMode=hasWorkers?'build':'orders';
      if(actionMode==='orders'&&!hasUnits)actionMode=selectedProducer?'recruit':'build';
      const hideTabs=!(hasWorkers||(selectedProducer&&hasUnits));
      if(commandTabsEl.hidden!==hideTabs)commandTabsEl.hidden=hideTabs;
      for(let i=0;i<modeButtons.length;i++){
        const b=modeButtons[i],m=b.dataset.mode;
        const hide=m==='build'?!hasWorkers:m==='recruit'?!selectedProducer:!hasUnits;
        if(b.hidden!==hide)b.hidden=hide;
        const pressed=String(m===actionMode);
        if(b.getAttribute('aria-pressed')!==pressed)b.setAttribute('aria-pressed',pressed);
      }
      const key=`${actionMode}:${player.faction}:${own.map(e=>`${e.id}/${e.progress>=1}/${!!e.rally}/${!!e.gateOpen}`).join(',')}:${abilityIds.join(',')}`;
      if(key!==actionsKey){
        actionsKey=key;actions.length=0;actionButtonsEl.replaceChildren();
        const add=(name:string,asset:string,description:string,run:()=>void,cost?:Cost,train=false,entity?:Entity,hotkey?:string)=>{
          const button=document.createElement('button');
          button.className='action-button';button.setAttribute('aria-label',name);
          button.innerHTML=`<img class="action-icon" src="${asset}" alt=""/>${hotkey?`<kbd>${hotkey}</kbd>`:''}<strong>${escape(name)}</strong>${cost?`<small>${costMarkup(cost)}</small>`:''}<span class="action-state"></span>`;
          button.addEventListener('click',()=>{if(button.getAttribute('aria-disabled')!=='true')run();});
          actionButtonsEl.append(button);
          const entry:ActionEntry={button,stateEl:button.querySelector<HTMLElement>('.action-state')!,cost,train,entity,description,name,hotkey,lastDisabled:'',lastState:'',lastTooltip:'',lastCooldown:''};
          actions.push(entry);
          return entry;
        };
        if(hasWorkers&&actionMode==='build')for(const [index,role] of (['depot','barracks','tower','hq','wall','gate'] as BuildingRole[]).entries()){const d=definition.buildings[role];add(d.name,art(d.id),`${d.description} • ${d.buildTime}s construction`,()=>callbacks?.build(role),d.cost,false,undefined,['Z','C','B','V','N','M'][index]).buildRole=role;}
        if(selectedProducer&&actionMode==='recruit')for(const [index,role] of ((selectedProducer.role==='hq'?['worker']:['melee','ranged','special','spear','cavalry','siege']) as UnitRole[]).entries()){const d=definition.units[role];const entry=add(d.name,art(d.id),`${d.description} • ${d.trainTime}s recruitment`,()=>callbacks?.train(role),d.cost,true,selectedProducer,['Z','C','B','V','N','M'][index]);entry.unitRole=role;entry.description+=` • ${AGE_NAMES[d.age??1]}`;}
        if(own.some(e=>e.role==='gate'&&e.progress===1))add(own.some(e=>e.role==='gate'&&e.progress===1&&e.gateOpen)?'Close gate':'Open gate',art(definition.buildings.gate.id),'Open gates admit both friendly and enemy troops. Closing requires an empty doorway.',()=>callbacks?.toggleGate?.());
        if(selectedProducer&&actionMode==='recruit'&&own.some(e=>e.rally))add('Clear rally','/assets/ui-halt.png','Remove the rally point. New recruits will wait outside this building.',()=>callbacks?.clearRally());
        if(hasUnits&&actionMode==='orders'){add('Attack move',art(definition.units.melee.id),'Move to a destination and fight enemies along the way. Click a destination after choosing this order.',()=>callbacks?.attackMove(),undefined,false,undefined,'A');add('Halt','/assets/ui-halt.png','Stop current orders. Units may pursue nearby enemies.',()=>callbacks?.stop(),undefined,false,undefined,'X');add('Hold position','/assets/ui-hold.png','Attack enemies in weapon range without pursuing.',()=>callbacks?.hold(),undefined,false,undefined,'H');if(casters.length){add(abilityName,art(definition.units[casters[0].role as UnitRole].id),abilityIds.map(id=>`${ABILITIES[id].name}: ${ABILITIES[id].description} (${ABILITIES[id].cooldown}s cooldown)`).join(' • '),()=>callbacks?.ability(),undefined,false,undefined,'Q').ability=true;}}
        setTextNode(commandHintEl,hasWorkers&&selectedProducer?'':own.length?'YOUR ORDERS':'SELECT A UNIT');
      }
      const orderHint=selectedProducer?'Right-click ground to set rally':'Right-click to give orders';
      if(orderHint!==lastOrderHint){lastOrderHint=orderHint;orderHintEl.textContent=orderHint;}

      const supplyKey=`${player.population}/${reserved}/${player.cap}`;
      if(supplyKey!==lastSupplyKey){
        lastSupplyKey=supplyKey;
        setTextNode(supplyLabelEl,reserved?`SUPPLY · +${reserved}`:'SUPPLY');
        popEl.classList.toggle('supply-full',player.population+reserved>=player.cap);
        supplyHostEl.dataset.tooltip=`<h3>Army supply</h3><p>${player.population} in the field • ${reserved} places reserved by recruitment • ${player.cap} capacity</p><p>Build a depot to increase capacity.</p>`;
      }

      const matchEnded=s.winner!==null||s.draw;
      for(let i=0;i<actions.length;i++){
        const action=actions[i];
        let reason='';
        if(action.cost){
          const missing:string[]=[];
          if(player.wood<action.cost.wood)missing.push(`${Math.ceil(action.cost.wood-player.wood)} wood`);
          if(player.ore<action.cost.ore)missing.push(`${Math.ceil(action.cost.ore-player.ore)} ore`);
          if(player.crystal<action.cost.crystal)missing.push(`${Math.ceil(action.cost.crystal-player.crystal)} crystal`);
          if(missing.length)reason=`Need ${missing.join(', ')}`;
        }
        if(action.train){if(action.entity!.progress<1)reason='Under construction';else if(action.entity!.queue.length>=5)reason='Queue full';else if(player.population+reserved>=player.cap)reason='Build a depot for supply';}
        if(action.unitRole&&age<(definition.units[action.unitRole].age??1))reason=`Requires ${AGE_NAMES[definition.units[action.unitRole].age!]}`;
        if(action.buildRole&&age<(action.buildRole==='hq'?2:definition.buildings[action.buildRole].age??1))reason='Requires Town Age';
        if(action.upgrade){if(action.entity!.progress<1)reason='Under construction';else if(action.entity!.research)reason=`Researching ${UPGRADES[action.entity!.research].name}`;else reason=researchRequirement(s,0,action.upgrade)??reason;}
        if(action.ability){
          let minRem=Infinity;
          for(let j=0;j<casters.length;j++){const r=(casters[j].abilityReadyAt??0)-s.time;if(r<minRem)minRem=r;}
          const remaining=Math.max(0,Math.ceil(minRem));
          if(remaining>0)reason=`${remaining}s cooldown`;else reason=abilityTargetReason(s,casters);
          const maxCd=Math.max(...abilityIds.map(id=>ABILITIES[id].cooldown));
          const cd=`${remaining?Math.min(100,remaining/maxCd*100):0}%`;
          if(cd!==action.lastCooldown){action.lastCooldown=cd;action.button.style.setProperty('--cooldown',cd);}
        }
        if(paused)reason='Battle paused';if(matchEnded)reason='Match ended';
        const disabledStr=String(!!reason);
        if(disabledStr!==action.lastDisabled){
          action.lastDisabled=disabledStr;
          action.button.setAttribute('aria-disabled',disabledStr);
          action.button.classList.toggle('unavailable',!!reason);
        }
        const stateText=action.ability?(reason.includes('cooldown')?reason.replace(' cooldown',''):reason?'Unavailable':'Ready'):reason?'×':'';
        if(stateText!==action.lastState){action.lastState=stateText;action.stateEl.textContent=stateText;}
        const tip=`<h3>${escape(action.name)} ${action.hotkey?`<kbd>${action.hotkey}</kbd>`:''}</h3>${action.cost?`<div class="tooltip-cost">${costMarkup(action.cost)}</div>`:''}<p>${escape(action.description)}</p>${reason?`<p class="unavailable-reason">${escape(reason)}</p>`:'<p class="ready-reason">Ready</p>'}`;
        if(tip!==action.lastTooltip){action.lastTooltip=tip;action.button.dataset.tooltip=tip;}
      }

      const producers=own.filter(e=>e.queue.length>0);
      const queueKey=producers.length?producers.map(e=>`${e.id}:${e.queue.join(',')}`).join(';'):'';
      if(queueEl.dataset.key!==queueKey){
        queueEl.dataset.key=queueKey;queueEntries=[];
        if(!producers.length){
          queueEl.replaceChildren();
        }else{
          queueEl.innerHTML=producers.map(producer=>`<div class="queue-row" data-producer="${producer.id}"><span class="queue-label">RECRUITING</span>${producer.queue.map((role,i)=>`<button type="button" class="queue-item" data-index="${i}" aria-label="Cancel ${escape(definition.units[role].name)} in queue slot ${i+1}" data-tooltip="${escape(`<h3>${definition.units[role].name}</h3><p>${i===0?'In production':'Queued'} • ${definition.units[role].trainTime}s recruitment</p><p>Click to cancel. Full refund: ${costText(definition.units[role].cost)}.</p>`)}"><img src="${art(definition.units[role].id)}" alt="${escape(definition.units[role].name)}"/>${i===0?'<b></b><span class="queue-progress"><i></i></span>':`<em>${i+1}</em>`}</button>`).join('')}</div>`).join('');
          for(let i=0;i<producers.length;i++){
            const producer=producers[i];
            const row=queueEl.querySelector<HTMLElement>(`[data-producer="${producer.id}"]`)!;
            const buttons=Array.from(row.querySelectorAll<HTMLButtonElement>('.queue-item'));
            const queueJson=JSON.stringify(producer.queue);
            for(let j=0;j<buttons.length;j++){
              const btn=buttons[j],slotIdx=Number(btn.dataset.index);
              btn.onclick=()=>callbacks?.cancelTrain(producer.id,slotIdx,queueJson);
            }
            queueEntries.push({producerId:producer.id,buttons,timeEl:row.querySelector('b'),barEl:row.querySelector<HTMLElement>('.queue-progress i'),lastDisabled:false,lastTime:'',lastWidth:'',queueJson});
          }
        }
      }
      const disableQueue=paused||matchEnded;
      for(let i=0;i<queueEntries.length;i++){
        const entry=queueEntries[i],producer=producers[i];
        if(disableQueue!==entry.lastDisabled){
          entry.lastDisabled=disableQueue;
          for(let j=0;j<entry.buttons.length;j++)entry.buttons[j].disabled=disableQueue;
        }
        const timeText=`${Math.max(0,Math.ceil((1-producer.trainProgress)*definition.units[producer.queue[0]].trainTime))}s`;
        if(entry.timeEl&&timeText!==entry.lastTime){entry.lastTime=timeText;entry.timeEl.textContent=timeText;}
        const barW=`${producer.trainProgress*100}%`;
        if(entry.barEl&&barW!==entry.lastWidth){entry.lastWidth=barW;entry.barEl.style.width=barW;}
      }

      tooltip.refresh();
      const hideOverlay=!paused&&!matchEnded;
      if(hideOverlay!==lastOverlayHidden){lastOverlayHidden=hideOverlay;overlay.hidden=hideOverlay;}
      if(!hideOverlay){
        const overlayKey=`${matchEnded}:${s.draw}:${s.winner}`;
        if(overlayKey!==lastOverlayKey){
          lastOverlayKey=overlayKey;
          setTextNode(overlayTitle,matchEnded?s.draw?'Draw':s.winner===0?'Victory':'Defeat':'Battle paused');
          setTextNode(overlayEyebrow,matchEnded?'THE BATTLE IS OVER':'SKIRMISH');
          setTextNode(overlayDesc,matchEnded?s.draw?'Both sides lost their last stronghold in the same exchange.':s.winner===0?'The last enemy stronghold has fallen. The Elderwood is yours.':'Your last stronghold has fallen. Raise your banner and try again.':'Take a moment to plan your next move.');
          resumeBtn.hidden=matchEnded;
        }
      }
      setTextNode(pauseBtn,paused?'Resume':'Pause');
      drawMinimap(s);
    }
  };
}
