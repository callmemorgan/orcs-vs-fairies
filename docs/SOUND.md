# Sound

All music, effects and ambience are computed in the player's browser. There are no audio files: the code is about 30 KB compressed and arrives after the first click or key press, or never while everything is muted.

## What plays

- **Music.** Each faction has its own scale, meter, tempo, tunes and instruments, and the start screen has a theme. The score follows the match through calm, tension and battle, and closes it with a victory or defeat.
- **Effects.** Close combat depends on what the attacker swings, shots on what it fires, and deaths on what falls. Work is heard from the workers on screen. Effects pan with their place on screen and fade with distance and zoom.
- **Ambience.** Wind, water, weather and animals of the biome on screen, by day and by night, and caves underground.

Only what the player can see makes a sound, so nothing gives away a hidden enemy. Sound reads the match and never changes it, and its random choices do not use the match's random numbers.

**Sound settings** has a volume for each of the three and a switch that mutes everything. It is in the sidebar of the start screen, and next to **Mute sound** during a match. The choice is kept on the device under `ovf.sound.v1`. Music pauses with a hidden tab and steps back while the match is paused.

## How it works

| File in `src/audio` | Holds |
| --- | --- |
| `soundscape.ts` | The door to everything else: the first gesture, muting, hidden tabs, and loading the engine |
| `sound-engine.ts` | The running parts and the timer that drives them |
| `styles.ts`, `style-names.ts`, `composer.ts` | The scores as data, their names, and the composer that turns them into bars |
| `music-player.ts` | Plays the bars, about a second ahead of time |
| `instruments.ts`, `effects.ts`, `dsp.ts` | Recipes for each recording, and the arithmetic they share |
| `render.worker.ts`, `sound-bank.ts` | Makes recordings in a worker on first use and keeps them |
| `effects-player.ts`, `ambience-player.ts` | Voice limits and priorities, loops and animal calls |
| `match-mood.ts` | Decides between calm, tension and battle |
| `mixer.ts` | Volumes, one shared reverb and a limiter |

`src/game/GameAudio.ts` connects a match to all this.

**Writing music.** A phrase in `styles.ts` lists one chord per bar and an optional tune as `degree:beats`. A part names an instrument, its loudness in each mood and a pattern. A `riff` is a short figure that insists, for battle. An `s` after a chord suspends it for half a bar, `breaks` lists bars in which everybody strikes one rhythm together, and `rests` is the chance that a part stays out for a phrase, for sounds that would tire the ear. The composer picks phrases, lets parts rest, joins halves of different tunes and thins out every few phrases. Moods change at the next bar, over one to three bars.

**Crowds.** `effects-player.ts` counts recent blows. As they grow denser, each one gets quieter and shorter, some move into the distance, the same sound waits longer before it returns, and `throng` adds a bed of far clashes.

**Weather.** Wind, leaves, water and rain are layers in `ambience-player.ts` that share one gust. The bright layers follow it most, so they come and go, and sometimes there is a lull.

**Adding an effect.** Add a recipe to `effects.ts` and its group, level and reverb to `effects-player.ts`. Every recording is brought to the same loudness, so the level says how loud it will be next to the others. Build blows from `blow` and `crack`: they have weight and material but no pitch, while tones in a crowd add up to accidental tunes.

## Checking without listening

With the development server running, this renders the real player, effects and mixer offline in Chrome, and prints loudness, peak, voices and processor load. It fails if anything comes within 1 dB of clipping.

```sh
OVF_PLAYWRIGHT_MODULE=/path/to/playwright/index.mjs node scripts/audio/render.mjs levels work/wav
```

`balance` plays every part of every score alone, `effects` plays each effect, and a JSON file describes other scenes. The second argument saves each as WAV.

In December 2026, at the default volumes, calm music measured −31 to −28 LUFS, tension −27 to −25 and battle −25 to −24. The loudest scene, at full volume with 120 blows a second, peaked at −5 dB. `tests/audio` checks bars, clashes, tuning, loop seams, voice limits and settings.
