import type { Phrase, Style } from './composer';
import type { StyleId } from './style-names';

const AEOLIAN = [0, 2, 3, 5, 7, 8, 10], PHRYGIAN = [0, 1, 3, 5, 7, 8, 10], DORIAN = [0, 2, 3, 5, 7, 9, 10];
const LYDIAN = [0, 2, 4, 6, 7, 9, 11], MIXOLYDIAN = [0, 2, 4, 5, 7, 9, 10], HARMONIC = [0, 2, 3, 5, 7, 8, 11], MAJOR = [0, 2, 4, 5, 7, 9, 11];
/** Minor with a raised fourth and sixth: neither sad nor settled. */
const CLOCKWORK = [0, 2, 3, 6, 7, 9, 10];

/** The last march home, in the major key, over the same two borrowed chords for everyone. The dominant leads to a tonic that lasts two bars. */
const triumph = (melody: readonly string[], home: '0M' | '0m' = '0M'): Phrase => ({ scale: MAJOR, chords: [home, '8M', '10M', '0M', '5M', '7Ms', '0M', '0M'], melody });
const FOUR = triumph(['5:1 5:.5 5:.5 8:2', '8:1.5 8:.5 8:2', '9:1.5 8:.5 9:2', '10:3 9:1', '8:1.5 10:.5 13:2', '11:1 9:1 11:2', '12:2 10:1 9:1', '8:4']);
const SIX = triumph(['5:2 5:1 8:3', '8:2 8:1 8:3', '9:2 8:1 9:3', '10:5 9:1', '8:2 10:1 13:3', '11:2 9:1 11:3', '12:3 10:2 9:1', '8:6']);

/** Iron and hide: war drums, low brass, a throat drone and a lone horn. */
const ironclad: Style = {
  tonic: 38, scale: PHRYGIAN, beats: 4, tempo: 80, battleTempo: 100, ending: { victory: 1.08, defeat: 1.12 },
  calm: [
    { chords: [1, 1, 2, 1, 6, 7, 2, 1], melody: ['1:1.5 2:.5 1:2', '5:1.5 4:.5 3:2', '4:1 6:1.5 5:.5 4:1', '3:1 2:1 1:2', '6:1.5 5:.5 6:1 8:1', '7:2 4:1 2:1', '4:1.5 3:.5 2:2', '1:3 r:1'] },
    { chords: [1, 6, 4, 1, 1, 6, 2, 1], melody: ['r:2 1:1 3:1', '6:3 5:1', '4:1.5 5:.5 6:1 4:1', '5:3 r:1', 'r:2 5:1 7:1', '8:2 6:2', '4:1 2:1 4:1 6:1', '5:1 3:1 1:2'] },
    { chords: [1, 1, 1, 2, 1, 1, 7, 1] },
    { chords: [4, 1, 2, 1, 4, 1, 7, 1], melody: ['8:1.5 7:.5 6:2', '5:3 r:1', '6:1.5 5:.5 4:1 2:1', '3:2 1:2', '4:1 6:1 8:2', '7:1 5:1 3:2', '4:1 3:1 2:1 4:1', '1:3 r:1'] },
  ],
  tension: [{ chords: [1, 2, 1, 2] }, { chords: [1, 1, 7, 2] }],
  battle: [
    { chords: [1, 1, 2, 1, 6, 7, 2, 1], melody: ['1:.75 1:.25 3:1 5:1 4:1', '5:1.5 4:.5 3:1 1:1', '4:.75 4:.25 6:1 4:1 2:1', '1:2 r:2', '6:.75 6:.25 8:1 6:1 5:1', '7:1 4:1 7:2', '6:1 4:1 2:1 4:1', '1:1 r:3'], breaks: { 3: '8..8..8.', 7: '8.8.8...' } },
    { chords: [1, 2, 1, 7, 1, 2, 7, 1], melody: ['8:1.5 7:.5 5:2', '6:1.5 5:.5 4:2', '5:1 3:1 5:1 8:1', '7:2 4:2', '8:1.5 7:.5 5:2', '6:1 8:1 9:2', '7:1 4:1 2:1 4:1', '5:1 3:1 1:2'] },
    { chords: [1, '2s', '6m', '7M'], melody: ['5:.75 5:.25 3:1 r:2', '6:.75 6:.25 4:1 r:2', '8:1.5 7:.5 6:1 r:1', 'r:4'], breaks: { 3: '8..88.8.' } },
    { chords: [1, 1, 6, 7, '2s', 2], breaks: { 5: '8.88..8.' } },
  ],
  victory: FOUR,
  defeat: { chords: [1, 6, 4, 2, '0m'], melody: ['5:2 4:1 3:1', '6:3 5:1', '4:2 3:1 1:1', '2:4', '1:4'] },
  parts: {
    drone: { instrument: 'throat', mix: { calm: .32, tension: .5, battle: .38 }, room: .3, steady: true, play: { kind: 'drone', notes: [0], bars: 2 } },
    fifth: { instrument: 'cello', mix: { calm: .24, tension: .34, battle: .2 }, room: .3, steady: true, pan: -.2, play: { kind: 'pad', low: 45, voices: 2 } },
    bass: { instrument: 'brass', mix: { calm: .36, tension: .28 }, room: .2, pan: .15, play: { kind: 'bass', low: 33, rhythms: ['7.......5.......', '7.....4.6.......', '8..5..7.a..5..6.', '7...........5.6.'], close: ['7...5...e.......', '6.......8.......'] } },
    boar: { instrument: 'brass', mix: { battle: 1.05 }, room: .2, pan: .15, steady: true, play: { kind: 'riff', low: 33, hold: .55, figures: ['1.1.1.01', '1..11.3.', '1.1.5.01', '1.11..01'] } },
    drum: { instrument: 'wardrum', mix: { calm: .5, tension: .75, battle: 1.12 }, room: .35, steady: true, play: { kind: 'drum', rhythms: ['8.......6.....4.', '8.....5.7.......', '8.......7...5.4.'], fill: '8...5.5.7.6.7.8.' } },
    toms: { instrument: 'tom', mix: { tension: .22, battle: .62 }, room: .25, pan: -.25, play: { kind: 'drum', rhythms: ['..4.5.4d..4.5d4d', '4.45..4d4.45.d4.', '..44d.4.5.44d.6.'], fill: '4d4d5d5d6e6e7f8g', notes: [58, 64] } },
    bones: { instrument: 'clatter', mix: { calm: .13, tension: .2, battle: .3 }, room: .2, pan: .45, rests: .4, play: { kind: 'drum', takes: 5, rhythms: ['....6...........', '............5.3.', '....5.....4.....', '..........6.....'] } },
    horn: { instrument: 'horn', mix: { calm: .62 }, room: .5, pan: .1, play: { kind: 'lead', octave: 1 } },
    warband: { instrument: 'brass', mix: { battle: .68 }, room: .3, play: { kind: 'lead', octave: 1 } },
    stabs: { instrument: 'brass', mix: { battle: .26 }, room: .3, pan: -.15, play: { kind: 'stab', low: 50, voices: 3, hold: .5, rhythms: ['8.....6.........', '8.........6.7...'] } },
    warriors: { instrument: 'hum', mix: { tension: .14, battle: .3 }, room: .5, play: { kind: 'pad', low: 50, voices: 3 } },
  },
};

