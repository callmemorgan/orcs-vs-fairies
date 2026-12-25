# Last Stand

One stronghold against waves of raiders, alone or with a computer ally. It ends when the stronghold falls. The score is the number of waves beaten, then the time.

A stand is a survival match with `rules.stand` (`battlefield`, and `daily` for the stand of a day) and `objectives.stand`. Other matches have neither field, so their states, saves and hashes stay as they were. Every wave follows from the seed and its number (`standWave`), so the interface can name it before it comes and a replay repeats it. Boons (`standBoon`) and early calls (`standCall`) are ordinary commands in the replay.

| File | Content |
| --- | --- |
| `src/core/last-stand-map.ts` | The three battlefields |
| `src/core/last-stand.ts` | Waves, timing, boons, raider orders, validation |
| `src/core/last-stand-match.ts` | Starting a stand, and the stand of a day |
| `src/app/last-stand.ts`, `last-stand-records.ts` | Start, result, horns, best results |
| `src/ui/LastStandMenu.ts`, `LastStandHud.ts`, `stand-marks.ts` | Dialog, wave strip, arrows on the tactical map |

## Course

- The first wave comes after 80 seconds, later ones 38 seconds after the last is beaten. A wave that is not beaten in 100 seconds, and a little more later on, is joined by the next.
- Waves one to four are scouts, a mixed assault, riders and archers. From then on the seed picks the kind. Every fifth has a warlord, whose neighbors hit harder.
- A choice of one of three boons follows wave two and every third wave from there.
- Raiders walk to the stronghold, engines and riders by way of their own targets. More than 46 never come at once; stronger ones do.

## Balance sample

Waves beaten by computer defenders with the fortify personality, all with current rules. These are few games, and people play differently.

| Defender | Normal, alone | Easy, alone | Normal, with an ally |
| --- | --- | --- | --- |
| Ironclad | 11, 13, 13, 14, 17 | 3, 4, 4 | 11, 11, 14 |
| Wild Court | 11, 13, 15 | 4, 7, 8 | 13, 14, 17 |
| Deepforge | 10, 10, 13, 14, 14, 16 | 6, 8, 8 | 11, 14, 14 |
| Ashen Host | 14, 14, 14, 17, 18 | 3, 4, 6 | 13, 15, 20 |
| Tideborn | 6, 7, 10, 14, 15, 16, 19 | 4, 4, 6 | 13, 18, 19 |
| Automata | 11, 14, 14, 15 | 4, 7, 9 | 12, 13, 16 |

Normal games last 11 to 26 minutes. A defender who gives no orders at all falls in about three and a half minutes, after one wave at most.

Towers and walls earn their price next to troops. Twelve pairs of passive defenders got 2,400 supplies at the start, as troops only or half as troops and half as towers and walls. The mixed half stood longer in all twelve, and beat more waves in five, as many in five and fewer in two. Towers without troops did worse than either in several.

To open a stand at a later moment, use `/?lab=1&stand=ford&faction=orcs&opponent=undead&seed=5&ticks=7300` on the development server, and `ally=dwarves` for an ally.
