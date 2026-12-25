import type { Side } from '../core/types';
import { MARKER_SHAPES } from '../game/Appearance';
import type { ChronicleData, UnitRecord, UnitTally } from '../report/chronicle';
import { METRICS, awards, bestSoldier, keyMoments, metricSeries, type Metric, type StoryKind, type StoryMoment } from '../report/story';
import { matchDuration } from './MatchResult';
import './battle-report.css';

export interface BattleReportOptions {
  data: ChronicleData;
  /** The player who reads the report. */
  viewer: Side;
  /** The reader also played as this player. */
  played?: boolean;
  /** The colour a player has on the battlefield and the map. */
  color: (side: Side) => string;
  /** The picture of a unit or building. */
  art: (definitionId: string) => string;
  /** Shows a moment in the replay. Leave it out when there is none. */
  watch?: (moment: { tick: number; x?: number; y?: number; level?: number }) => void;
}

/** Line patterns tell the players apart without colour. Each also keeps the marker shape it has on the map. */
const DASHES = ['', '9 5', '2 4', '12 4 2 4', '6 3', '1 5', '14 6', '5 2 1 2'];
const WIDTH = 1000, HEIGHT = 200;
/** Rows of the table that repeats the chart in words. */
const TABLE_ROWS = 12;
const ICONS: Record<StoryKind, string> = {
  firstBlood: 'M12 3C9 8 6 11 6 15a6 6 0 0 0 12 0c0-4-3-7-6-12z',
  battle: 'M5 4l14 14M19 4L5 18M4 15l5 5M20 15l-5 5',
  biggestBattle: 'M5 4l14 14M19 4L5 18M4 15l5 5M20 15l-5 5',
  turningPoint: 'M12 3l2.7 5.8 6.3.7-4.7 4.3 1.3 6.2L12 16.9 6.4 20l1.3-6.2L3 9.5l6.3-.7z',
  townAge: 'M12 20V5M6 11l6-6 6 6',
  citadelAge: 'M12 21V9M6 14l6-6 6 6M6 8l6-6 6 6',
  expansion: 'M6 21V4M6 5h12l-3 4 3 4H6',
  strongholdLost: 'M4 20V8l4 3 4-5 4 5 4-3v12zM9 20l3-5 3 5',
  eliminated: 'M6 6l12 12M18 6L6 18',
};

const count = (value: number) => Math.round(value).toLocaleString('en');
const make = <K extends keyof HTMLElementTagNameMap>(tag: K, className = '', text?: string): HTMLElementTagNameMap[K] => {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
};
const makeSvg = (tag: string, attributes: Record<string, string | number>): SVGElement => {
  const node = document.createElementNS('http://www.w3.org/2000/svg', tag);
  for (const [name, value] of Object.entries(attributes)) node.setAttribute(name, String(value));
  return node;
};
function icon(kind: StoryKind): SVGElement {
  const svg = makeSvg('svg', { viewBox: '0 0 24 24', 'aria-hidden': 'true' });
  svg.append(makeSvg('path', { d: ICONS[kind] }));
  return svg;
}
function button(className: string, run: () => void): HTMLButtonElement {
  const node = make('button', className);
  node.type = 'button';
  node.addEventListener('click', run);
  return node;
}
/** A round number at or above the highest value. */
export function axisTop(highest: number): number {
  if (highest <= 4) return 4;
  const power = 10 ** Math.floor(Math.log10(highest));
  return [1, 1.5, 2, 3, 4, 5, 6, 8, 10].map(step => step * power).find(step => step >= highest)!;
}

