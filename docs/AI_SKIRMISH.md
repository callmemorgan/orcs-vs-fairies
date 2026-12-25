# Skirmish AI

Each player has a difficulty, personality and opening. Set these through `MatchPlayerConfig.ai` or the legacy two-player helper's `GameOptions.ai` array. The constructor validates choices and fills missing values. `state.aiConfigs` contains the complete choices and saves preserve them. The default is normal difficulty, balanced personality and an infantry opening.

## Difficulty

| Setting | Decision interval | Decisions skipped | Recruitment queue target | Observed army counters |
| --- | --- | --- | --- | --- |
| Easy | 2.8 seconds | Every fifth decision | 1 | Stays with its opening composition |
| Normal | 1 second | None | 2 | Adjusts composition after scouting |
| Hard | 0.55 seconds | None | 2 | Makes larger composition adjustments |
| Brutal | 0.5 seconds | None | 2 | Makes larger composition adjustments |

Hard and brutal commanders play better instead of receiving more. The `drive` profile in `src/core/ai-policy.ts` holds their numbers:

- They raise housing before it runs out and add a barracks whenever every existing one is busy, so their income becomes troops. A normal commander often sits on 2,000 wood and ore.
- They gather more of the material they are short of, research with a smaller reserve, build the first tower later and skip the wall beside it unless they fortify.
- Archers and casters share out their targets (`volley()` in `src/core/ai-tactics.ts`). The weakest enemy in range falls first, and nobody shoots at somebody who is already doomed.
- Their attacks are larger, and idle riders raid outer depots and workers.

A brutal commander also trains more workers, keeps up to nine barracks and three foundations going, and lets its archers step back from an attacker while they reload.

An easy commander is meant for a first match. It does not attack for five and a half minutes, and then sends three fighters at first and one more about every two minutes. Its whole army starts at four and grows by one each minute, it reaches Town Age after five minutes and Citadel Age after fourteen, and it hires no commander. The numbers are the `gentle` profile in `src/core/ai-policy.ts`.

Difficulty does not change starting resources, gathering rates, costs, damage, health or population limits. Explicit match handicaps remain separate. Easy hesitation emits a message in the match events. Every AI order passes the same command validation as a human order.

## Personalities and openings

Rush uses fewer workers, sends smaller attacks sooner and delays economic research until 100 seconds. Fortify gathers crystal for a tower before its first barracks, then waits for a larger army. Expand starts with a depot, recruits more workers and claims an observed outer deposit earlier. Raid favors cavalry and sends small waves toward observed workers or depots. Balanced keeps the original worker goals and attack sizes.

Openings can be selected separately from personality. Infantry rush starts with a barracks. Tower defense funds its tower with normal crystal gathering before building a barracks. Fast expansion starts with a depot and then a barracks. Cavalry raids starts with a barracks and prioritizes Town Age research before economic upgrades. The menu describes each plan and weakness through `SkirmishOptions`; the main application must mount that module and pass its choices to the match constructor.

## Observation and regrouping

The commander reads its own troops and resources, visible deposits and visible hostile entities. Shared team vision follows the match rules. Enemy unit sightings are remembered for 90 seconds and affect recruitment, including spears against cavalry and cavalry against ranged troops. Moving an unobserved army or changing its roles does not alter AI orders. Remembered buildings and public starting positions guide scouting and attacks.

A wounded or outnumbered fighter retreats toward an owned rally point when that point is 7 to 16 tiles away. Farther out, running costs more troops than fighting. Closer in, it is already defending the base; only shielded troops still step back there, to recharge. It waits for its regroup deadline and for a living fighter recruited after the retreat began to reach that rally point. A recruit that dies before arriving does not satisfy the requirement. Forty-five seconds after the deadline it returns to the fight anyway, so an army cannot wait forever for recruits its economy will not produce. Other healthy fighters continue fighting. Production buildings send new troops to the same rally point using public rally commands.

When a commander cannot replenish recruitment funds, expired retreats release without waiting for another recruit. The check runs after spending. It compares every wood, ore and crystal cost of an age-legal default recruit with its bank, finite owned cargo and finite visible deposits. A worker must be able to collect and deliver the resource through permitted terrain and obstacles to the nearest completed owned drop-off. Paid fighter queues still count because their costs are already charged. A new worker must be legally payable, including custom crystal costs; an absent barracks adds its construction cost. Hidden deposits and obstacles do not alter the decision. Surviving fighters can then attack without the normal army-size threshold. No resources, health or damage are added.