/** Leaf and moonlight: harp, flute and quiet strings in a light six. */
const wildCourt: Style = {
  tonic: 43, scale: LYDIAN, beats: 6, tempo: 156, battleTempo: 198, ending: { victory: .84, defeat: .78 },
  calm: [
    { chords: [1, 2, 1, 5, 6, 2, 5, 1], melody: ['5:3 3:1 4:1 5:1', '6:2 4:1 6:3', '8:2 7:1 5:3', '7:2 5:1 2:3', '3:2 5:1 6:2 8:1', '9:3 6:3', '7:2 9:1 7:1 6:1 5:1', '8:5 r:1'] },
    { chords: [6, 5, 1, 2, 6, 3, 2, 1], melody: ['r:1 3:1 6:1 8:3', '7:2 9:1 7:3', '5:1 8:1 10:1 12:3', '11:2 9:1 6:3', '10:2 8:1 6:3', '7:2 5:1 3:3', '4:2 6:1 9:3', '8:5 r:1'] },
    { chords: [1, 3, 6, 2, 1, 3, 5, 1] },
    { chords: [1, 5, 6, 3, 2, 6, 2, 5], melody: ['8:1 9:1 8:1 5:3', '7:3 9:3', '8:2 6:1 3:3', '5:2 3:1 7:3', '6:1 7:1 6:1 4:3', '3:2 6:1 8:3', '9:2 8:1 6:3', '7:5 r:1'] },
  ],
  tension: [{ chords: [6, 6, 3, 2] }, { chords: [3, 6, 3, 5] }],
  battle: [
    { chords: [6, 2, '8M', '4Ms', 6, '4M'], melody: ['6:1 8:1 10:1 13:3', '11:2 9:1 6:3', '10:2 12:1 10:2 8:1', '7:5 r:1', '6:1 8:1 10:1 13:3', '12:1 r:5'], breaks: { 5: '8.8..8' } },
    { chords: [6, '5m', 2, '4Ms'], melody: ['13:2 12:1 10:3', '8:2 10:1 8:3', '9:2 11:1 13:3', '11:2 r:4'], breaks: { 3: '8..8.8' } },
    { chords: [6, 5, 2, 6, 1, 5, '5m', '4Ms'], melody: ['10:2 8:1 10:2 r:1', '9:2 7:1 9:2 r:1', '11:2 9:1 6:1 9:1 11:1', '10:2 r:1 8:2 r:1', '12:2 10:1 8:2 r:1', '9:2 7:1 5:2 r:1', '8:1 10:1 12:1 13:2 r:1', '11:3 r:3'], breaks: { 3: '8..8..', 7: '8..8.8' } },
    { chords: [3, 3, 6, 6, '8M', '4M'], breaks: { 5: '8.88.8' } },
  ],
  victory: SIX,
  defeat: { chords: [6, 3, 2, 3, 6], melody: ['10:3 8:3', '7:2 5:1 3:3', '6:3 4:3', '5:3 3:3', '6:6'] },
  parts: {
    strings: { instrument: 'strings', mix: { calm: .14, tension: .22, battle: .17 }, room: .45, steady: true, play: { kind: 'pad', low: 55, voices: 4 } },
    ground: { instrument: 'cello', mix: { calm: .38, tension: .44 }, room: .3, pan: .2, steady: true, play: { kind: 'bass', low: 38, rhythms: ['6.....', '6..d..', '6...5.'], close: ['6..5..', '6..e.5'] } },
    spur: { instrument: 'cello', mix: { battle: .7 }, room: .25, pan: .2, steady: true, play: { kind: 'riff', low: 38, hold: 1.5, figures: ['1..1.0', '1..1..', '1..3.1', '1..5..'] } },
    harp: { instrument: 'harp', mix: { calm: .42, tension: .34 }, room: .4, pan: -.25, steady: true, rests: .14, play: { kind: 'arp', low: 55, roam: 5, hold: 2.5, shapes: [[0, 2, 3, 5, 3, 2], [0, 2, 4, 5, 4, 2], [0, 1, 3, 4, 6, 4], [0, 3, 5, -1, 4, 2]] } },
    thicket: { instrument: 'harp', mix: { battle: .42 }, room: .35, pan: -.25, rests: .25, play: { kind: 'arp', low: 50, hold: 2, roam: 5, shapes: [[0, 2, 3, 4, 3, 2], [0, 1, 3, 4, 3, 1], [0, 2, 4, 3, 2, -1]] } },
    /** Breath above the chase, so that it stays a hunt by moonlight and never a dance. */
    mist: { instrument: 'hollow', mix: { battle: .2 }, room: .6, pan: .3, play: { kind: 'arp', low: 67, hold: 3, shapes: [[0, -1, -1, 2, -1, -1], [2, -1, -1, 1, -1, -1]] } },
    dew: { instrument: 'chime', rests: .25, mix: { calm: .16, tension: .12 }, room: .7, pan: .4, play: { kind: 'arp', low: 79, hold: 4, shapes: [[-1, -1, 2, -1, -1, -1], [3, -1, -1, -1, 1, -1], [-1, -1, -1, 4, -1, -1]] } },
    flute: { instrument: 'flute', mix: { calm: .56 }, room: .5, pan: .12, play: { kind: 'lead', octave: 2, turn: 0 } },
    viol: { instrument: 'cello', mix: { calm: .66 }, room: .45, pan: -.1, play: { kind: 'lead', octave: 1, turn: 1 } },
    hunt: { instrument: 'flute', mix: { battle: .6 }, room: .35, pan: .1, play: { kind: 'lead', octave: 2 } },
    riders: { instrument: 'strings', mix: { tension: .12, battle: .19 }, room: .3, pan: -.15, play: { kind: 'stab', low: 55, voices: 2, hold: 1.2, rhythms: ['7..5..', '7..6.5'] } },
    drum: { instrument: 'framedrum', mix: { calm: .22, tension: .5, battle: .8 }, room: .25, play: { kind: 'drum', rhythms: ['8..5.4', '8.45..', '8..545'], fill: '8.5656' } },
    leaves: { instrument: 'shaker', mix: { calm: .1, tension: .16, battle: .26 }, room: .15, pan: .35, play: { kind: 'drum', rhythms: ['5.36.3', '535635'] } },
    hooves: { instrument: 'tom', mix: { battle: .5 }, room: .2, pan: -.2, play: { kind: 'drum', rhythms: ['7..7.6', '7.67..'], fill: '7.7777', notes: [62] } },
  },
};

