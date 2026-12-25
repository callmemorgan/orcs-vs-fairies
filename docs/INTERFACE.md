# Interface guide

With a mouse the interface supports 1280 × 720 and larger. Narrower windows keep every control reachable, with the sidebar turned into a scrolling strip. A finger brings up its own layout, described under [Touch](#touch).

## Start screen

- The launch bar at the bottom is outside the scrolling area, so **Begin skirmish** is always visible.
- Quick setup covers opponent, map size, seed and world. **Advanced options** holds difficulty, personality, opening, team setup, handicaps and mods, and its summary line shows the current AI choices while closed. If a setup cannot start, the section opens and the reason appears above the launch bar.
- The first battle uses seed 4127. After that, each visit and each return to the menu offers a random seed until the player types one. The die button picks another. `/?seed=77` presets the field.
- Lists use `appearance: base-select` where the browser supports it and keep the native list elsewhere. They stay ordinary `<select>` elements.
- The sidebar groups destinations as Play, Workshop, and Records and settings. Display settings are there too; in a match they open from **Display** in the resource bar. **Sound settings** sits beside it, and in a match behind the loudspeaker next to **Mute sound**. See [sound](SOUND.md).

The first script holds only this screen: `src/main.ts`, `src/ui/StartMenu.ts` and what they import, about 23 KB compressed. The sidebar starts with stand-ins from `src/ui/MenuSidebar.ts`. Right after the first paint, together with the engine, `src/app/application.ts` arrives with the match interface, saves, replays, missions and online play, and puts the real launchers in their place. A click on a stand-in, on **Begin skirmish** or on **Advanced options** fetches it at once. `tests/start-menu.test.ts` fails if the simulation or the match interface finds its way back into the first download. All stylesheets are listed in `src/styles.ts`, in cascade order, and load at once.

## Application modules

`src/app` holds what connects the interface to the match. `mountApplication` creates the parts in page order and shares them through one `App` object.

| Module | Responsibility |
| --- | --- |
| `active-match.ts` | The scene, recorder and side on screen, and the only path for orders from panels |
| `launcher.ts`, `engine.ts` | Opening and closing a battle, and downloading the engine and artwork |
| `skirmish-setup.ts` | Teams, rules, mods and rematches |
| `save-control.ts`, `replay-control.ts` | Save files, autosaves, and playback |
| `background-save.ts`, `autosave.worker.ts` | Autosaves on another thread, see [speed](SIMULATION_PERFORMANCE.md#autosaves) |
| `online-match.ts`, `cosmetic-loadouts.ts` | Server connection, account and cosmetics |
| `hud-callbacks.ts`, `session-tools-host.ts` | What the HUD and the session dialog can read and ask |
| `toolbar-panels.ts`, `battle-panels.ts` | The tools in the rail and those that arrive with the engine |
| `last-stand.ts`, `last-stand-records.ts` | The Last Stand dialog, wave strip, horns, result and best results. See [Last Stand](LAST_STAND.md). |
| `modals.ts` | Which dialog is open, and the pause that goes with it |
| `benchmark.ts`, `diagnostics.ts`, `development-match.ts` | `?benchmark=1`, `window.rts`, `?qa` and `?lab=1` |

## Loading

`src/ui/LoadingScreen.ts` shows both factions, the map, real download progress and one tip. Tips name keys as `{action|default}`, so they follow the player's bindings. It closes as soon as the battlefield is ready.

## In a match

`src/ui/ToolRail.ts` turns the same `.session-toolbar` into an icon rail. Launchers keep their text as their accessible name. The tooltip is drawn from `data-tool` and `data-shortcut`.

| Tool | Default shortcut |
| --- | --- |
| Objectives | Shift+O |
| Production | Shift+P |
| Economy and settlements | Shift+E |
| Settlement planning | Shift+B |
| Tactics | Shift+T |
| Faction powers | Shift+F |
| Ally requests (team matches) | Shift+R |

Shortcuts do nothing while a dialog is open or a text field has focus. They are ordinary control actions (`toolObjectives` and so on), so Controls can rebind them and reports clashes. An older profile that already uses one of these chords keeps it. Focus stays on the battlefield, so its keys keep working after a tool closes. Saves, Replay, Analysis, Photo mode, Controls and Report a bug follow below a divider. **More tools** opens Missions, Online, Competitions, Tournaments, the editor, Community packages and Cosmetics. It stays open under a dialog it launched so that focus returns to the launcher; Escape or a click on the battlefield closes it.

Controls also holds the edge scrolling checkbox. The hints under the selection panel show the current keys for the army, the next idle worker, the last alert and the stronghold.

The selection panel names a mixed group by its two largest kinds, such as “5 Harpooners, 2 Shell Riders + 1 more”. Hover the title for the full list. Building labels drop the player's own faction name, which stays in the accessible name and the tooltip.

Promotions and artifacts sit at the foot of the orders panel. Each kind of unit that has earned a promotion gets one row with its choices (`src/ui/SpecialistControls.ts`). A click promotes the most experienced unit of that kind, and Shift+click promotes all of them. Each artifact on the ground has one button, offered to the closest specialist.

### Tactical map

`src/ui/Minimap.ts` draws at the display's resolution. Terrain, resources and fog are cached in one layer; only terrain tiles that change in sight are repainted, so ground in the fog keeps its last seen look on every level. Buildings are framed squares, with a larger one for a headquarters, and troops are small marks. With patterns on, both carry the player's shape. Ore is orange, crystal violet and trees dark green.

### First battle guide

Until it is finished or skipped, the coach card leads with four steps: gather, build, recruit and fight. `src/ui/FirstMatchGuide.ts` reads each step from the player's observation, so orders given any way count. **Show me** selects the units involved. The guide is left out of missions and of matches loaded after their opening, and the coach settings can bring it back.

The practice coach writes out its first tip and lists the others by title. Hover or focus a title to read it, or press × to dismiss it. The checkbox turns the coach off.

## Touch

`src/ui/touch-mode.ts` watches the last pointer and writes it to `<html data-input>`. All of `src/ui/touch.css` hangs on `data-input='touch'`, so a mouse never sees any of it, and a laptop with a touch screen changes over with each tap or mouse movement. A pen counts as a finger.

| Gesture | Result |
| --- | --- |
| Drag | Moves the view, which coasts a little when the finger leaves in motion |
| Pinch | Zooms about the fingers and moves the view with them |
| Tap | Selects an own unit or building. With a selection, gives the order that fits the ground or target |
| Tap twice | Selects every unit of that kind on screen |
| Hold, then drag | Selects everyone in a box |
| Hold a unit | Adds it to the selection, or takes it out |
| Hold a button | Shows its tooltip, without pressing it |
| Hold a place on the tactical map | Sends the selection there. A tap moves the view, or gives the attack-move that is waiting |

With workers selected, a tap on a damaged building sends them to repair it; the second of two quick taps selects it instead. With a headquarters or barracks selected, a tap on the ground sets the rally point.

The strip at the bottom has Box, Add, Army, Idle, Groups, Attack, Hold and Clear. **Box** makes the next drag a selection box. **Add** stays on until pressed again and does what Shift does: taps add to the selection and orders queue. **Groups** saves and recalls five control groups. The buttons keep their places, so a second tap lands on the same one. They also work while another finger rests on the battlefield, where browsers send no click of their own.

A new building starts as an outline on open ground near the middle of the view. Drag it, or tap where it should stand, then press **Build here** or **Cancel**. While an attack-move or an ability waits for its target, the strip shows what to tap and a Cancel button.

A wall is drawn instead: drag one finger along the ground, or tap both ends. The strip counts the segments and their price. Drag a ring to move that end, drag elsewhere to start over, and use two fingers to move the view. **Build here** orders the wall, and **Add line** orders it and goes on from its end.

**Menu** in the resource bar opens the tool rail as a list with names, together with sound, display, full screen, home, last alert and the touch help. **Panels** hides the console and the coach. The coach folds when its title is tapped, and starts folded on a phone once the first battle guide is finished or skipped. **Leave battle** asks first. Panels with nothing to show stay out of the way. A phone held upright pauses the battle and asks to be turned. In a replay the strip goes away, and a phone has playback along the top and the director along the bottom.

`src/game/TouchGestures.ts` turns contacts into gestures and knows nothing about the game. `src/game/TouchControl.ts` gives them meaning on the battlefield, and `src/ui/TouchControls.ts` holds the strip, the menu and the long press. Phaser's own touch input is off. Contacts wider than 70 pixels count as a resting palm. Text that names the mouse goes through `inputWords`, so write instructions for the mouse and check how they read by touch.

## After a battle

The result card shows the battle time and, for each player, resources gathered, most units (workers included), losses and technologies from the recorded analysis. **Rematch** repeats a skirmish with the same setup and seed, so it is missing after a loaded save or mission. **Watch replay** plays the recording from its start.

The battle report fills the rest of the card. It has a timeline of army, income, buildings and enemy value destroyed for every player, the key moments, the best soldier, up to four awards, and losses and kills by unit type. Choosing a moment, or a point on the chart, opens the replay a few seconds before it. Lines differ in dash pattern as well as color, the arrow keys move along the chart, and a table repeats it in words.

| Module | Responsibility |
| --- | --- |
| `src/report/chronicle.ts` | Writes the match down. It reads the state after each step and never changes it. |
| `src/report/story.ts` | Key moments, the turning point, awards and the best soldier |
| `src/ui/BattleReport.ts` | The panel, downloaded when it is first shown |
| `src/app/battle-reports.ts` | Connects them to the match, the result card and the replay bar |

The chronicle keeps at most 241 samples; when there are more, it drops every second one and samples half as often. It covers every player, so `BattleReports.show` refuses while a match runs. Loading a save replays its recording to check it, and that rebuilds the chronicle; a save without a usable recording starts a new one, and the report says when it began. An online client records only the sides the server discloses in full, so its report has no enemy lines and no awards.

- **Turning point:** the winners' share of the fighting strength of the two strongest teams last rose above half here. If they led all along, it is the battle that cost the others the most in comparison, called the decisive battle.
- **Battle:** three or more deaths within 13 tiles, with pauses of at most 12 seconds. A longer siege is split every 90 seconds.
- **Awards:** only for a clear first place. A tie gives none.

## Missions and online matches

A new mission waits behind its briefing until the player chooses **Return to battle**. Pausing a mission shows the briefing again.

A player who has the Online dialog open follows the host into the match when it starts. In an online match, **Online** offers **Surrender**, which asks for a second press. After the match the same lobby offers **Rematch**: the first player opens a new lobby with the same settings, and the others join it with **Join rematch**.

### Playback

`src/ui/ReplayBar.ts` shows a bar under the resource bar while a replay is on screen: play or pause, a slider with a mark for each battle, six speeds and **Exit**. The arrow keys move the slider five seconds, and Page Up and Page Down thirty. A jump carries on playing if the replay was playing, and the button starts over once the recording has ended. The camera stays where it was. A long jump uses the nearest earlier autosave or checkpoint. The Replay page keeps the same controls and adds export. For a recording from other rules it shows a summary with charts, and can start a new match from the same opening.

The second row is about watching. **View** shows the battle as one player saw it, or everything; a replay opens with everything (`src/game/EveryoneView.ts`). Saves and bug reports made from a replay always hold the replayed match itself. **Next battle** jumps to the next large fight, and **Report** opens the battle report.

**Director** moves the camera (`src/game/Director.ts` picks the shots, `src/game/DirectorCamera.ts` moves). Fights, sieges, new ages and new strongholds heat up the place where they happen. A shot stays at least 4.5 seconds unless something much bigger starts, glides to nearby places and cuts to distant ones, and with nothing to see it visits the armies in turn. **Follow** limits it to one player. Any movement of the camera by the viewer switches the director off at once. With reduced motion it only cuts. It uses the state on screen, so it never goes where the chosen view cannot see.

A spectator of an online match gets the same row without playback: the server's delay, **Director**, and **View** for another player. Each view needs the server's permission, there is no view of everything, and the battle report appears when the match is over.

## Adding a tool

Append a button to the shared toolbar, then add its name to `TOOL_CATALOG` in `src/ui/toolCatalog.ts` with a group and a 24 × 24 outline path. For a shortcut, add a `ToolAction` to `src/game/Controls.ts` and name it in the entry. The rail watches the toolbar, so late-loaded panels are sorted too. A name missing from the catalog lands in Workshop with a generic icon.

Browser checks that need a folded control should call `revealTools` or `openAdvancedOptions` from `scripts/ui-tools.mjs`.

## Styling

`src/ui/theme.css` defines the shared fonts, surfaces, control colours, edges, radii, shadows and focus ring. `factionChrome.css` points the same custom properties at the active faction during a match. Panel stylesheets should use these properties instead of literal colours. Animation is reduced to an instant change under `prefers-reduced-motion`.
