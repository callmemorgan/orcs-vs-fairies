import type { GameState } from '../core/types';
import type { PackageIdentity } from '../ui/CreatorPanels';
import type { App } from './app';

/** Names the community or editor package behind the match on screen. */
export class PackageBadge {
  private readonly packages = new WeakMap<GameState, PackageIdentity>();
  private readonly badge = document.createElement('p');

  constructor(private readonly app: App) {
    this.badge.className = 'editor-package-badge';
    this.badge.setAttribute('aria-label', 'Running community package');
    this.badge.hidden = true;
    app.root.append(this.badge);
  }

  identity(state: GameState) { return this.packages.get(state); }

  remember(state: GameState, identity: PackageIdentity) {
    this.packages.set(state, identity);
    this.update();
  }

  update() {
    const { state } = this.app.match, label = state && this.packages.get(state)?.label || '';
    this.badge.textContent = label;
    this.badge.hidden = !label;
  }
}