/** Under the mountain: anvils on the beat, men's voices and low strings. */
const deepforge: Style = {
  tonic: 36, scale: DORIAN, beats: 4, tempo: 74, battleTempo: 94, ending: { victory: .92, defeat: 1.06 },
  calm: [
    { chords: [1, 7, 4, 1, 3, 7, 4, 1], melody: ['1:1 3:1 5:2', '4:1.5 3:.5 2:2', '1:1 4:1 6:1.5 5:.5', '5:3 r:1', '7:1.5 6:.5 5:1 3:1', '4:2 2:2', '6:1 5:.5 4:.5 6:1 4:1', '5:1 3:1 1:2'] },
    { chords: [1, 4, 1, 7, 1, 4, 5, 1], melody: ['5:2 3:1 5:1', '6:2 4:2', '5:1 3:1 1:2', '2:3 r:1', '5:2 7:1 8:1', '8:1.5 7:.5 6:2', '5:1 7:1 9:1 7:1', '8:3 r:1'] },
    { chords: [1, 1, 4, 4, 7, 7, 1, 1] },
    { chords: [3, 7, 1, 1, 4, 3, 5, 1], melody: ['5:1.5 3:.5 5:1 7:1', '9:2 7:2', '8:3 7:1', '5:3 r:1', '6:1.5 8:.5 6:1 4:1', '5:1 3:1 7:2', '5:1 4:1 2:2', '1:3 r:1'] },
  ],
  tension: [{ chords: [1, 7, 1, 4] }, { chords: [1, 1, 5, 7] }],
  battle: [
    { chords: [1, 7, 4, 1, 3, 7, 5, 1], melody: ['8:.5 8:.5 7:1 5:2', '4:.5 4:.5 7:1 9:2', '8:1 6:1 4:1 6:1', '5:3 r:1', '7:.5 7:.5 5:1 3:1 5:1', '4:1 7:1 9:2', '7:1 5:1 9:1 7:1', '8:1 r:3'], breaks: { 3: '8...8.8.', 7: '8.8.8...' } },
    { chords: [1, '8Ms', 4, '7M'], melody: ['8:.5 8:.5 7:1 5:1 r:1', '8:.5 8:.5 10:1 8:1 r:1', '11:1 10:1 8:1 6:1', '5:2 r:2'], breaks: { 3: '8..8..8.' } },
    { chords: [1, 4, 1, 7, 3, 4, 5, 1], melody: ['5:1.5 5:.5 8:2', '6:1.5 5:.5 4:2', '3:1 5:1 8:1 5:1', '7:2 4:2', '10:1.5 9:.5 7:2', '8:1 6:1 8:2', '9:1 7:1 5:1 7:1', '8:3 r:1'] },
    { chords: [1, 1, 7, 7, '8Ms', '7M'], breaks: { 5: '8.8.88..' } },
  ],
  victory: FOUR,
  defeat: { chords: [1, 5, 7, 4, '0m'], melody: ['5:2 3:2', '2:2 7:2', '4:2 2:2', '1:2 4:2', '1:4'] },
  parts: {
    halls: { instrument: 'choir', mix: { calm: .13, tension: .2, battle: .16, victory: .1 }, room: .6, steady: true, play: { kind: 'pad', low: 52, voices: 3 } },
    ground: { instrument: 'cello', mix: { calm: .5, tension: .5 }, room: .3, pan: .18, steady: true, play: { kind: 'bass', low: 36, rhythms: ['7...5...6...e...', '7.....5.6.......', '7...d...6...5...', '7.......6...d...'], close: ['7...e...8.......', '7.......6.5.4...'] } },
    delve: { instrument: 'cello', mix: { battle: .95 }, room: .2, pan: .18, steady: true, play: { kind: 'riff', low: 36, hold: .55, figures: ['1.1.1.1.', '1.110.1.', '1.5.3.1.', '1.1.1.01'] } },
    anvil: { instrument: 'anvil', rests: .4, mix: { calm: .15, tension: .15, battle: .25 }, room: .4, pan: .4, play: { kind: 'drum', rhythms: ['....6.......d...', '............6...', '................'], fill: '....d...6...7...', notes: [62, 55] } },
    hammer: { instrument: 'timpani', mix: { calm: .42, tension: .5, battle: .7 }, room: .35, pan: -.1, steady: true, play: { kind: 'bass', low: 40, rhythms: ['8.......6.......', '8.......5.....4.'] } },
    cellar: { instrument: 'horn', mix: { calm: .55 }, room: .45, pan: -.1, play: { kind: 'lead', octave: 1, turn: 0 } },
    elder: { instrument: 'cello', mix: { calm: .62 }, room: .4, pan: .1, play: { kind: 'lead', octave: 1, turn: 1 } },
    lute: { instrument: 'lute', mix: { calm: .32, tension: .24 }, room: .25, pan: -.38, play: { kind: 'arp', low: 48, hold: 1.5, shapes: [[0, -1, 2, 3, 1, -1, 2, -1], [0, 2, 3, -1, 2, 1, -1, 2], [0, -1, -1, 2, 3, -1, 2, 1]] } },
    shieldwall: { instrument: 'brass', mix: { battle: .76 }, room: .3, play: { kind: 'lead', octave: 1 } },
    wall: { instrument: 'brass', mix: { tension: .14, battle: .24 }, room: .3, pan: -.2, play: { kind: 'stab', low: 48, voices: 3, hold: .75, rhythms: ['8...6...7...6...', '8.....6.7.......'] } },
    march: { instrument: 'wardrum', mix: { tension: .4, battle: .8 }, room: .3, play: { kind: 'drum', rhythms: ['8...4...7...4.4.', '8...4.4.7...4...'], fill: '8...6.6.7.7.8.8.' } },
    boots: { instrument: 'tom', mix: { battle: .42 }, room: .2, pan: .25, play: { kind: 'drum', rhythms: ['..5.5.5...5.5.5d', '..5.5.55..5.5.5.'], notes: [57, 62] } },
  },
};