Version 3 saves preserve the actual AI decision batch count and each player's decision deadline, decision count, observed unit memory, retreat records and recruited fighter count. Version 1 and 2 saves pass their original strict validators before migration. Importing an older state does not promise the old AI's future behavior or historical replay playback.

## Base layout and field armies

Buildings may stand .4 tiles apart, but a unit needs .54 tiles to pass. Before placing a building, the commander fills the walkable ground around its base (`src/core/base-layout.ts`). It rejects a site that would cut off a unit, building, deposit or rally point from open country, or that its builder could not reach. Troops gather nine tiles ahead of the headquarters, beyond the usual building ring. A rally point that becomes enclosed is replaced. Recruits and units displaced by a foundation, for every player, avoid sealed gaps when any other place is free.

Soldiers left idle in the field rejoin the attack instead of waiting for the next wave. This covers Deepforge troops that pack up an emplacement and any group of three or more that has run out of targets. The commander ignores siege engines that have lost their crew, on either side, when it counts its army and picks targets.

### Attack waves

Units differ widely in speed, so an army sent straight at a distant base arrives one unit at a time. Normal and hard commanders therefore march in short legs measured from the main body, and fast troops wait at the end of each leg. On contact, or within 13 tiles of the target, everyone attacks. Raiders and easy commanders go straight in. Allied armies march as described [below](#allied-armies).

A wave grows with the travel time to the enemy, because reinforcements take as long to follow. Only half of an army's own pace counts since rules 4.4.0. Before, the slowest faction always struck with the largest army, which helped Ironclad on large maps. It should also outnumber the fighters seen in the last 90 seconds. Both rules lapse after two wave intervals, so a commander never waits forever. Walls and distant expansions no longer hold up housing and barracks, a rich commander raises two buildings at once, a builder that cannot reach its enclosed site is released, and a barracks trains something else while crystal is short.

At most one computer player decides in a simulation step; see `docs/SIMULATION_PERFORMANCE.md`. Players of the same level come due together, and the first turn passes on with every round.

### Equal corners

The two bases of a map are the same base turned by half a turn, yet the second player won 56% of the games under rules 4.3.0. The searches for a way decided ties between equally short routes in a fixed order, and always gave a point between two cells to the same one. The workers of the two players therefore took different ways: in 96 mirrored matches the second player had gathered 5% more after six minutes. Recruits, displaced units and expansions also tried directions in a fixed order. Whoever decided second in each round also had a larger army after four minutes on small maps, and the turn changed only with the seed.

Since rules 4.4.0 all of these turn with the base or with the direction of travel, and the turn to decide changes every round. `tests/fair-corners.test.ts` lets two equal commanders play from both corners and expects the same base, turned round.

### Balance sample

Normal, balanced commanders played 360 games under rules 4.4.0, four for every ordered pairing on small, medium and large maps, each on a seed of its own (787000 to 787179, and 820000 to 820179). Between the first 180 games and the last 180, two things changed: Gravecallers raise three bodies at once instead of two, and an army no longer halts for good within reach of its next leg.

| Faction | Overall | Small | Medium | Large |
| --- | --- | --- | --- | --- |
| Ironclad | 54% | 52% | 55% | 55% |
| Wild Court | 51% | 52% | 62% | 38% |
| Deepforge | 57% | 50% | 52% | 68% |
| Ashen Host | 42% | 48% | 42% | 38% |
| Tideborn | 50% | 35% | 60% | 55% |
| Automata | 46% | 62% | 28% | 48% |

Overall figures rest on 120 games and map figures on 40, so differences below about 9 and 15 points mean little. In the last 180 games, under the final rules, the overall shares ran from 43% to 57%. Every game finished, the longest in 18 minutes. The first player won 196 of the 360, and 100 of another 216 between two commanders of the same faction: 296 of 576 together (51%). Automata on medium maps, and Ashen Host and Wild Court on large ones, are the weakest spots.

A second sample by a reviewer, on seeds 910000 to 910085 and 940001 to 940060, gave Ashen Host 36 of 91 games (40%). Over both samples it won 41% of 211, so it stays the weakest faction between normal commanders. Among 60 of those games, played again with sturdier troops or with healthier raised bodies, it won exactly as often. With the raising of 4.3.0 it won 43% instead of 50%. Another 108 games between two commanders of the same faction, on small and medium maps, gave the first player 53 (49%).

The levels on seeds of their own, on small, medium and large maps with factions and seats swapped:

| Match | Games | Won by the stronger |
| --- | --- | --- |
| Hard against normal | 48 | 45 (94%) |
| Brutal against hard | 48 | 39 (81%) |

The reviewer let hard and normal play 60 more games, on small and medium maps: hard won 56 (93%).

On small maps the first fights come before a larger economy pays: there brutal won 8 of 16 against hard, and 31 of 32 on the other two sizes.

A script that plays like a beginner, with slow orders and one late army, won 18 of 24 games against an easy commander, on the same seeds on which it won 17 under rules 4.3.0.

Strength changes in 4.4.0: Gravecallers raise up to three bodies (from two) within eight tiles (from six) every 14 seconds (from 22). Before, a commander's one or two Gravecallers spent half their lives waiting to cast again. No other unit changed.

#### Rules 4.3.0

Normal, balanced commanders played 1,080 games under the final 4.3.0 rules, in two samples of 540: six for every ordered pairing on small, medium and large maps, each on a seed of its own (50000 to 50539, and 910000 to 910539). No seed was used while tuning, and nothing that affects normal commanders was changed afterwards.

| Faction | Overall | Small | Medium | Large |
| --- | --- | --- | --- | --- |
| Ironclad | 54% | 45% | 49% | 68% |
| Wild Court | 52% | 60% | 58% | 38% |
| Deepforge | 50% | 48% | 43% | 58% |
| Ashen Host | 46% | 54% | 39% | 46% |
| Tideborn | 50% | 42% | 58% | 49% |
| Automata | 48% | 51% | 52% | 41% |

Overall figures rest on 360 games and map figures on 120, so differences below about 5 and 9 points mean little. In a single sample one map figure can stray much further: Ashen Host won 50% and then 28% on medium maps. Every game finished, the longest in 22 minutes. Ironclad's advantage on large maps showed in both samples, so it is real. The first player won 479 games (44%), for the reasons given [above](#equal-corners).

Tuning first used a few seeds for all pairings. That misled: Automata won 42% on one set of three seeds and about 65% on another, with only one point of melee damage added between them. Repeat the sample, or take another, with:

```sh
node scripts/dev/balance.mjs --from 50000 --games 6 --sizes small,medium,large --jobs 6
```

Strength changes in 4.3.0: Fury adds up to 25% damage and 10% attack speed (from 40% and 15%), and the shared Fury for chants builds at .035 for each point of damage (from .12), because commanders now use chants. A point of unit shield stops 1.4 damage (from 1.25). Thunderlocks reload in 1.45 seconds (from 1.7) and Prism Archers in 1.5 (from 1.6). Harpooners deal 19 damage (from 20) and reload in 1.5 seconds (from 1.45).

Hard commanders used to queue three troops at each barracks, which tied up money the economy needed: against normal ones they won 15 of 49 games. With two in the queue they won 64 of 120 on medium maps that played no part in that choice, from both seats. The hard level is therefore at best a little stronger than the normal one against another computer player.

A script that plays like a beginner, with slow orders and one late army, won 17 of 24 games against an easy commander. It won none of 12 against the easy commander of 4.2.0, and none of 12 against a normal one.

#### Rules 4.2.0

Rules 4.2.0 were tuned on seeds 5, 11 and 42. The resulting rules then played 240 games on seeds 606, 1701, 3141 and 8675, which no earlier run had used: every ordered pairing on small and medium maps.

| Faction | Overall | Small | Medium |
| --- | --- | --- | --- |
| Ironclad | 56% | 65% | 48% |
| Wild Court | 61% | 60% | 63% |
| Deepforge | 41% | 53% | 30% |
| Ashen Host | 49% | 35% | 63% |
| Tideborn | 55% | 50% | 60% |
| Automata | 38% | 38% | 38% |

Every game finished, the longest in 21 minutes, and the first side won 115. Each overall figure rests on 80 games and each map figure on 40, so differences below about 11 and 16 points mean little. An earlier version of the tuning was rejected on its own fresh seeds because it left Automata at 29% and Tideborn at 66%, and another because it left Ashen Host at 19%.

A review then made group orders keep their arrangement on short moves and fit the layout inside the map edge, and played 240 games under those final rules and 240 under 4.1.0 on the same new seeds: 9001, 271, 60601 and 7070.

| Faction | 4.1.0 overall | 4.2.0 overall | 4.2.0 small | 4.2.0 medium |
| --- | --- | --- | --- | --- |
| Ironclad | 28% | 36% | 30% | 43% |
| Wild Court | 71% | 56% | 53% | 60% |
| Deepforge | 41% | 39% | 60% | 18% |
| Ashen Host | 49% | 51% | 48% | 55% |
| Tideborn | 71% | 61% | 53% | 70% |
| Automata | 40% | 56% | 58% | 55% |

By map size, 4.1.0 ran from 23% to 85%. Deepforge's 18% on medium maps was mostly chance: 100 more medium games on ten other seeds gave it 45%, so about 37% of 140. It still loses most medium games to Wild Court. Automata's 38% and 56% in the two samples show how far 80 games can wander.

Small strength changes came with these rules. Fury builds at .14 for each attack (from .11). A point of unit shield stops 1.25 damage, and a machine repairs 4 hit points a second once its shield is full again. Ward Engines cast by themselves only when several allies need the charge. Illusions have 30% of the original's health (from 40%), and Tidecallers reach 3.5 tiles (from 5). Faction definitions did not change, so the built-in content hash is the same.

#### Rules 4.1.0 and before

Normal, Balanced commanders played every ordered cross-faction pairing on small and medium maps. The rules-4.0.2 sample covers seeds 11, 42 and 77 and stops at 30 minutes. The rules-4.1.0 sample adds seeds 2024 and 4127, which were not used while tuning. Each cell is the share of games won; an unfinished game counts as half.

| Faction | 4.0.2 (179 games) | 4.1.0 (300 games) | 4.1.0 small | 4.1.0 medium |
| --- | --- | --- | --- | --- |
| Ironclad | 45% | 46% | 60% | 32% |
| Wild Court | 84% | 59% | 40% | 78% |
| Deepforge | 26% | 56% | 60% | 52% |
| Ashen Host | 36% | 38% | 30% | 46% |
| Tideborn | 80% | 52% | 34% | 70% |
| Automata | 29% | 49% | 76% | 22% |

Five of the 179 earlier games were unfinished; none of the 300 later ones were, and the longest ran 19 minutes. Most of the change comes from the base layout, regrouping and movement fixes. The only change to unit strength is that Fury builds a little slower (.11 for each attack, from .15) and fades in 29 seconds instead of 71. Results still depend on map size: fast factions do better on medium maps, and Automata do well on small ones. The sample shows how this AI uses each faction, not how balanced they are between people.

A second check used seeds 901 and 5150, with 120 games under each set of rules. Win shares ran from 23% to 85% under 4.0.2 and from 38% to 60% under 4.1.0: Ironclad 48%, Wild Court 60%, Deepforge 53%, Ashen Host 38%, Tideborn 58%, Automata 45%. Every game finished, the longest in 25 minutes. Automata won 80% on small maps but only 10% on medium ones. This check includes the abandoned-engine rule; the 300-game sample was played before it.

### Choices in the field

Barracks research the technology that helps the most troops for its price. Exclusive choices follow the personality: rushers and raiders take the fast branch. Headquarters add Masonry and Tower Crews when a commander has two towers or a fortify personality, and otherwise only out of a surplus.

Normal and hard commanders send idle troops at home to an expansion, outer depot or worker under attack, once enough of them are there to win. Badly hurt soldiers at home rest beside a Moonwell and miss the next attack until they are fit. Ironclad commanders spend shared Fury on war chants and raise trophy standards in a fight. Commander and cavalry abilities wait for a moment that is worth the cooldown: a heal for real wounds, a drain for the weakest soldier, a leap at archers and engines.

A hard or brutal commander also sends up to five idle riders against outer depots and the workers around them. They look for workers first, turn back when as many soldiers appear, and come home.

## Allied coordination

Two or more living allied AI commanders coordinate from reports of their own available troops, visible threats, remembered buildings and public starting positions. The planner never reads a full match. One commander scouts at a time, and one can reserve an observed expansion deposit. Scout reservations last 30 seconds and expansion reservations last 45 seconds.

### Allied armies

A shared attack needs at least two owners and four combined fighters, and each brings at least 60% of its ordinary army unless it has waited for two wave intervals. Every owner must already know the target's coordinates. A wave waits at least three seconds, has a 12-second deadline, and starts all participating armies in the same simulation step. If a commander has enough troops for its ordinary solo wave but no shared attack forms, it waits at most 12 seconds beyond its wave deadline before attacking a location it already knows. Death, elimination, a request or an emergency defense can remove troops from a pending wave. A commander that cannot recover its income keeps its final assault and leaves coordination; a remaining commander resumes ordinary solo waves.

A commander can report a visible threat near its headquarters and ask allied troops to help at that waypoint. This communication works when shared vision is disabled. The recipient receives attack-move coordinates, but gains no enemy entity, targetable enemy ID, observed-unit memory, recruitment counter information or visible fog tiles. Moving the reported enemy through the fog does not update the recipient's knowledge.

The armies then march together (`src/core/team-march.ts`). They meet about 20 tiles short of the target, and whoever has the shorter way sets out later, so that they arrive within seconds of each other. From there they advance as one army in short legs. A threat at home turns back only troops within 22 tiles, unless the base is outnumbered.

Commanders also join a human ally, or any other allied player that is not a computer. When at least four of that player's soldiers head for a known enemy base, each ally with three free soldiers follows, says so in a notice, and paces its march to arrive with them. It goes home if the other player breaks off before the fight. A commander knows only what its team's shared sight shows, so this does not work with shared sight off.

## Ally requests

The match tool rail opens the "Ally requests" dialog (Shift+R), which sends defend, scout, attack and resource-support requests to a living allied computer player. It shows accepted, active, completed, failed and cancelled statuses. Each recipient accepts one active request. Its requester can replace or cancel it; another ally cannot overwrite it. Headquarters defense takes priority, and a request can wait for troops or spare resources.

Defend requests expire after 90 seconds and complete after assigned troops guard the observed destination for 20 seconds. Scout requests expire after 150 seconds and complete when the scout reaches and observes the destination. Attack requests expire after 180 seconds and complete after the troops observe a cleared area for three seconds. Arrival allows for the army's ordinary formation. A visible target request copies its position and map level once; it never follows hidden movement. Losing every assigned troop or moving every assignee to another map level resets the arrival clock before replacement troops take over. Taking control of the recipient in a loaded terminal session fails its pending AI request on the next simulation step.

Resource support expires after 30 seconds. The recipient sends the requested amount once it can retain its faction's worker cost in wood, ore and crystal. The transfer debits and credits spendable wallets atomically and records a receipt. Direct transfers can also go to a living human ally. They conserve each resource and cannot debit another player's wallet.

The terminal and online server accept the same JSON commands. The terminal session or authenticated server seat supplies the issuer and payer; these fields cannot be supplied in the command. Player indices start at zero.

```json
{"type":"allyDirective","ally":1,"directive":"defend","x":20,"y":24}
{"type":"allyDirective","ally":1,"directive":"scout","x":32,"y":28}
{"type":"allyDirective","ally":1,"directive":"attack","target":123}
{"type":"allyDirective","ally":1,"directive":"support","resources":{"wood":50,"ore":20,"crystal":0}}
{"type":"cancelAllyDirective","directiveId":1}
{"type":"transferResources","recipient":1,"resources":{"wood":50,"ore":20,"crystal":0}}
```

Requests and transfer receipts are visible only to teammates. Public observations exclude assigned troop IDs, the planner's memory, private unit orders and private resource balances. Saves preserve pending requests, arrival clocks, reservations, waves and bounded receipts, and validate active assignments against living owned fighters on the destination level.

## Repeating the checks

Run the targeted behavior and migration checks with:

```sh
npx vitest run tests/ai-policy.test.ts tests/ai-modes.test.ts tests/ai-saves.test.ts tests/skirmish-options.test.ts tests/saves.test.ts tests/team-saves.test.ts tests/factions.test.ts tests/team-observation.test.ts tests/team-match.test.ts
```

Run the six-faction subset with four personalities and both starting-slot arrangements with:

```sh
AI_LADDER_OUTPUT=work/ai-modes/ladder npx vitest run --config vitest.ai.config.ts
```

The subset tests completion, recruitment, deposits, combat, positions and nonnegative economy. It compares hard personalities against a normal balanced opponent; its eight games do not establish faction balance or relative difficulty win rates. The full faction ladder remains necessary after the assembled game changes.

Run allied policy, simulation, UI, terminal and actual HTTP/WebSocket checks with:

```sh
npx vitest run tests/team-ai-policy.test.ts tests/allied-ai.test.ts tests/ally-directives-ui.test.ts tests/allied-cli.test.ts tests/server-allied.test.ts
```

Run natural four-AI matches with ordinary starting resources and no requests with:

```sh
AI_TEAM_OUTPUT=work/ai-team/local npx vitest run --config vitest.ai-team.config.ts
```

Four-player small and medium map requests both normalize to large 64x64 maps, so the runner omits the duplicate original-order medium case. The swapped-faction case adds a distinct arrangement. The reports count retained shared waves; a wave removed immediately at its deadline can be absent from that count. These checks establish allied behavior and completion, not team balance.
