import { earlierRules } from '../core/rules-order';

const backupKey = (key: string) => `${key}.before-update`;
const LABELS: Record<string, string> = { 'ovf.campaign.v1': 'campaign', 'ovf.conquest.v1': 'realm' };

/**
 * Writes campaign and realm profiles to the browser. A stored profile from earlier rules is copied aside
 * before the first write over it, and the player can download that copy.
 */
export class ProfileVault {
  readonly controls = document.createElement('section');
  private readonly checked = new Set<string>();
  private readonly buttons = new Map<string, HTMLButtonElement>();

  constructor(private readonly storage: Storage, private readonly download: (name: string, value: unknown) => void) {
    this.controls.className = 'scenario-tools scenario-backups';
    this.controls.setAttribute('aria-label', 'Copies from before an update');
    const text = document.createElement('p');
    text.textContent = 'An update changed the rules. This browser keeps your profile as it was before.';
    this.controls.append(text);
    for (const [key, label] of Object.entries(LABELS)) {
      const button = document.createElement('button');
      button.type = 'button'; button.textContent = `Download earlier ${label}`;
      button.onclick = () => this.handOver(key);
      this.buttons.set(key, button); this.controls.append(button);
    }
    this.refresh();
  }

  /** Another profile takes over, so the next write must look at what it replaces. */
  reopen(): void { this.checked.clear(); }

  /** Returns a message when the player has to know something about their copy. */
  write(key: string, profile: unknown): string | null {
    let message: string | null = null;
    if (!this.checked.has(key)) {
      const stored = this.storage.getItem(key);
      if (stored && fromEarlierRules(stored)) {
        try { this.storage.setItem(backupKey(key), stored); }
        catch { this.save(key, stored); message = 'Browser storage is full, so your profile from before the update was downloaded as a file.'; }
        this.refresh();
      }
      this.checked.add(key);
    }
    const text = JSON.stringify(profile);
    try { this.storage.setItem(key, text); }
    catch (error) {
      // The profile in use matters more than its old copy, which the player gets as a file.
      const kept = [...this.buttons.keys()].filter(kind => this.storage.getItem(backupKey(kind)));
      if (!kept.length) throw error;
      for (const kind of kept) { this.handOver(kind); this.storage.removeItem(backupKey(kind)); }
      this.refresh();
      this.storage.setItem(key, text);
      message = 'Browser storage was full, so your profile from before the update was downloaded as a file.';
    }
    return message;
  }

  private handOver(key: string): void { const kept = this.storage.getItem(backupKey(key)); if (kept) this.save(key, kept); }
  private save(key: string, text: string): void { this.download(`${LABELS[key]}-before-update.json`, JSON.parse(text)); }

  private refresh(): void {
    let any = false;
    for (const [key, button] of this.buttons) {
      try { button.hidden = !this.storage.getItem(backupKey(key)); } catch { button.hidden = true; }
      any ||= !button.hidden;
    }
    this.controls.hidden = !any;
  }
}

function fromEarlierRules(text: string): boolean {
  try { return earlierRules((JSON.parse(text) as { simulationRevision?: string }).simulationRevision); } catch { return false; }
}