/** A procession for the dead: bells, drones and a hollow dulcimer. */
const ashenHost: Style = {
  tonic: 35, scale: HARMONIC, beats: 4, tempo: 56, battleTempo: 86, ending: { victory: .97, defeat: 1.02 },
  calm: [
    { chords: [1, 6, 4, 5, 1, 6, '1M', 1], melody: ['5:2 6:1 5:1', '3:3 1:1', '4:2 6:1 4:1', '5:3 r:1', '8:2 7:1 8:1', '6:2 3:2', '4:2 1:2', '1:3 r:1'] },
    { chords: [1, 1, 4, 1, 6, 4, 5, 1], melody: ['r:1 1:1 2:1 3:1', '5:3 r:1', '6:1.5 5:.5 4:2', '3:3 r:1', 'r:1 3:1 6:1 8:1', '8:1.5 6:.5 4:2', '5:1 4:1 2:2', '1:3 r:1'] },
    { chords: [1, 1, '1M', 1, 1, 4, 5, 5] },
    { chords: [6, 1, 4, 1, '1M', 1, 5, 1], melody: ['8:2 6:2', '5:3 3:1', '4:1 6:1 8:2', '5:3 r:1', '6:2 4:2', '5:2 3:2', '7:2 5:1 2:1', '1:3 r:1'] },
  ],
  tension: [{ chords: [1, '1M', 1, 5] }, { chords: [1, 4, '1M', 1] }],
  battle: [
    { chords: [1, 6, 4, 5, 1, '1M', 5, 1], melody: ['8:1 7:.5 8:.5 5:2', '6:1 5:.5 6:.5 3:2', '4:.5 6:.5 8:1 6:1 4:1', '5:3 r:1', '8:1 9:.5 10:.5 8:2', '8:1 6:1 4:2', '7:1 5:1 2:1 5:1', '8:1 r:3'], breaks: { 3: '8...8.8.', 7: '8.8.....' } },
    { chords: [1, '1Ms', 4, '7M'], melody: ['8:.5 9:.5 8:1 5:1 r:1', '8:.5 6:.5 4:2 r:1', '8:1 6:1 4:1 r:1', '5:2 r:2'], breaks: { 3: '8..8..8.' } },
    { chords: [1, 1, 6, 6, 4, 4, 5, 5], melody: ['1:.5 3:.5 5:1 8:2', '7:1 8:1 5:2', '6:.5 8:.5 10:1 8:2', '6:3 r:1', '4:.5 6:.5 8:1 11:2', '10:1 8:1 6:2', '9:1.5 8:.5 7:2', '5:3 r:1'] },
    { chords: [1, 1, '1M', '1Ms', 4, '7M'], breaks: { 5: '8.....88' } },
  ],
  victory: triumph(['5:1 5:.5 5:.5 8:2', '8:3 r:1', '9:1.5 8:.5 9:2', '10:4', '8:1.5 10:.5 13:2', '11:2 9:2', '10:2 9:2', '8:4'], '0m'),
  defeat: { chords: [1, 4, '1M', 5, '0m'], melody: ['5:2 3:2', '4:2 1:2', '6:2 4:2', '5:2 2:2', '1:4'] },
  parts: {
    drone: { instrument: 'hum', mix: { calm: .26, tension: .32, battle: .18 }, room: .6, steady: true, play: { kind: 'drone', notes: [12, 19], bars: 2 } },
    crypt: { instrument: 'strings', mix: { calm: .16, tension: .26, battle: .17 }, room: .6, steady: true, play: { kind: 'pad', low: 47, voices: 3 } },
    bell: { instrument: 'bell', mix: { calm: .55, tension: .5, battle: .6 }, room: .7, pan: -.15, steady: true, play: { kind: 'bass', low: 47, rhythms: ['8.......', '8.....4.', '7...d...'] } },
    knell: { instrument: 'chime', mix: { calm: .15, tension: .12 }, room: .8, pan: .45, play: { kind: 'arp', low: 71, hold: 3, shapes: [[-1, -1, -1, 2, -1, -1, -1, -1], [-1, -1, -1, -1, -1, 3, -1, 1], [-1, 4, -1, -1, -1, -1, -1, -1]] } },
    vigil: { instrument: 'hollow', mix: { calm: .58 }, room: .75, pan: .15, play: { kind: 'lead', octave: 2, turn: 0 } },
    mourner: { instrument: 'choir', mix: { calm: .42 }, room: .7, pan: -.1, play: { kind: 'lead', octave: 1, turn: 1 } },
    cobweb: { instrument: 'hollow', mix: { calm: .16, tension: .2, battle: .2 }, room: .7, pan: -.4, rests: .25, play: { kind: 'arp', low: 59, hold: 1.6, roam: 5, shapes: [[0, -1, 2, -1, 3, -1, 1, -1], [3, -1, -1, 2, -1, 1, -1, -1], [-1, -1, 1, -1, 2, -1, -1, 0]] } },
    bass: { instrument: 'cello', mix: { calm: .3, tension: .34 }, room: .3, pan: .15, play: { kind: 'bass', low: 35, rhythms: ['7...5...', '7..56...', '7.......'], close: ['7.5.6...', '6...e...'] } },
    pall: { instrument: 'cello', mix: { battle: 1.1 }, room: .3, pan: .15, steady: true, play: { kind: 'riff', low: 35, hold: .55, figures: ['1.1.3.1.', '1.11.5.1', '1..1..11', '1.1.1.35'] } },
    host: { instrument: 'choir', mix: { battle: .52 }, room: .5, play: { kind: 'lead', octave: 1 } },
    blade: { instrument: 'hollow', mix: { battle: .42 }, room: .45, pan: .2, play: { kind: 'lead', octave: 2 } },
    bones: { instrument: 'bones', mix: { calm: .08, tension: .17, battle: .26 }, room: .4, pan: .4, rests: .4, play: { kind: 'drum', takes: 5, rhythms: ['....5...........', '..........5..3..', '..4.........5...', '.......4........'] } },
    grave: { instrument: 'wardrum', mix: { calm: .34, tension: .6, battle: .85 }, room: .5, steady: true, play: { kind: 'drum', rhythms: ['8.........5.....', '8.....5...6.....', '8.......4.6...5.'], fill: '8...6...7.7.8.8.' } },
    march: { instrument: 'framedrum', mix: { tension: .2, battle: .5 }, room: .3, pan: -.2, play: { kind: 'drum', rhythms: ['..5.6.5...5.6.55', '..5.6...5.5.6.5.'] } },
  },
};

