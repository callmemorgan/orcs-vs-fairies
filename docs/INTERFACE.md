# Interface guide

The interface supports 1280 × 720 and larger. Narrower windows keep every control reachable, with the sidebar turned into a scrolling strip.

## Start screen

- The launch bar at the bottom is outside the scrolling area, so **Begin skirmish** is always visible.
- Quick setup covers opponent, map size, seed and world. **Advanced options** holds difficulty, personality, opening, team setup, handicaps and mods, and its summary line shows the current AI choices while closed. If a setup cannot start, the section opens and the reason appears above the launch bar.
- The sidebar groups destinations as Play, Workshop, and Records and settings.

## In a match

`src/ui/ToolRail.ts` turns the same `.session-toolbar` into an icon rail. Launchers keep their text as their accessible name. The tooltip is drawn from `data-tool` and `data-shortcut`.

| Tool | Shortcut |
| --- | --- |
| Objectives | Shift+O |
| Production | Shift+P |
| Economy and settlements | Shift+E |
| Settlement planning | Shift+B |
| Tactics | Shift+T |
| Faction powers | Shift+F |
| Ally requests (team matches) | Shift+R |

Shortcuts do nothing while a dialog is open or a text field has focus. They are fixed, but a control profile that binds the same chord to a game action takes priority. Focus stays on the battlefield, so its keys keep working after a tool closes. Saves, Replay, Analysis, Photo mode, Controls and Report a bug follow below a divider. **More tools** opens Missions, Online, Competitions, Tournaments, the editor, Community packages and Cosmetics. It stays open under a dialog it launched so that focus returns to the launcher; Escape or a click on the battlefield closes it.

The practice coach writes out its first tip and lists the others by title. Hover or focus a title to read it, or press × to dismiss it. The checkbox turns the coach off.

## Adding a tool

Append a button to the shared toolbar, then add its name to `TOOL_CATALOG` in `src/ui/toolCatalog.ts` with a group and a 24 × 24 outline path. The rail watches the toolbar, so late-loaded panels are sorted too. A name missing from the catalog lands in Workshop with a generic icon.

Browser checks that need a folded control should call `revealTools` or `openAdvancedOptions` from `scripts/ui-tools.mjs`.

## Styling

`src/ui/theme.css` defines the shared fonts, surfaces, control colours, edges, radii, shadows and focus ring. `factionChrome.css` points the same custom properties at the active faction during a match. Panel stylesheets should use these properties instead of literal colours. Animation is reduced to an instant change under `prefers-reduced-motion`.
