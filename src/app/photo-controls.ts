import type { App } from './app';

/** The bar at the edge of the picture while photo mode hides the rest of the interface. */
export class PhotoControls {
  private readonly bar = document.createElement('section');

  constructor(private readonly app: App) {
    const hint = document.createElement('span');
    hint.textContent = 'Photo mode · Pan and zoom to compose your image';
    this.bar.className = 'photo-controls';
    this.bar.hidden = true;
    this.bar.append(hint, this.button('Download photo', () => this.capture()), this.button('Exit photo mode', () => app.match.scene?.setPhotoMode(false)));
    app.root.append(this.bar);
  }

  show(enabled: boolean) {
    this.app.root.classList.toggle('photo-mode', enabled);
    this.bar.hidden = !enabled;
  }

  private button(text: string, run: () => void) {
    const button = document.createElement('button');
    button.textContent = text;
    button.onclick = run;
    return button;
  }

  private capture() {
    const { game, scene } = this.app.match;
    if (!game || !scene?.photoMode) return;
    game.renderer.snapshot(image => {
      if (!(image instanceof HTMLImageElement)) return;
      const link = document.createElement('a');
      link.href = image.src;
      link.download = `orcs-vs-fairies-${scene.state.tick}.png`;
      link.click();
    });
  }
}
