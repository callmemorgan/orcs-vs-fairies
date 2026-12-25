/**
 * Every stylesheet of the game, in cascade order. The first load carries all of them, so the
 * look of a panel never depends on which module happened to arrive first. Modules that load on
 * demand still import their own sheet, which keeps them usable on fixture pages.
 */
import './ui/economy-tools.css';
import './ui/tactics-tools.css';
import './ui/faction-tools.css';
import './ui/conquest-tools.css';
import './ui/scenario-tools.css';
import './ui/scenario-host.css';
import './ui/mod-library.css';
import './ui/scenario-authoring.css';
import './ui/editor-tools.css';
import './ui/community-browser.css';
import './ui/theme.css';
import './ui/style.css';
import './ui/start-menu.css';
import './ui/factionChrome.css';
import './ui/resource-icons.css';
import './ui/loading-screen.css';
import './ui/match-result.css';
import './ui/battle-report.css';
import './ui/display-settings.css';
import './ui/sound-settings.css';
import './ui/minimap-alerts.css';
import './ui/specialist-ui.css';
import './ui/world-tools.css';
import './ui/match-rules.css';
import './ui/objective-panel.css';
import './ui/session-tools.css';
import './ui/tool-rail.css';
import './ui/online-lobby.css';
import './ui/skirmish-roster.css';
import './ui/practice-coach.css';
import './ui/tournament-dashboard.css';
import './ui/competition-tools.css';
import './ui/cosmetic-tools.css';
import './ui/last-stand.css';
import './ui/replay-bar.css';
import './ui/touch.css';