/** The returning tide: strings that rise and fall in a slow six, a lute and shells. */
const tideborn: Style = {
  tonic: 40, scale: MIXOLYDIAN, beats: 6, tempo: 132, battleTempo: 174, ending: { victory: .97, defeat: .9 },
  calm: [
    { chords: [1, 7, 4, 1, 6, 4, 7, 1], melody: ['1:2 3:1 5:3', '7:2 6:1 4:3', '6:2 5:1 4:1 5:1 6:1', '5:5 r:1', '8:2 6:1 3:3', '4:1 5:1 6:1 8:3', '7:2 4:1 2:3', '1:5 r:1'] },
    { chords: [6, 5, 4, 1, 6, 5, 7, 1], melody: ['r:3 6:1 8:1 10:1', '9:3 7:3', '8:2 6:1 4:3', '5:5 r:1', '10:2 8:1 6:3', '7:2 5:1 2:3', '4:2 7:1 9:3', '8:5 r:1'] },
    { chords: [1, 1, 4, 4, 7, 7, 4, 1] },
    { chords: [4, 1, 7, 4, 6, 1, 7, 1], melody: ['8:3 6:2 5:1', '5:2 3:1 1:3', '2:1 4:1 7:1 9:3', '8:5 r:1', '10:2 8:1 6:3', '8:2 5:1 3:3', '4:2 2:1 7:3', '8:5 r:1'] },
  ],
  tension: [{ chords: [6, 6, 5, 5] }, { chords: [6, 4, 6, 7] }],
  battle: [
    { chords: [6, 4, '5m', '4Ms', 6, '4M'], melody: ['6:1 8:1 10:1 13:2 r:1', '11:2 8:1 6:2 r:1', '8:1 r:1 8:1 11:3', '10:3 r:3', '10:1 8:1 6:1 8:2 10:1', '10:1 r:5'], breaks: { 5: '8..8.8' } },
    { chords: [6, 7, '5m', '4Ms'], melody: ['13:2 10:1 8:2 r:1', '11:2 7:1 4:2 r:1', '8:1 r:1 8:1 6:3', '5:2 r:4'], breaks: { 3: '8.88..' } },
    { chords: [1, 7, 6, 4, 1, 7, '5m', '4Ms'], melody: ['8:2 8:1 12:2 r:1', '11:2 9:1 7:2 r:1', '10:2 8:1 6:2 r:1', '8:1 6:1 4:1 6:2 r:1', '8:2 8:1 12:3', '14:2 11:1 9:2 r:1', '8:1 11:1 13:1 11:3', '10:3 r:3'], breaks: { 3: '8..8..', 7: '8..8.8' } },
    { chords: [6, 6, 4, 4, '5m', '4M'], breaks: { 5: '8.8.88' } },
  ],
  victory: SIX,
  defeat: { chords: [6, 5, 4, 5, 6], melody: ['10:3 8:3', '9:3 7:3', '8:3 6:3', '5:3 7:3', '6:6'] },
  parts: {
    tide: { instrument: 'strings', mix: { calm: .17, tension: .22, battle: .19 }, room: .5, steady: true, play: { kind: 'pad', low: 52, voices: 4 } },
    wave: { instrument: 'swell', mix: { calm: .45, tension: .4, battle: .25 }, room: .3, pan: -.35, steady: true, play: { kind: 'drum', rhythms: ['6.....', '...5..', '......'] } },
    deep: { instrument: 'cello', mix: { calm: .45, tension: .52 }, room: .35, pan: .15, steady: true, play: { kind: 'bass', low: 38, rhythms: ['7.....', '7..e..', '7..5.d', '7...5.'], close: ['7..d..', '6..7..'] } },
    undertow: { instrument: 'cello', mix: { battle: 1.2 }, room: .2, pan: .15, steady: true, play: { kind: 'riff', low: 38, hold: .55, figures: ['1.1.10', '1.11.3', '1.0.1.', '11.1.5'] } },
    rigging: { instrument: 'shellharp', mix: { battle: .44 }, room: .25, pan: .3, play: { kind: 'riff', low: 52, hold: .8, figures: ['1.5.13', '151.5.', '1..153'] } },
    lute: { instrument: 'shellharp', mix: { calm: .4, tension: .3 }, room: .4, pan: .3, rests: .1, play: { kind: 'arp', low: 52, hold: 2, roam: 5, shapes: [[0, 2, 3, 4, 3, 2], [0, 1, 2, 4, 2, 1], [0, 3, 2, 4, 3, -1]] } },
    shells: { instrument: 'marimba', mix: { calm: .42, tension: .34, battle: .2 }, room: .3, pan: -.3, play: { kind: 'arp', low: 64, hold: 1, shapes: [[-1, 2, -1, 3, -1, 1], [3, -1, 2, -1, 1, -1], [-1, -1, 2, 3, -1, 4]] } },
    conch: { instrument: 'horn', mix: { calm: .46 }, room: .6, pan: -.1, play: { kind: 'lead', octave: 1, turn: 0 } },
    singer: { instrument: 'flute', mix: { calm: .46 }, room: .55, pan: .1, play: { kind: 'lead', octave: 2, turn: 1 } },
    storm: { instrument: 'cello', mix: { battle: .76 }, room: .35, play: { kind: 'lead', octave: 1 } },
    gale: { instrument: 'strings', mix: { battle: .5 }, room: .35, play: { kind: 'lead', octave: 1 } },
    surge: { instrument: 'timpani', mix: { calm: .28, tension: .44, battle: .75 }, room: .35, play: { kind: 'bass', low: 40, rhythms: ['8..5..', '8..5.4', '8.45..'] } },
    spray: { instrument: 'shaker', mix: { calm: .1, tension: .16, battle: .24 }, room: .2, pan: .4, play: { kind: 'drum', rhythms: ['5.35.3', '4.4434'] } },
    oars: { instrument: 'framedrum', mix: { tension: .3, battle: .6 }, room: .25, pan: -.15, play: { kind: 'drum', rhythms: ['7.57.5', '7..756'], fill: '7.7777' } },
  },
};