/** The story of a finished match: a timeline, its key moments, the best soldiers and what every unit type did. */
export function renderBattleReport(host: HTMLElement, options: BattleReportOptions): void {
  const { data, viewer, color, art } = options, last = data.samples.length - 1;
  host.replaceChildren();
  host.classList.add('battle-report');
  if (last < 1) { host.append(make('p', 'report-note', 'This match was too short for a report.')); return; }
  const start = data.samples[0].time, span = Math.max(1, data.endTime - start), moments = keyMoments(data);
  const across = (time: number) => Math.max(0, Math.min(1, (time - start) / span));
  const name = (side: Side) => `${data.players[side].name}${side === viewer && options.played ? ' (you)' : ''}`;
  const chip = (side: Side) => {
    const svg = makeSvg('svg', { viewBox: '-1.2 -1.2 2.4 2.4', class: 'report-chip', 'aria-hidden': 'true' });
    svg.append(makeSvg('polygon', { points: MARKER_SHAPES[side % MARKER_SHAPES.length].map(point => point.join(',')).join(' '), fill: color(side) }));
    return svg;
  };
  const show = (moment: { tick: number; x?: number; y?: number; level?: number }) => options.watch?.(moment);

  // Timeline -------------------------------------------------------------
  const timeline = make('section', 'report-timeline'), head = make('div', 'report-head'), tabs = make('div', 'report-tabs');
  timeline.setAttribute('aria-label', 'Timeline');
  tabs.setAttribute('role', 'group');
  tabs.setAttribute('aria-label', 'Show over time');
  const description = make('p', 'report-description');
  let metric: Metric = 'army', series = new Map<Side, number[]>(), top = 1, cursor = last;
  const metricButtons = METRICS.map(({ id, label }) => {
    const tab = button('', () => { metric = id; draw(); });
    tab.textContent = label;
    tabs.append(tab);
    return tab;
  });
  head.append(tabs, description);

  const readout = make('div', 'report-readout'), readTime = make('b', 'report-time'), values = new Map<Side, HTMLElement>();
  readout.append(readTime);
  for (const side of data.known) {
    const item = make('span', 'report-player'), value = make('b');
    const dash = makeSvg('svg', { viewBox: '0 0 26 4', class: 'report-dash', 'aria-hidden': 'true' });
    dash.append(makeSvg('line', { x1: 0, y1: 2, x2: 26, y2: 2, stroke: color(side), 'stroke-dasharray': DASHES[side % DASHES.length] }));
    item.append(chip(side), dash, make('span', '', name(side)), value);
    values.set(side, value);
    readout.append(item);
  }

  const chart = make('div', 'report-chart'), strip = make('div', 'report-strip'), plot = make('div', 'report-plot'), axis = make('div', 'report-axis');
  const svg = makeSvg('svg', { viewBox: `0 0 ${WIDTH} ${HEIGHT}`, preserveAspectRatio: 'none', 'aria-hidden': 'true' });
  const grid = makeSvg('g', { class: 'report-grid' }), lines = makeSvg('g', { class: 'report-lines' }), crosshair = make('i', 'report-crosshair');
  for (const part of [0, .5, 1]) grid.append(makeSvg('line', { x1: 0, x2: WIDTH, y1: HEIGHT * part, y2: HEIGHT * part }));
  svg.append(grid, lines);
  const scale = [make('span'), make('span'), make('span', '', '0')], dots = new Map<Side, HTMLElement>();
  const scales = make('div', 'report-scale');
  scales.append(...scale);
  plot.append(svg, crosshair);
  for (const side of data.known) { const dot = make('i', 'report-dot'); dot.style.background = color(side); dots.set(side, dot); plot.append(dot); }
  plot.tabIndex = 0;
  plot.setAttribute('role', 'slider');
  plot.setAttribute('aria-label', 'Battle time');
  plot.setAttribute('aria-valuemin', '0');
  plot.setAttribute('aria-valuemax', String(Math.round(span)));
  for (const part of [0, .25, .5, .75, 1]) {
    const label = make('span', '', matchDuration(start + span * part));
    label.style.left = `${part * 100}%`;
    axis.append(label);
  }

  // Markers sit in rows, so two moments close together both stay readable.
  const rows: number[] = [], markers = new Map<StoryMoment, HTMLElement>(), listed = new Map<StoryMoment, HTMLElement>();
  const highlight = (moment: StoryMoment, on: boolean) => { markers.get(moment)?.classList.toggle('lit', on); listed.get(moment)?.classList.toggle('lit', on); };
  const follow = (node: HTMLElement, moment: StoryMoment) => {
    for (const [event, on] of [['pointerenter', true], ['pointerleave', false], ['focus', true], ['blur', false]] as const) node.addEventListener(event, () => {
      highlight(moment, on);
      point(on ? nearest(moment.time) : last);
    });
  };
  for (const moment of moments) {
    const at = across(moment.time), marker = options.watch ? button('report-marker', () => show(moment)) : make('span', 'report-marker');
    let row = rows.findIndex(end => at - end > .028);
    if (row < 0) row = rows.length < 3 ? rows.length : rows.indexOf(Math.min(...rows));
    rows[row] = at;
    marker.dataset.kind = moment.kind;
    marker.style.left = `${at * 100}%`;
    marker.style.setProperty('--row', String(row));
    if (moment.side !== undefined) marker.style.setProperty('--player', color(moment.side));
    marker.title = `${matchDuration(moment.time)} ${moment.title}`;
    // The list of key moments holds the same buttons for the keyboard and for screen readers.
    marker.tabIndex = -1;
    marker.setAttribute('aria-hidden', 'true');
    marker.append(icon(moment.kind));
    follow(marker, moment);
    markers.set(moment, marker);
    strip.append(marker);
  }
  strip.style.setProperty('--rows', String(Math.max(1, rows.length)));
  chart.append(strip, scales, plot, axis);

  function nearest(time: number): number {
    let best = 0;
    data.samples.forEach((sample, index) => { if (Math.abs(sample.time - time) < Math.abs(data.samples[best].time - time)) best = index; });
    return best;
  }
  function point(index: number) {
    cursor = Math.max(0, Math.min(last, index));
    const { time } = data.samples[cursor], at = `${across(time) * 100}%`;
    crosshair.style.left = at;
    readTime.textContent = matchDuration(time);
    for (const side of data.known) {
      const value = series.get(side)![cursor], dot = dots.get(side)!;
      values.get(side)!.textContent = count(value);
      dot.style.left = at;
      dot.style.top = `${(1 - value / top) * 100}%`;
    }
    plot.setAttribute('aria-valuenow', String(Math.round(time - start)));
    plot.setAttribute('aria-valuetext', `${matchDuration(time)}. ${METRICS.find(item => item.id === metric)!.label}: ${data.known.map(side => `${name(side)} ${count(series.get(side)![cursor])}`).join(', ')}`);
  }
  function draw() {
    series = new Map(data.known.map(side => [side, metricSeries(data, metric, side)]));
    top = axisTop(Math.max(...[...series.values()].flat()));
    description.textContent = METRICS.find(item => item.id === metric)!.description;
    metricButtons.forEach((tab, index) => tab.setAttribute('aria-pressed', String(METRICS[index].id === metric)));
    scale[0].textContent = count(top);
    scale[1].textContent = count(top / 2);
    lines.replaceChildren(...data.known.map(side => makeSvg('polyline', {
      points: series.get(side)!.map((value, index) => `${(across(data.samples[index].time) * WIDTH).toFixed(1)},${((1 - value / top) * HEIGHT).toFixed(1)}`).join(' '),
      stroke: color(side), 'stroke-dasharray': DASHES[side % DASHES.length], 'data-side': side, ...(side === viewer ? { class: 'own' } : {}),
    })));
    fillTable();
    point(cursor);
  }
  const timeAt = (event: PointerEvent | MouseEvent) => {
    const box = plot.getBoundingClientRect();
    return start + span * Math.max(0, Math.min(1, (event.clientX - box.left) / Math.max(1, box.width)));
  };
  plot.addEventListener('pointermove', event => point(nearest(timeAt(event))));
  plot.addEventListener('pointerleave', () => { if (document.activeElement !== plot) point(last); });
  const watchCursor = () => { const { tick } = data.samples[cursor]; if (tick < data.endTick) show({ tick }); };
  if (options.watch) {
    plot.classList.add('seekable');
    plot.addEventListener('click', event => { point(nearest(timeAt(event))); watchCursor(); });
  }
  plot.addEventListener('keydown', event => {
    const steps: Record<string, number> = { ArrowLeft: -1, ArrowDown: -1, ArrowRight: 1, ArrowUp: 1, PageDown: -10, PageUp: 10, Home: -Infinity, End: Infinity };
    if (event.key in steps) point(cursor + steps[event.key]);
    else if (event.key === 'Enter' && options.watch) watchCursor();
    else return;
    event.preventDefault();
    event.stopPropagation();
  });

  const words = make('details', 'report-words'), table = make('table');
  words.append(make('summary', '', 'Show the chart as a table'), table);
  function fillTable() {
    const titles = make('tr'), body: HTMLElement[] = [], step = Math.max(1, Math.ceil(last / TABLE_ROWS));
    for (const title of ['Time', ...data.known.map(name)]) { const cell = make('th', '', title); cell.scope = 'col'; titles.append(cell); }
    for (let index = 0; index < last + step; index += step) {
      const at = Math.min(index, last), row = make('tr'), time = make('th', '', matchDuration(data.samples[at].time));
      time.scope = 'row';
      row.append(time, ...data.known.map(side => make('td', '', count(series.get(side)![at]))));
      body.push(row);
    }
    table.setAttribute('aria-label', description.textContent!);
    table.replaceChildren(titles, ...body);
  }
  timeline.append(head, readout, chart, words);

  // Key moments ----------------------------------------------------------
  const story = make('section', 'report-moments'), list = make('ol');
  story.append(make('h3', '', 'Key moments'), list);
  if (options.watch && moments.length) story.append(make('p', 'report-hint', 'Choose a moment to watch it in the replay.'));
  if (!moments.length) list.append(make('li', 'report-note', data.samples[0]?.time > 5 ? `Nothing of note since ${matchDuration(data.samples[0].time)}, where this record begins.` : 'Nobody drew a sword.'));
  for (const moment of moments) {
    const item = make('li'), row = options.watch ? button('report-moment', () => show(moment)) : make('div', 'report-moment');
    if (moment.side !== undefined) row.style.setProperty('--player', color(moment.side));
    row.dataset.kind = moment.kind;
    const text = make('span');
    text.append(make('b', '', moment.title), make('small', '', moment.detail));
    row.append(make('time', '', matchDuration(moment.time)), icon(moment.kind), text);
    follow(row, moment);
    listed.set(moment, row);
    item.append(row);
    list.append(item);
  }

  // Best soldiers and awards -----------------------------------------------
  const honours = make('section', 'report-honours'), best = bestSoldier(data), own = data.known.includes(viewer) ? bestSoldier(data, viewer) : undefined;
  const soldier = (title: string, record: UnitRecord) => {
    const card = make('div', 'report-soldier'), picture = make('img'), text = make('div'), label = make('h3', '', title), who = make('p', 'report-soldier-name');
    picture.src = art(record.id);
    picture.alt = '';
    who.append(chip(record.side), make('b', '', record.name), make('span', '', name(record.side)));
    const killed = record.kills ? [`${count(record.kills)} ${record.kills === 1 ? 'kill' : 'kills'}`] : [], razed = record.buildings ? [`${record.buildings} ${record.buildings === 1 ? 'building' : 'buildings'} destroyed`] : [];
    text.append(label, who,
      make('p', '', [...killed, ...razed, `${count(record.damage)} damage`].join(' · ')),
      make('small', '', `Destroyed ${count(record.killValue)} worth. ${record.died === null ? 'Survived the battle.' : `Fell at ${matchDuration(record.died)}.`}`));
    card.append(picture, text);
    return card;
  };
  if (best) honours.append(soldier('Best soldier', best));
  if (own && options.played && own.entity !== best?.entity) honours.append(soldier('Your best soldier', own));
  const won = awards(data);
  if (won.length) {
    const prizes = make('ul', 'report-awards');
    for (const award of won) {
      const item = make('li'), text = make('span'), who = make('span', 'report-award-name', name(award.side));
      const title = make('b', '', award.title);
      text.append(title, who, make('small', '', award.detail));
      item.append(chip(award.side), text);
      prizes.append(item);
    }
    honours.append(prizes);
  }

  // Units ------------------------------------------------------------------
  const units = make('section', 'report-units'), unitHead = make('div', 'report-head'), choice = make('select'), unitTable = make('table');
  choice.setAttribute('aria-label', 'Player');
  for (const side of data.known) { const option = make('option', '', name(side)); option.value = String(side); choice.append(option); }
  choice.value = String(data.known.includes(viewer) ? viewer : data.known[0]);
  unitHead.append(make('h3', '', 'Losses and kills'), choice);
  unitTable.setAttribute('aria-label', 'Losses and kills by unit type');
  const fillUnits = () => {
    const titles = make('tr'), rowsOf = data.tallies[Number(choice.value)] ?? [];
    for (const title of ['Type', 'Fielded', 'Lost', 'Kills', 'Destroyed']) { const cell = make('th', '', title); cell.scope = 'col'; titles.append(cell); }
    const shown = rowsOf.filter(tally => tally.fielded || tally.lost || tally.kills).sort((a, b) => Number(b.kind === 'unit') - Number(a.kind === 'unit') || b.killValue - a.killValue || b.fielded - a.fielded || a.name.localeCompare(b.name));
    unitTable.replaceChildren(titles, ...shown.map(unitRow));
  };
  const unitRow = (tally: UnitTally) => {
    const row = make('tr'), label = make('th'), picture = make('img');
    label.scope = 'row';
    picture.src = art(tally.id);
    picture.alt = '';
    picture.loading = 'lazy';
    label.append(picture, tally.name);
    row.append(label, make('td', '', tally.kind === 'unit' ? count(tally.fielded) : '–'), make('td', '', count(tally.lost)), make('td', '', count(tally.kills)), make('td', '', count(tally.killValue)));
    return row;
  };
  choice.addEventListener('change', fillUnits);
  fillUnits();
  const scroller = make('div', 'report-scroll');
  scroller.tabIndex = 0;
  scroller.setAttribute('role', 'region');
  scroller.setAttribute('aria-label', 'Losses and kills by unit type');
  scroller.append(unitTable);
  units.append(unitHead, scroller);

  const notes: string[] = [];
  if (data.known.length < data.players.length) notes.push('An online match shows only what the server sent you. Hidden enemy armies and incomes are left out.');
  if (data.startTime > 1) notes.push(`This record begins at ${matchDuration(data.startTime)}.`);
  const columns = make('div', 'report-columns');
  columns.append(story, honours, units);
  if (!honours.childElementCount) honours.remove();
  host.append(timeline, columns, ...notes.map(note => make('p', 'report-note', note)));
  draw();
}
