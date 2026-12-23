# Interface guide

The interface supports 1280 × 720 and larger. Narrower windows keep every control reachable, with the sidebar turned into a scrolling strip. A phone or tablet without a mouse gets a notice (`src/ui/DeviceNotice.ts`) that explains the game needs a mouse and keyboard, offers to share the link, and lets the visitor look around anyway.

## Start screen

- The launch bar at the bottom is outside the scrolling area, so **Begin skirmish** is always visible.
- Quick setup covers opponent, map size, seed and world. **Advanced options** holds difficulty, personality, opening, team setup, handicaps and mods, and its summary line shows the current AI choices while closed. If a setup cannot start, the section opens and the reason appears above the launch bar.
- The first battle uses seed 4127. After that, each visit and each return to the menu offers a random seed until the player types one. The die button picks another. `/?seed=77` presets the field.
- Lists use `appearance: base-select` where the browser supports it and keep the native list elsewhere. They stay ordinary `<select>` elements.
- The sidebar groups destinations as Play, Workshop, and Records and settings. Display settings are there too; in a match they open from **Display** in the resource bar.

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

Promotions and artifacts sit at the foot of the orders panel. Each artifact on the ground has one button, offered to the closest specialist.

### Tactical map

`src/ui/Minimap.ts` draws at the display's resolution. Terrain, resources and fog are cached in one layer; only terrain tiles that change in sight are repainted, so ground in the fog keeps its last seen look on every level. Buildings are framed squares, with a larger one for a headquarters, and troops are small marks. With patterns on, both carry the player's shape. Ore is orange, crystal violet and trees dark green.

### First battle guide

Until it is finished or skipped, the coach card leads with four steps: gather, build, recruit and fight. `src/ui/FirstMatchGuide.ts` reads each step from the player's observation, so orders given any way count. **Show me** selects the units involved. The guide is left out of missions, and the coach settings can bring it back.

The practice coach writes out its first tip and lists the others by title. Hover or focus a title to read it, or press × to dismiss it. The checkbox turns the coach off.

## After a battle

The result card shows the battle time and, for each player, resources gathered, most units (workers included), losses and technologies from the recorded analysis. **Rematch** repeats a skirmish with the same setup and seed, so it is missing after a loaded save or mission. **Watch replay** plays the recording from its start. Online matches show the result without these extras.

## Missions and online matches

A new mission waits behind its briefing until the player chooses **Return to battle**. Pausing a mission shows the briefing again.

A player who has the Online dialog open follows the host into the match when it starts. In an online match, **Online** offers **Surrender**, which asks for a second press. After the match the same lobby offers **Rematch**: the first player opens a new lobby with the same settings, and the others join it with **Join rematch**.

## Adding a tool

Append a button to the shared toolbar, then add its name to `TOOL_CATALOG` in `src/ui/toolCatalog.ts` with a group and a 24 × 24 outline path. For a shortcut, add a `ToolAction` to `src/game/Controls.ts` and name it in the entry. The rail watches the toolbar, so late-loaded panels are sorted too. A name missing from the catalog lands in Workshop with a generic icon.

Browser checks that need a folded control should call `revealTools` or `openAdvancedOptions` from `scripts/ui-tools.mjs`.

## Styling

`src/ui/theme.css` defines the shared fonts, surfaces, control colours, edges, radii, shadows and focus ring. `factionChrome.css` points the same custom properties at the active faction during a match. Panel stylesheets should use these properties instead of literal colours. Animation is reduced to an instant change under `prefers-reduced-motion`.
