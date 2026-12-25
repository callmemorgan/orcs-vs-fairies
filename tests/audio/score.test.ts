import { describe, expect, it } from 'vitest';
import { Composer, settle, type Mood, type Style } from '../../src/audio/composer';
import { STYLES } from '../../src/audio/styles';
import { styleFor } from '../../src/audio/style-names';

const styles = Object.entries(STYLES) as [string, Style][];
const moods: Mood[] = ['calm', 'tension', 'battle', 'victory', 'defeat'];
const bars = (style: Style, mood: Mood, count: number, seed = 5) => {
  const composer = new Composer(style, seed);
  return Array.from({ length: count }, () => composer.next(mood));
};

describe.each(styles)('the music of %s', (_id, style) => {
  it('is written in whole bars', () => {
    for (const phrase of [...style.calm, ...style.tension, ...style.battle, style.victory, style.defeat]) {
      if (phrase.melody) expect(phrase.melody).toHaveLength(phrase.chords.length);
      for (const bar of phrase.melody ?? []) expect(bar.split(' ').reduce((sum, token) => sum + Number(token.split(':')[1]), 0), bar).toBeCloseTo(style.beats);
    }
  });

  it('keeps every note in its bar and in a range that instruments can play', () => {
    for (const mood of moods) for (const bar of bars(style, mood, 80)) for (const note of bar.notes) {
      expect(note.at).toBeGreaterThanOrEqual(0);
      expect(note.at).toBeLessThan(bar.beats);
      expect(note.beats).toBeGreaterThan(0);
      expect(note.velocity).toBeGreaterThan(0);
      expect(note.velocity).toBeLessThanOrEqual(1.2);
      expect(note.midi).toBeGreaterThanOrEqual(33);
      expect(note.midi).toBeLessThanOrEqual(100);
    }
  });

  it('almost never lets two held notes clash by a semitone', () => {
    for (const mood of moods) {
      let clash = 0, together = 0;
      for (const { notes } of bars(style, mood, 200)) {
        const pitched = notes.filter(({ part }) => !['drum', 'drone'].includes(style.parts[part].play.kind));
        for (const [i, a] of pitched.entries()) for (const b of pitched.slice(i + 1)) {
          const overlap = Math.min(a.at + a.beats, b.at + b.beats) - Math.max(a.at, b.at);
          if (overlap < .2) continue;
          together += overlap;
          if ([1, 11].includes(Math.abs(a.midi - b.midi) % 12)) clash += overlap;
        }
      }
      if (together) expect(clash / together, mood).toBeLessThan(.012);
    }
  });

  it('resolves every suspension down to the third, and breaks off together in battle', () => {
    let suspended = 0, broken = 0;
    for (const { notes, chord, beats } of bars(style, 'battle', 200)) {
      const pads = notes.filter(({ part }) => style.parts[part].play.kind === 'pad');
      for (const note of pads) if (!chord.includes(note.midi % 12)) {
        suspended++;
        expect(note.beats).toBeCloseTo(beats / 2);
        expect(pads.some(({ part, midi, at }) => part === note.part && [1, 2].includes(note.midi - midi) && chord.indexOf(midi % 12) === 1 && Math.abs(at - beats / 2) < .1)).toBe(true);
      }
      if (!pads.length) broken++;
    }
    if (style === STYLES.menu) return;
    expect(suspended).toBeGreaterThan(5);
    expect(broken / 200).toBeGreaterThan(.08);
    expect(broken / 200).toBeLessThan(.35);
  });

  it('closes a victory on its tonic', () => {
    const composer = new Composer(style, 6), played = style.victory.chords.map(() => composer.next('victory')), end = played.at(-1)!, tonic = style.tonic % 12;
    expect(end.chord[0]).toBe(tonic);
    // An open ending rings on the fifth and stands alone. All others come to rest on the tonic over a held bass.
    const open = !!style.ending?.open, tune = end.notes.filter(({ part }) => style.parts[part].play.kind === 'lead');
    expect(tune.length).toBeGreaterThan(0);
    for (const { midi } of tune) expect(midi % 12).toBe(open ? (tonic + 7) % 12 : tonic);
    expect(end.notes.some(({ part, beats }) => style.parts[part].play.kind === 'bass' && beats > style.beats * .8)).toBe(!open);
  });

  it('repeats itself exactly for the same seed and differs for another', () => {
    expect(bars(style, 'calm', 20, 1)).toEqual(bars(style, 'calm', 20, 1));
    expect(bars(style, 'calm', 20, 1)).not.toEqual(bars(style, 'calm', 20, 2));
  });

  it('varies over fifteen calm minutes and pauses for breath', () => {
    const count = Math.round(15 * style.tempo / style.beats), score = bars(style, 'calm', count, 3);
    const outline = (from: number) => score.slice(from, from + 4).map(bar => bar.notes.map(note => `${note.part}${note.midi}@${note.at.toFixed(0)}`).sort().join()).join('|');
    const outlines = Array.from({ length: Math.floor(count / 4) }, (_, i) => outline(i * 4));
    expect(new Set(outlines).size / outlines.length).toBeGreaterThan(.9);
    const busy = score.map(bar => new Set(bar.notes.map(note => note.part)).size), most = Math.max(...busy);
    expect(busy.filter(parts => parts <= most * .6).length / count).toBeGreaterThan(.1);
  });

  it('grows with the battle and changes only between bars', () => {
    const composer = new Composer(style, 4), loud = (mood: Mood, count: number) => {
      let sum = 0;
      for (let i = 0; i < count; i++) sum += composer.next(mood).notes.reduce((total, note) => total + note.velocity, 0) / count;
      return sum;
    };
    if (style === STYLES.menu) return;
    const calm = loud('calm', 8), tempo = composer.next('calm').tempo;
    composer.next('battle');
    const battle = loud('battle', 8);
    expect(battle).toBeGreaterThan(calm * 1.6);
    expect(composer.next('battle').tempo).toBeGreaterThan(tempo);
    loud('calm', 4);
    expect(composer.next('calm').tempo).toBeCloseTo(tempo);
  });

  it('ends a match once and then falls silent', () => {
    for (const mood of ['victory', 'defeat'] as const) {
      const composer = new Composer(style, 6), length = style[mood].chords.length;
      const played = Array.from({ length }, () => composer.next(mood));
      expect(played.every(bar => bar.notes.length > 0)).toBe(true);
      expect(composer.finished).toBe(false);
      expect(composer.next(mood).notes).toEqual([]);
      expect(composer.finished).toBe(true);
      expect(composer.next('calm').notes.length).toBeGreaterThan(0);
    }
  });
});

it('lets the parts that tire the ear rest for whole phrases', () => {
  for (const [style, part] of [[STYLES.orcs, 'bones'], [STYLES.automata, 'box'], [STYLES.undead, 'bones'], [STYLES.fairies, 'harp']] as const) {
    let still = 0, most = 0, heard = 0;
    for (const { notes } of bars(style, 'calm', 400)) if (notes.some(note => note.part === part)) { still = 0; heard++; } else most = Math.max(most, ++still);
    expect(most, part).toBeGreaterThanOrEqual(8);
    expect(heard, part).toBeGreaterThan(80);
  }
});

it('moves a held note away from a semitone clash only', () => {
  const chord = [0, 4, 7];
  expect(settle(65, chord)).toBe(64);
  expect(settle(62, chord)).toBe(62);
  expect(settle(67, chord)).toBe(67);
});

it('lends mod factions the music of a built-in one', () => {
  expect(styleFor('undead')).toBe('undead');
  expect(styleFor('lantern:keepers')).toBe(styleFor('lantern:keepers'));
  expect(styleFor('lantern:keepers')).not.toBe('menu');
});