/** Clockwork in seven: music box, glass and a dry tick, until the big wheels take over in battle. */
const automata: Style = {
  tonic: 45, scale: CLOCKWORK, beats: 7, tempo: 214, battleTempo: 262, ending: { victory: 1, defeat: 1.15, open: true },
  calm: [
    { chords: [1, 2, 1, 5, 1, 2, 3, 1], melody: ['5:2 3:2 1:3', '2:2 4:2 6:3', '5:2 3:2 5:3', '7:4 5:3', '8:2 7:2 5:3', '6:2 4:2 2:3', '3:2 5:2 7:3', '5:7'] },
    { chords: [1, 1, 3, 3, 5, 5, 2, 2], melody: ['r:4 5:1 7:1 8:1', '10:4 8:3', '7:4 5:3', 'r:4 3:1 5:1 7:1', '9:4 7:3', '5:4 2:3', '4:2 6:2 9:3', '11:4 9:3'] },
    { chords: [1, 1, 2, 2, 1, 1, 3, 5] },
    { chords: [3, 5, 1, 2, 3, 5, 2, 1], melody: ['7:2 8:2 10:3', '9:4 7:3', '8:2 5:2 3:3', '4:4 6:3', '5:2 7:2 10:3', '9:2 7:2 5:3', '6:2 4:2 2:3', '1:7'] },
  ],
  tension: [{ chords: [1, 2, 1, 2] }, { chords: [5, 5, 3, 2] }],
  battle: [
    { chords: [1, 2, '1Ms', 5, 1, '7M'], melody: ['8:1 r:1 8:1 7:1 5:2 r:1', '9:1 8:1 9:2 r:3', '8:2 r:1 10:1 r:1 8:2', '9:1 r:1 9:1 7:1 9:3', '8:1 r:1 8:1 10:1 12:3', '11:2 r:5'], breaks: { 5: '8..8.88' } },
    { chords: [3, '1M', 1, '7M'], melody: ['10:2 7:2 10:2 r:1', '8:2 r:2 6:3', '8:1 7:1 5:2 r:3', 'r:7'], breaks: { 3: '8.8.8..' } },
    { chords: [3, 3, 5, 5, 1, 2, '1Ms', '7M'], melody: ['10:2 12:2 10:2 r:1', '7:2 5:2 7:2 r:1', '9:2 12:2 9:3', '7:4 r:3', '8:2 10:2 12:3', '11:2 9:2 6:2 r:1', '8:1 r:1 8:1 r:1 10:3', '9:3 r:4'], breaks: { 3: '8...8..', 7: '8..8.88' } },
    { chords: [1, 1, '1M', '1Ms', 5, '7M'], breaks: { 5: '8.88.8.' } },
  ],
  // Its own road home: it stops on the bright fifth as soon as it arrives, with nothing beneath. The loudness for victory in each part balances this tune alone.
  victory: { scale: MAJOR, chords: ['0M', '8M', '10M', '0M', '5M', '10M', '0M'], melody: ['5:2 5:2 8:3', '8:2 8:2 8:3', '9:2 8:2 9:3', '10:4 9:3', '8:2 10:2 13:3', '11:2 9:2 11:3', '12:7'] },
  defeat: { chords: [1, 5, 3, '7M', '0m', '0m'], melody: ['8:4 5:3', '7:4 2:3', '5:4 3:3', '2:4 r:3', '3:4 2:3', '1:7'] },
  parts: {
    glass: { instrument: 'glasspad', mix: { calm: .21, tension: .26, battle: .22, victory: -.08 }, room: .55, steady: true, play: { kind: 'pad', low: 57, voices: 3 } },
    engine: { instrument: 'cello', mix: { calm: .42, tension: .42, victory: .26 }, room: .15, pan: .1, steady: true, play: { kind: 'bass', low: 33, rhythms: ['7...5..', '7.5.6..', '7.5.6.5', '7...6.d'], close: ['7...e..', '7.5.7..'] } },
    crank: { instrument: 'cello', mix: { battle: .9 }, room: .15, pan: .1, steady: true, play: { kind: 'riff', low: 33, hold: .55, figures: ['1.1.131', '11.1.10', '1.10.1.', '1.1.5.0'] } },
    linkage: { instrument: 'marimba', mix: { battle: .5 }, room: .15, pan: -.3, steady: true, play: { kind: 'riff', low: 45, hold: .9, figures: ['1..15.3', '1.51..3', '1.5.1.3'] } },
    box: { instrument: 'musicbox', mix: { calm: .34, tension: .26, victory: .2 }, room: .35, pan: -.3, steady: true, rests: .3, play: { kind: 'arp', low: 64, roam: 5, hold: 1.5, shapes: [[0, -1, 2, -1, 3, 1, 2], [0, 1, 2, 3, 4, -1, 2], [3, -1, 1, -1, 2, 0, -1]] } },
    gears: { instrument: 'marimba', mix: { calm: .3, tension: .32, battle: .36, victory: -.09 }, room: .2, pan: .32, play: { kind: 'arp', low: 57, hold: 1, shapes: [[0, 2, 1, 2, 0, 2, 1], [0, 0, 2, 2, 1, 1, 3], [0, 3, 2, 3, 1, 3, 2]] } },
    singer: { instrument: 'glass', mix: { calm: .5, victory: -.15 }, room: .55, pan: .12, play: { kind: 'lead', octave: 2, turn: 0 } },
    piper: { instrument: 'flute', mix: { calm: .4, victory: -.12 }, room: .5, pan: -.1, play: { kind: 'lead', octave: 1, turn: 1 } },
    alarm: { instrument: 'horn', mix: { battle: .72, victory: -.43 }, room: .3, play: { kind: 'lead', octave: 1 } },
    /** Open brass only for the triumph. In battle it sounded comical. */
    herald: { instrument: 'brass', mix: { victory: .46 }, room: .3, play: { kind: 'lead', octave: 1 } },
    prism: { instrument: 'glass', rests: .3, mix: { battle: .2, victory: .22 }, room: .4, pan: .2, play: { kind: 'lead', octave: 2 } },
    tick: { instrument: 'tick', rests: .15, mix: { calm: .16, tension: .22, battle: .13, victory: .02 }, room: .12, pan: .25, steady: true, play: { kind: 'drum', rhythms: ['7.5.6.5', '7.5.655'] } },
    tock: { instrument: 'tock', mix: { calm: .14, tension: .22, victory: .14 }, room: .15, pan: -.25, play: { kind: 'drum', rhythms: ['.4.4..4', '...5..4'] } },
    piston: { instrument: 'wardrum', mix: { tension: .4, battle: .78, victory: .12 }, room: .2, play: { kind: 'drum', rhythms: ['8...7..', '8...7.5', '8.4.7..'], fill: '8.7.777', notes: [63] } },
    press: { instrument: 'anvil', mix: { battle: .26, victory: .04 }, room: .25, pan: .35, play: { kind: 'drum', rhythms: ['..7...7', '..7....'], notes: [66] } },
    rivets: { instrument: 'tom', mix: { battle: .42, victory: .06 }, room: .15, pan: -.2, play: { kind: 'drum', rhythms: ['.5.5.55', '.55.d.5'], notes: [66, 60] } },
  },
};

