import { contentAssetUrl, entityDefinition } from '../core/content-registry';
import { BOONS, callReward, STAND_TIMING, standArrival, standCommander, type BoonId, type StandCommand } from '../core/last-stand';
import { isCrewless } from '../core/tactics';
import type { Entity, GameState, Side } from '../core/types';
import { fogKey } from '../core/world-map';
import { describeWave, troopList, type WaveView } from './stand-text';
import './last-stand.css';

export interface StandHudCallbacks {
  state: () => GameState | undefined;
  side: () => Side;
  /** False while paused, in a replay, and wherever orders are not taken. */
  canCommand: () => boolean;
  command: (command: StandCommand) => boolean;
  center: (x: number, y: number) => void;
  /** Where a place on the ground is on screen, in CSS pixels, and the part of the window that shows the battlefield. */
  onScreen: (x: number, y: number) => { x: number; y: number } | undefined;
  bounds: () => { top: number; bottom: number };
}

const make = <K extends keyof HTMLElementTagNameMap>(tag: K, className = '', text = '') => {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text) node.textContent = text;
  return node;
};
const setText = (node: HTMLElement, text: string) => { if (node.textContent !== text) node.textContent = text; };
const setHidden = (node: HTMLElement, hidden: boolean) => { if (node.hidden !== hidden) node.hidden = hidden; };
const clock = (ticks: number) => { const seconds = Math.max(0, Math.ceil(ticks / 20)); return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`; };
/** Space kept between a pointer and the edge of the view. */
const POINTER_MARGIN = 34;
/** The name hangs below the arrow. */
const LABEL_HEIGHT = 18;

/**
 * The strip at the top of a Last Stand: which wave it is, who comes next and from where, and the boons. Arrows at the
 * edge of the view point down the roads that the next wave will take.
 */
export function mountLastStandHud(root: HTMLElement, callbacks: StandHudCallbacks) {
  const bar = make('section', 'stand-bar'), count = make('div', 'stand-count'), number = make('strong'), held = make('small');
  const body = make('div', 'stand-body'), title = make('div', 'stand-title'), name = make('b'), from = make('button', 'stand-from'), text = make('p', 'stand-text'), troops = make('div', 'stand-troops');
  const timing = make('div', 'stand-timing'), timer = make('strong'), timerLabel = make('small'), call = make('button', 'stand-call', 'Call now');
  const offer = make('section', 'stand-offer'), offerTitle = make('button', 'stand-offer-title'), cards = make('div', 'stand-cards'), chosen = make('p', 'stand-chosen');
  const pointers = make('div', 'stand-pointers'), arrows = make('div'), crown = make('div', 'stand-crown'), status = make('p', 'stand-status');
  bar.setAttribute('aria-label', 'Last Stand'); bar.hidden = true;
  from.type = call.type = offerTitle.type = 'button';
  from.title = 'Look at the place where they arrive';
  call.title = 'The next wave comes at once, and the time you give up is paid in wood and ore.';
  status.setAttribute('role', 'status');
  count.append(number, held); title.append(name, from); body.append(title, text, troops); timing.append(timerLabel, timer, call);
  offer.append(offerTitle, cards); bar.append(count, body, timing, offer, chosen, status);
  pointers.setAttribute('aria-hidden', 'true'); pointers.hidden = true; pointers.append(arrows, crown);
  root.append(bar, pointers);

  let shown: WaveView | undefined, pointed: WaveView | undefined, leader: Entity | undefined, current: GameState | undefined, key = '', offerKey = '', open = true, frame = 0, look = 0;
  from.addEventListener('click', () => { const point = shown?.points[look++ % shown.points.length]; if (point) callbacks.center(point.x, point.y); });
  call.addEventListener('click', () => { if (callbacks.canCommand()) callbacks.command({ type: 'standCall' }); });
  offerTitle.addEventListener('click', () => { open = !open; showCards(); });
  const showCards = () => { cards.hidden = !open; offerTitle.setAttribute('aria-expanded', String(open)); };

  function paintWave(state: GameState, wave: WaveView) {
    setText(name, wave.name); setText(from, wave.from); setText(text, wave.text);
    troops.replaceChildren(...wave.troops.map(troop => {
      const item = make('span', 'stand-troop'), picture = make('img'), many = make('b', '', String(troop.count));
      picture.src = troop.id.includes(':') ? contentAssetUrl(state, troop.id) : `/assets/selection-${troop.id}.webp`;
      picture.alt = ''; item.title = `${troop.count} ${troop.name}`; item.append(picture, many);
      return item;
    }));
    troops.setAttribute('aria-label', troopList(wave));
  }
  function paintPointers(wave: WaveView) {
    arrows.replaceChildren(...wave.points.map(() => { const pointer = make('div', 'stand-pointer'); pointer.append(make('i'), make('span', '', `Wave ${wave.number}`)); return pointer; }));
  }
  function paintOffer(ids: readonly BoonId[]) {
    cards.replaceChildren(...ids.map(id => {
      const card = make('button', 'stand-card');
      card.type = 'button'; card.dataset.boon = id;
      card.append(make('b', '', BOONS[id].name), make('span', '', BOONS[id].text));
      card.addEventListener('click', () => { if (callbacks.canCommand()) callbacks.command({ type: 'standBoon', boon: id }); });
      return card;
    }));
  }
  /** Follows the camera, so it runs with the screen and not with the interface's slower clock. */
  let roof = 0;
  function placePointers() {
    frame = 0;
    if (pointers.hidden) return;
    const { top: ceiling, bottom: floor } = callbacks.bounds(), top = Math.max(ceiling, roof), bottom = Math.max(top + 120, floor - LABEL_HEIGHT), middle = { x: innerWidth / 2, y: (top + bottom) / 2 };
    pointed?.points.forEach((point, index) => {
      const pointer = arrows.children[index] as HTMLElement | undefined, at = callbacks.onScreen(point.x, point.y);
      if (!pointer || !at) return;
      const dx = at.x - middle.x, dy = at.y - middle.y, reachX = innerWidth / 2 - POINTER_MARGIN - 14, reachY = (bottom - top) / 2 - POINTER_MARGIN;
      const share = Math.min(1, reachX / Math.max(1, Math.abs(dx)), reachY / Math.max(1, Math.abs(dy)));
      const x = middle.x + dx * share, y = middle.y + dy * share;
      pointer.classList.toggle('arrived', share === 1);
      pointer.style.transform = `translate(${Math.round(x)}px, ${Math.round(y)}px)`;
      (pointer.firstElementChild as HTMLElement).style.rotate = `${share === 1 ? 90 : Math.atan2(dy, dx) * 180 / Math.PI}deg`;
    });
    const feet = leader && callbacks.onScreen(leader.x, leader.y);
    if (feet) crown.style.transform = `translate(${Math.round(feet.x)}px, ${Math.round(feet.y)}px)`;
    frame = requestAnimationFrame(placePointers);
  }
  /** Names the leader on the field, as soon as the player sees them. */
  function markLeader(state: GameState, id: number | null) {
    const side = callbacks.side();
    leader = id === null ? undefined : state.entities.find(e => e.id === id && e.hp > 0 && state.teams[e.side] !== state.rules.survival.defenderTeam && state.visible[side]?.has(fogKey(state, e)));
    setHidden(crown, !leader);
    if (leader) setText(crown, `${entityDefinition(state, leader).name} ${Math.ceil(leader.hp / leader.maxHp * 100)}%`);
  }

  function update(visible = true) {
    const state = callbacks.state(), stand = visible ? state?.objectives?.stand : undefined;
    if (!state || !stand || stand.phase === 'fallen') {
      setHidden(bar, true); setHidden(pointers, true); shown = pointed = current = leader = undefined; key = offerKey = '';
      return;
    }
    if (state !== current) { current = state; pointed = undefined; key = offerKey = ''; open = true; }
    setHidden(bar, false);
    const fighting = stand.phase === 'fight', left = stand.nextTick - state.tick, wave = fighting ? stand.wave : stand.wave + 1;
    const nextKey = `${wave}:${stand.phase}`;
    if (key !== nextKey) {
      key = nextKey; look = 0;
      paintWave(state, shown = describeWave(state, wave));
      setText(status, fighting ? `Wave ${wave}: ${shown.name}, ${shown.from}.` : `Next, wave ${wave}: ${shown.name}, ${shown.from}. ${troopList(shown)}.`);
      // Cards may wait, but not in front of a fight.
      if (fighting && stand.offer.length) open = false;
    }
    bar.dataset.phase = stand.phase; bar.dataset.kind = shown!.kind;
    bar.classList.toggle('soon', !fighting && left <= 200);
    setText(number, String(wave)); setText(held, `${stand.held} beaten`);
    if (fighting) {
      const raiders = state.entities.filter(e => e.kind === 'unit' && e.hp > 0 && !e.illusion && state.teams[e.side] !== state.rules.survival.defenderTeam && !isCrewless(e)).length;
      setText(timerLabel, raiders === 1 ? 'raider left' : 'raiders left'); setText(timer, String(raiders));
      const next = describeNext(state, wave + 1);
      setText(text, `${left <= 30 * 20 ? `In ${clock(left)}` : 'Then'}: ${next}`);
    } else { setText(timerLabel, 'arrives in'); setText(timer, clock(left)); }
    const mine = callbacks.side() === standCommander(state), orders = callbacks.canCommand() && mine;
    const reward = callReward(left - STAND_TIMING.call);
    setHidden(call, fighting || !mine || left <= STAND_TIMING.call + 40); call.disabled = !orders;
    setText(call, `Call now +${reward.wood + reward.ore}`);
    const nextOffer = stand.offer.join();
    if (offerKey !== nextOffer) { offerKey = nextOffer; open = !fighting; paintOffer(stand.offer); }
    showCards();
    setHidden(offer, !stand.offer.length || !mine);
    setText(offerTitle, open ? 'Choose a boon' : 'A boon is waiting');
    for (const card of Array.from(cards.children) as HTMLButtonElement[]) card.disabled = !orders;
    setHidden(chosen, !stand.boons.length || stand.offer.length > 0);
    setText(chosen, stand.boons.map(id => BOONS[id].name).join(' · '));
    chosen.title = stand.boons.map(id => `${BOONS[id].name}: ${BOONS[id].text}`).join('\n');
    // Once raiders are here, the map and the fight itself show where they are.
    const arrival = standArrival(state, stand);
    markLeader(state, stand.leader);
    setHidden(pointers, arrival === undefined && !leader);
    if (arrival === undefined) { if (pointed) { pointed = undefined; arrows.replaceChildren(); } }
    else if (pointed?.number !== arrival) paintPointers(pointed = arrival === wave ? shown! : describeWave(state, arrival));
    // Pointers stay clear of the bar.
    if (!pointers.hidden) roof = bar.getBoundingClientRect().bottom;
    if (!pointers.hidden && !frame) frame = requestAnimationFrame(placePointers);
  }
  let nextKey = '', nextText = '';
  function describeNext(state: GameState, wave: number) {
    const wanted = `${state.seed}:${wave}`;
    if (wanted !== nextKey) { nextKey = wanted; const next = describeWave(state, wave); nextText = `${next.name} ${next.from}`; }
    return nextText;
  }
  return { update, dispose() { cancelAnimationFrame(frame); bar.remove(); pointers.remove(); } };
}
