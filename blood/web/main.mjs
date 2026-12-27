import { Runtime } from './runtime.mjs';
import { Painter } from './painter.mjs';
import { connect } from './transport.mjs';

const canvas = document.querySelector('canvas');
const notice = document.getElementById('notice');
const profileKey = 'ovf-blood-profile-v1';
const replayKey = 'ovf-blood-replay-v1';
const saveKey = 'ovf-blood-battle-v1';

async function data(path) {
  const response = await fetch(path);
  if (!response.ok) throw new Error(`Cannot load ${path} (${response.status}).`);
  return response.arrayBuffer();
}

function installInput(game) {
  const keys = {
    Space: 32, Enter: 13, Tab: 9, Escape: 27, Backspace: 8, Period: 46, Minus: 45, Backquote: 96, PageUp: 133, PageDown: 134,
    ArrowLeft: 128, ArrowRight: 129, ArrowUp: 130, ArrowDown: 131,
    F2: 202, F3: 203, F4: 204, F5: 205, F6: 206, F8: 208, F9: 209,
  };
  const modifiers = e => Number(e.shiftKey) + 2 * Number(e.ctrlKey || e.metaKey);
  for (const kind of ['keydown', 'keyup']) {
    window.addEventListener(kind, e => {
      const key = keys[e.code] ?? (/^(Key[A-Z]|Digit\d)$/.test(e.code) ? e.code.at(-1).charCodeAt(0) : 0);
      if (!key) return;
      // A release always counts, or a key held into a chord would stick.
      if (kind === 'keydown' && (e.metaKey || e.ctrlKey) && !game.chord(key)) return;
      e.preventDefault();
      if (!e.repeat) game.input(kind === 'keydown' ? 4 : 5, 0, 0, key, modifiers(e));
    });
  }
  const points = new Map();
  let single, pinching = false, span = 0, previousTap;
  const distance = (a, b) => Math.hypot(a.x-b.x, a.y-b.y);
  const position = e => ({
    x: e.clientX * canvas.width / canvas.clientWidth,
    y: e.clientY * canvas.height / canvas.clientHeight,
  });
  const cancel = () => { game.input(6); points.clear(); single = undefined; pinching = false; };
  window.addEventListener('blur', cancel);
  canvas.addEventListener('pointercancel', cancel);
  canvas.addEventListener('contextmenu', e => e.preventDefault());
  canvas.addEventListener('pointerdown', e => {
    e.preventDefault();
    canvas.focus();
    canvas.setPointerCapture(e.pointerId);
    const p = position(e);
    points.set(e.pointerId, p);
    if (points.size > 1) {
      pinching = true;
      span = distance(...points.values());
      game.input(6);
      return;
    }
    const touch = e.pointerType === 'touch';
    const now = performance.now();
    const double = previousTap && now - previousTap.time < 350 && distance(previousTap, p) < 22 * devicePixelRatio;
    single = { ...p, time: now, button: e.button + 1, touch, moved: false, held: false };
    game.input(1, p.x, p.y, single.button, modifiers(e) | (touch ? 4 : 0) | (double ? 8 : 0));
  });
  canvas.addEventListener('pointermove', e => {
    const p = position(e);
    if (points.has(e.pointerId)) points.set(e.pointerId, p);
    if (pinching) {
      if (points.size === 2) {
        const [a,b] = points.values();
        const next = distance(a,b);
        if (span > 1) game.input(3, (a.x+b.x)/2, (a.y+b.y)/2, 0, 4, next/span - 1);
        span = next;
      }
      return;
    }
    if (single?.touch && !single.moved && distance(single, p) > 6 * devicePixelRatio) {
      single.moved = true;
      single.held = performance.now() - single.time > 340;
    }
    game.input(0, p.x, p.y, 0, modifiers(e) | (single?.touch ? 4 : 0) | (single?.held ? 2 : 0));
  });
  canvas.addEventListener('pointerup', e => {
    points.delete(e.pointerId);
    if (pinching) {
      if (!points.size) cancel();
      return;
    }
    if (!single) return;
    const p = position(e);
    game.input(2, p.x, p.y, single.button, modifiers(e) | (single.touch ? 4 : 0) | (single.held ? 2 : 0));
    previousTap = distance(single,p) < 10 * devicePixelRatio ? { ...p, time: performance.now() } : null;
    single = undefined;
  });
  canvas.addEventListener('wheel', e => {
    e.preventDefault();
    const p = position(e);
    game.input(3, p.x, p.y, 0, modifiers(e), Math.max(-0.35, Math.min(0.35, -e.deltaY * 0.0015)));
  }, { passive: false });
}

function download(blob, name) {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 30000);
}

function exchange(game) {
  const input = document.createElement('input');
  input.type = 'file';
  input.accept = '.json,application/json';
  async function open(file) {
    if (!file) return;
    const bytes = file.size <= 8 * 1024 * 1024 ? await file.arrayBuffer().catch(() => '') : '';
    if (game.handle !== null) game.load(-9, bytes);
  }
  input.onchange = () => { void open(input.files[0]); input.value = ''; };
  window.addEventListener('dragover', e => e.preventDefault());
  window.addEventListener('drop', e => { e.preventDefault(); void open(e.dataTransfer.files[0]); });
  return () => {
    if (game.chooseFile()) input.click();
    const payload = game.download();
    if (payload) {
      const split = payload.indexOf('\n');
      download(new Blob([payload.slice(split+1)], {type:'application/json'}), payload.slice(0,split));
    }
  };
}

