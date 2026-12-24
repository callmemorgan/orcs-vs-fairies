import { CHANNELS, soundSettings, type Channel, type SoundSettings } from '../audio/sound-settings';
import './sound-settings.css';

const LABELS: Readonly<Record<Channel, readonly [name: string, description: string]>> = {
  music: ['Music', 'Follows your faction and the course of the battle.'],
  effects: ['Effects', 'Fighting, work, alerts and buttons.'],
  ambience: ['Ambience', 'Wind, water, weather and wildlife.'],
};
const STEP = 5;

/** Volumes for music, effects and ambience. Changes are heard at once, so the battle carries on behind it. */
export function soundSettingsDialog(root: HTMLElement, settings: SoundSettings = soundSettings, preview: () => void = () => {}) {
  const dialog = document.createElement('dialog');
  dialog.className = 'sound-settings';
  dialog.setAttribute('aria-labelledby', 'sound-settings-title');
  dialog.innerHTML = `<header><h2 id="sound-settings-title">Sound settings</h2><button type="button" data-sound-close aria-label="Close sound settings">Close</button></header>
    <label class="sound-mute"><input type="checkbox" data-sound-mute /><span>Mute all sound</span></label>
    ${CHANNELS.map(channel => `<div class="sound-level"><label for="sound-${channel}">${LABELS[channel][0]}</label><output for="sound-${channel}"></output>
      <input id="sound-${channel}" type="range" min="0" max="100" step="${STEP}" data-sound-level="${channel}" aria-describedby="sound-${channel}-help" /><small id="sound-${channel}-help">${LABELS[channel][1]}</small></div>`).join('')}
    <footer><button type="button" data-sound-reset>Reset sound settings</button></footer>`;
  root.append(dialog);
  const mute = dialog.querySelector<HTMLInputElement>('[data-sound-mute]')!;
  const sliders = CHANNELS.map(channel => ({ channel, input: dialog.querySelector<HTMLInputElement>(`[data-sound-level="${channel}"]`)!, output: dialog.querySelector<HTMLOutputElement>(`output[for="sound-${channel}"]`)! }));
  let opener: HTMLElement | null = null, pressedOutside = false;

  function refresh() {
    const levels = settings.value;
    mute.checked = levels.muted;
    for (const { channel, input, output } of sliders) {
      const percent = Math.round(levels[channel] * 100), text = percent ? `${percent}%` : 'Off';
      if (input.value !== String(percent)) input.value = String(percent);
      input.setAttribute('aria-valuetext', text);
      output.textContent = text;
    }
    dialog.classList.toggle('muted', levels.muted);
  }
  function close() {
    if (!dialog.open) return;
    dialog.close();
    if (opener?.isConnected) opener.focus();
    opener = null;
  }
  const outside = ({ target, clientX: x, clientY: y }: MouseEvent) => {
    const { left, right, top, bottom } = dialog.getBoundingClientRect();
    return target === dialog && (x < left || x > right || y < top || y > bottom);
  };

  mute.addEventListener('change', () => settings.set({ muted: mute.checked }));
  for (const { channel, input } of sliders) {
    // Someone who turns a volume up wants to hear it.
    input.addEventListener('input', () => settings.set({ [channel]: Number(input.value) / 100, ...(Number(input.value) > settings.value[channel] * 100 ? { muted: false } : {}) }));
    if (channel === 'effects') input.addEventListener('change', preview);
  }
  dialog.querySelector('[data-sound-reset]')!.addEventListener('click', () => settings.reset());
  dialog.querySelector('[data-sound-close]')!.addEventListener('click', close);
  dialog.addEventListener('keydown', event => {
    event.stopPropagation();
    if (event.key === 'Escape') { event.preventDefault(); close(); }
  });
  dialog.addEventListener('pointerdown', event => { pressedOutside = outside(event); });
  dialog.addEventListener('click', event => { if (pressedOutside && outside(event)) close(); pressedOutside = false; });
  const unsubscribe = settings.subscribe(refresh);
  refresh();

  return {
    open() {
      if (dialog.open) return;
      opener = document.activeElement instanceof HTMLElement ? document.activeElement : null;
      refresh();
      dialog.showModal();
      mute.focus();
    },
    close,
    isOpen: () => dialog.open,
    dispose() { unsubscribe(); dialog.remove(); },
  };
}
