export interface PanelLauncher { label: string; className?: string; attributes?: Record<string, string> }

interface PanelStatus { blocked?: boolean }

/** Counts open requests across all lazy panels, so a slow download cannot open over a later choice. */
let latestRequest = 0;

export interface LazyPanelOptions<T> {
  toolbar: HTMLElement;
  /** One entry for each button the panel adds to its toolbar, in the same order. */
  launchers: PanelLauncher[];
  /** Import and mount the panel, putting its own launch buttons in `toolbar`. */
  mount: (toolbar: HTMLElement) => Promise<T>;
  onError: (message: string) => void;
}

/**
 * Shows a panel's toolbar buttons at once and downloads the panel on first use.
 * Afterwards the panel's own buttons take their place.
 */
export function mountLazyPanel<T>(options: LazyPanelOptions<T>) {
  let panel: T | undefined, loading: Promise<T> | undefined, blocked = false;
  const placeholders = options.launchers.map((launcher, index) => {
    const button = document.createElement('button');
    button.type = 'button';
    button.textContent = launcher.label;
    if (launcher.className) button.className = launcher.className;
    for (const [name, value] of Object.entries(launcher.attributes ?? {})) button.setAttribute(name, value);
    button.addEventListener('click', () => void open(index));
    options.toolbar.append(button);
    return button;
  });
  let buttons = placeholders;

  function load(): Promise<T> {
    return loading ??= (async () => {
      const holder = document.createElement('div');
      try {
        panel = await options.mount(holder);
      } catch (error) {
        loading = undefined;
        throw error;
      }
      buttons = Array.from(holder.children) as HTMLButtonElement[];
      placeholders.forEach((placeholder, index) => {
        const focused = document.activeElement === placeholder;
        placeholder.replaceWith(buttons[index]);
        if (focused) buttons[index].focus();
      });
      return panel;
    })();
  }

  async function open(index = 0) {
    const request = ++latestRequest;
    for (const button of placeholders) button.setAttribute('aria-busy', 'true');
    try {
      await load();
      if (!blocked && request === latestRequest) buttons[index].click();
    } catch (error) {
      console.error('Could not load a panel', error);
      options.onError('Could not load this panel. Check your connection and try again, or refresh the page.');
    } finally {
      for (const button of placeholders) button.removeAttribute('aria-busy');
    }
  }

  return {
    get panel() { return panel; },
    load,
    open,
    /** Blocks opening until the panel has loaded and can track its own status. */
    update(status: PanelStatus) {
      blocked = !!status.blocked;
      if (panel) (panel as { update?: (status: PanelStatus) => void }).update?.(status);
      else for (const button of placeholders) if (button.disabled !== blocked) button.disabled = blocked;
    },
  };
}