function photo() {
  canvas.toBlob(blob => {
    if (!blob) return;
    download(blob, 'elderwood-' + Date.now() + '.png');
  });
}

function controller(game) {
  const indices = [0,1,2,3,4,5,8,9,14,15,12,13];
  let active = false;
  return dt => {
    let pad;
    try {
      if (document.hasFocus() && navigator.getGamepads) {
        pad = Array.from(navigator.getGamepads()).find(p => p && p.mapping === 'standard');
      }
    } catch { /* Gamepad access can be disabled by the embedding page. */ }
    if (!pad) {
      if (active) game.pad(-1, [], 0, 0);
      active = false;
      return;
    }
    active = true;
    const mask = indices.reduce((code, i, j) => code | (pad.buttons[i]?.pressed ? 1 << j : 0), 0);
    game.pad(mask, pad.axes, (pad.buttons[7]?.value ?? 0) - (pad.buttons[6]?.value ?? 0), dt);
  };
}

async function run() {
  const painter = new Painter(canvas);
  const [compiled, manifest, packed, score, stories, collection] = await Promise.all([
    data('./ovf.wasm').then(bytes => WebAssembly.instantiate(bytes)),
    data('./assets/manifest.json'), data('./sheets.bin'), data('./score.json'), data('./campaigns.json'), data('./community.json'),
  ]);
  const game = new Runtime(compiled.instance, Date.now() >>> 0);
  function localDay() {
    const d = new Date();
    return [d.getFullYear(), String(d.getMonth()+1).padStart(2,'0'), String(d.getDate()).padStart(2,'0')].join('-');
  }
  let today = localDay();
  game.load(-8, today);
  game.load(0, manifest);
  game.load(-3, score);
  game.load(-4, stories);
  for (const entry of JSON.parse(new TextDecoder().decode(collection))) {
    try { game.load(-10, JSON.stringify(entry)); }
    catch { console.warn('Skipped a community item that did not pass validation.'); }
  }
  let audio, nextSample = 0;
  const listen = () => {
    if (!window.AudioContext) return;
    audio ??= new AudioContext();
    if (audio.state === 'suspended') void audio.resume();
  };
  window.addEventListener('pointerdown', listen);
  window.addEventListener('keydown', listen);
  function play() {
    if (!audio || audio.state !== 'running') return;
    nextSample = Math.max(audio.currentTime, nextSample);
    while (nextSample < audio.currentTime + 0.10) {
      const chunk = audio.createBuffer(1, 1024, 24000);
      chunk.copyToChannel(game.samples(chunk.length), 0);
      const source = audio.createBufferSource();
      source.buffer = chunk;
      source.connect(audio.destination);
      source.start(nextSample);
      nextSample += chunk.duration;
    }
  }
  const { atlases, portraits } = JSON.parse(new TextDecoder().decode(manifest));
  let offset = 0;
  const sheets = new DataView(packed);
  for (let i = 0; i < atlases.length; i++) {
    const size = sheets.getUint32(offset, true);
    offset += 4;
    game.load(i + 1, new Uint8Array(packed, offset, size));
    offset += size;
  }
  try {
    const save = localStorage.getItem(saveKey);
    if (save) game.load(-1, save);
    const replay = localStorage.getItem(replayKey);
    if (replay) game.load(-6, replay);
    const profile = localStorage.getItem(profileKey);
    if (profile) game.load(-5, profile);
  } catch (error) { console.warn('Local saves unavailable', error); }
  await painter.preload([...Object.values(portraits), '/assets/scenery-forest.avif', '/assets/terrain-sheet.webp']);
  installInput(game);
  const transport = connect(game);
  const pollController = controller(game);
  const files = exchange(game);
  function persist() {
    const save = game.save();
    const profile = game.profile();
    const replay = game.recording();
    if (!save && !profile && !replay) return;
    try {
      if (profile) localStorage.setItem(profileKey, profile);
      if (save) localStorage.setItem(saveKey, save);
      if (replay) localStorage.setItem(replayKey, replay);
    } catch {
      if (!document.hidden) window.alert('This browser could not save your progress. Check local storage space and permissions.');
    }
  }
  let now = performance.now(), request = 0;
  const frame = timestamp => {
    try {
      const ratio = Math.min(2, devicePixelRatio);
      const w = Math.max(1, Math.round(canvas.clientWidth * ratio));
      const h = Math.max(1, Math.round(canvas.clientHeight * ratio));
      if (canvas.width !== w || canvas.height !== h) { canvas.width = w; canvas.height = h; }
      if (Math.floor(timestamp / 1000) !== Math.floor(now / 1000) && localDay() !== today) {
        today = localDay();
        game.load(-8,today);
      }
      const dt = Math.max(0, (timestamp - now) / 1000);
      pollController(dt);
      const buffer = game.frame(w, h, dt);
      painter.paint(buffer);
      if (game.capture()) photo();
      files();
      transport?.flush();
      play();
      persist();
      now = timestamp;
      request = requestAnimationFrame(frame);
    } catch (error) { fail(error); }
  };
  notice.hidden = true;
  frame(now);
  window.addEventListener('pagehide', event => {
    transport?.close();
    game.suspend();
    persist();
    if (!event.persisted) { cancelAnimationFrame(request); void audio?.close(); game.close(); }
  });
}

function fail(error) {
  console.error(error);
  notice.textContent = 'Could not run Orcs vs Fairies. Reload to try again. ' + error.message;
  notice.hidden = false;
}
run().catch(fail);