/** The Elderwood at rest, for the start screen. */
const elderwood: Style = {
  tonic: 38, scale: AEOLIAN, beats: 4, tempo: 70, battleTempo: 70,
  calm: [
    { chords: [1, 6, 3, 7, 1, 6, 7, 1], melody: ['1:1 5:2 4:1', '3:1.5 4:.5 1:2', '5:1 7:2 5:1', '4:1.5 3:.5 2:2', '1:1 5:1 8:2', '10:1.5 9:.5 8:2', '7:1 6:.5 5:.5 4:1 2:1', '1:3 r:1'] },
    { chords: [6, 7, 1, 1, 6, 3, 4, 7], melody: ['8:1.5 9:.5 10:2', '9:1.5 8:.5 7:2', '8:1 5:1 3:2', '5:3 r:1', '6:1 8:1 10:2', '9:1 7:1 5:2', '6:1.5 5:.5 4:1 1:1', '2:3 r:1'] },
    { chords: [4, 1, 6, 3, 4, 1, 7, 1], melody: ['6:2 4:1 6:1', '5:3 3:1', '6:1 8:1 10:2', '9:1.5 10:.5 7:2', '8:1 6:1 4:2', '5:1 3:1 1:2', '2:1.5 3:.5 4:1 7:1', '8:3 r:1'] },
    { chords: [1, 3, 7, 4, 6, 3, 7, 1] },
  ],
  tension: [{ chords: [1, 6, 4, 7] }],
  battle: [{ chords: [1, 6, 3, 7] }],
  victory: FOUR,
  defeat: { chords: [1, 6, 4, 7, '0m'], melody: ['5:2 3:2', '6:2 1:2', '4:2 6:2', '2:4', '1:4'] },
  parts: {
    strings: { instrument: 'strings', mix: { calm: .18, tension: .26, battle: .26 }, room: .5, steady: true, play: { kind: 'pad', low: 50, voices: 4 } },
    voices: { instrument: 'hum', mix: { calm: .17 }, room: .7, play: { kind: 'pad', low: 57, voices: 3 } },
    ground: { instrument: 'cello', mix: { calm: .46, tension: .34, battle: .34 }, room: .35, pan: .18, steady: true, play: { kind: 'bass', low: 36, rhythms: ['7.......', '7...d...'] } },
    harp: { instrument: 'harp', mix: { calm: .46, tension: .4, battle: .4 }, room: .45, pan: -.28, steady: true, play: { kind: 'arp', low: 50, hold: 2.5, shapes: [[0, 1, 2, 3, 4, 3, 2, 1], [0, 2, 3, 4, 5, 4, 3, 2], [0, 2, 4, 5, -1, 4, 3, 2]] } },
    horn: { instrument: 'horn', mix: { calm: .58 }, room: .55, pan: .08, play: { kind: 'lead', octave: 1, turn: 0 } },
    flute: { instrument: 'flute', mix: { calm: .5 }, room: .55, pan: -.08, play: { kind: 'lead', octave: 2, turn: 1 } },
    viol: { instrument: 'cello', mix: { calm: .52 }, room: .5, pan: .05, play: { kind: 'lead', octave: 1, turn: 2 } },
    dew: { instrument: 'chime', mix: { calm: .13 }, room: .8, pan: .45, play: { kind: 'arp', low: 74, hold: 4, shapes: [[-1, -1, -1, 2, -1, -1, -1, -1], [-1, 3, -1, -1, -1, -1, 1, -1], [-1, -1, -1, -1, -1, 4, -1, -1]] } },
    drum: { instrument: 'wardrum', mix: { calm: .4 }, room: .6, play: { kind: 'drum', rhythms: ['7...............', '6...........4.4.'] } },
  },
};

export const STYLES = { orcs: ironclad, fairies: wildCourt, dwarves: deepforge, undead: ashenHost, tideborn, automata, menu: elderwood } as const satisfies Record<StyleId, Style>;
