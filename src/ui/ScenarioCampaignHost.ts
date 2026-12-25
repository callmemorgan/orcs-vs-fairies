import { campaignProgress, campaignRulesCompatibility, checkpointCampaignMission, chooseCampaignBranch, completeCampaignMission, createCampaignProfile, decodeCampaignProfile, prepareCampaignMission, resetCampaignMission } from '../core/campaign';
import { conquestRulesCompatibility, checkpointConquestBattle, completeConquestBattle, createConquestProfile, decodeConquestProfile, prepareConquestBattle, proposeConquest, waitConquestTurn } from '../core/conquest';
import { migrateCampaignProfile, migrateConquestProfile, type ProfileMigration } from '../core/profile-migration';
import { rulesName } from '../core/rules-order';
import { ScenarioRecorder } from '../core/scenario-recordings';
import { createScenario, restoreScenario, scenarioRulesCompatibility, scenarioSessionForState } from '../core/scenarios';
import type { CampaignMission, CampaignProfile } from '../core/campaign';
import type { ConquestMission, ConquestProfile } from '../core/conquest-types';
import type { GameState } from '../core/types';
import type { ScenarioSession } from '../core/scenario-types';
import type { SessionScenarioProfile } from '../core/session-storage';
import { CAMPAIGNS, SCENARIOS } from '../scenarios/campaigns';
import { ConquestTools } from './ConquestTools';
import { ProfileVault } from './ProfileVault';
import { ScenarioTools } from './ScenarioTools';
import './scenario-host.css';

interface HostCallbacks {
  state: () => GameState | null;
  /** The message appears once the battlefield is on screen. */
  launch: (session: ScenarioSession, inspectionReason?: string, message?: string) => void;
  menu: () => void;
  select: (ids: number[]) => void;
  center: (x: number, y: number) => void;
  notice: (text: string) => void;
  visibility: (open: boolean) => void;
  inspection: () => string | null;
  claimCampaignVictory?: (missionId: string, profile: CampaignProfile) => Promise<void>;
}
const campaignKey = 'ovf.campaign.v1', realmKey = 'ovf.conquest.v1';
const node = <K extends keyof HTMLElementTagNameMap>(tag: K, text?: string) => { const item = document.createElement(tag); if (text !== undefined) item.textContent = text; return item; };
function download(name: string, value: unknown): void {
  const url = URL.createObjectURL(new Blob([JSON.stringify(value, null, 2)], { type: 'application/json' })), anchor = node('a');
  anchor.href = url; anchor.download = name; anchor.click(); setTimeout(() => URL.revokeObjectURL(url), 1000);
}

/** Owns strategic profiles while the main application owns simulation and ordinary saves. */
export class ScenarioCampaignHost {
  private owner: SessionScenarioProfile | undefined;
  private recorder: ScenarioRecorder | undefined;
  private completionError = false;
  private checkpointAt = 0;
  private inspectionReason: string | undefined;
  private campaignImportGeneration = 0;
  /** What happened to a profile that an update of the rules changed. */
  private updateMessage: string | undefined;
  private rewardGeneration = 0;
  private rewardPending = false;
  private rewardClaimed = false;
  private hasCampaignSave = false;
  private hasRealmSave = false;
  private readonly panel = node('section');
  private readonly status = node('p');
  private readonly missionTools: ScenarioTools;
  private readonly realmTools: ConquestTools;
  private previousFocus: HTMLElement | null = null;
  private readonly saveCampaign = node('button', 'Save campaign profile');
  private readonly resumeCampaign = node('button', 'Resume saved campaign');
  private readonly claimReward = node('button', 'Claim campaign cosmetic reward');
  private readonly updateNotice = node('p');
  private readonly vault: ProfileVault;

  constructor(root: HTMLElement, toolbar: HTMLElement, private readonly callbacks: HostCallbacks, private readonly storage: Storage = localStorage) {
    this.panel.className = 'scenario-host-panel'; this.panel.hidden = true; this.panel.setAttribute('aria-label', 'Campaigns, missions and realms');
    const toolbarButton = node('button', 'Missions and realms'); toolbarButton.className = 'scenario-toolbar-button'; toolbar.append(toolbarButton);
    const close = node('button', 'Close missions'); close.className = 'small-button scenario-host-close'; close.onclick = () => this.setOpen(false);
    toolbarButton.onclick = () => this.setOpen(this.panel.hidden);
    this.panel.append(close); root.append(this.panel);
    this.missionTools = new ScenarioTools(this.panel, {
      session: () => this.session(), start: (session, reason) => { this.clear(); this.launch(session, reason); },
      reset: () => this.reset(), select: callbacks.select, center: callbacks.center, notice: callbacks.notice, readOnlyReason: () => this.reason(),
      campaign: {
        progress: () => this.owner?.kind === 'campaign' ? campaignProgress(this.owner.profile) : null,
        start: id => this.installRun('campaign', prepareCampaignMission(createCampaignProfile(id, crypto.randomUUID()))),
        continue: () => { if (this.owner?.kind === 'campaign') this.installRun('campaign', prepareCampaignMission(this.owner.profile)); },
        choose: id => { if (this.owner?.kind === 'campaign') { this.owner.profile = chooseCampaignBranch(this.owner.profile, id); this.persist(); this.update(); } },
      },
    }, { campaigns: CAMPAIGNS, scenarios: { ...SCENARIOS } });
    const profileControls = node('section'); profileControls.className = 'scenario-tools'; profileControls.setAttribute('aria-label', 'Campaign profile');
    this.status.setAttribute('role', 'status');
    this.resumeCampaign.onclick = () => this.run(() => { const saved = this.storage.getItem(campaignKey); if (!saved) throw new Error('No campaign is saved in this browser.'); this.restoreCampaign(saved); });
    this.saveCampaign.onclick = () => this.run(() => { if (this.owner?.kind === 'campaign') { const owner = this.snapshot()!; download(`${owner.profile.id}-campaign.json`, owner.profile); } });
    this.claimReward.onclick = () => { void this.claimCampaignReward(); };
    const file = node('input'); file.type = 'file'; file.accept = '.json,application/json'; file.setAttribute('aria-label', 'Import campaign profile');
    file.onchange = () => { const selected = file.files?.[0]; file.value = ''; if (selected) void this.importCampaignFile(selected); };
    const label = node('label', 'Load campaign profile'); label.append(file); profileControls.append(this.status, this.resumeCampaign, this.saveCampaign, label, this.claimReward); this.panel.append(profileControls);
    this.updateNotice.className = 'scenario-update-notice'; this.updateNotice.setAttribute('role', 'note'); this.updateNotice.hidden = true; close.after(this.updateNotice);
    this.vault = new ProfileVault(this.storage, download);
    this.realmTools = new ConquestTools(this.panel, {
      profile: () => this.owner?.kind === 'conquest' ? this.owner.profile : null, readOnlyReason: () => this.reason(),
      start: faction => this.showRealm({ kind: 'conquest', profile: createConquestProfile(faction, crypto.randomUUID()) }),
      battle: (region, mode) => { if (this.owner?.kind === 'conquest') this.installRun('conquest', prepareConquestBattle(this.owner.profile, region, mode)); },
      proposal: action => { if (this.owner?.kind === 'conquest') { this.owner.profile = proposeConquest(this.owner.profile, action); this.persist(); } },
      wait: () => { if (this.owner?.kind === 'conquest') { this.owner.profile = waitConquestTurn(this.owner.profile); this.persist(); } },
      resume: () => { const saved = this.storage.getItem(realmKey); if (!saved) throw new Error('No realm is saved in this browser.'); this.restoreRealm(saved); },
      hasSave: () => this.hasRealmSave, import: input => this.restoreRealm(input),
      save: () => { if (this.owner?.kind === 'conquest') { const owner = this.snapshot()!; download(`${owner.profile.id}-realm.json`, owner.profile); } }, notice: callbacks.notice,
    });
    this.panel.append(this.vault.controls);
    const missions = this.panel.querySelector<HTMLDetailsElement>('.scenario-tools details')!, realms = this.panel.querySelector<HTMLDetailsElement>('.conquest-tools')!;
    realms.addEventListener('toggle', () => { if (realms.open) missions.open = false; }); missions.addEventListener('toggle', () => { if (missions.open) realms.open = false; });
    this.panel.addEventListener('keydown', event => { if (event.key === 'Escape') { event.stopPropagation(); this.setOpen(false); } });
    this.refreshSaveFlags();
    if (typeof window !== 'undefined') {
      window.addEventListener('storage', event => {
        if (event.key === null || event.key === campaignKey || event.key === realmKey) this.refreshSaveFlags();
      });
    }
    this.update();
  }
  get message(): string | undefined { return this.updateMessage; }
  private refreshSaveFlags(): void {
    try { this.hasCampaignSave = !!this.storage.getItem(campaignKey); } catch { this.hasCampaignSave = false; }
    try { this.hasRealmSave = !!this.storage.getItem(realmKey); } catch { this.hasRealmSave = false; }
  }
  private session(): ScenarioSession | null { const state = this.callbacks.state(); return state ? scenarioSessionForState(state) : null; }
  reason(): string | null {
    if (this.owner) return (this.owner.kind === 'campaign' ? campaignRulesCompatibility(this.owner.profile) : conquestRulesCompatibility(this.owner.profile)).reason ?? this.inspectionReason ?? this.callbacks.inspection();
    const session = this.session(); return this.inspectionReason ?? (session ? scenarioRulesCompatibility(session).reason : null) ?? this.callbacks.inspection();
  }
  private error(error: unknown): void { this.callbacks.notice(error instanceof Error ? error.message : 'The campaign could not be opened.'); }
  private run(action: () => void): void { try { action(); this.update(); } catch (error) { this.error(error); } }
  private async importCampaignFile(file: File): Promise<void> {
    const request = ++this.campaignImportGeneration;
    let input: string;
    try {
      if (file.size > 20 * 1024 * 1024) throw new Error('Campaign profile exceeds 20 MiB.');
      input = await file.text();
    } catch (error) {
      if (request === this.campaignImportGeneration) this.error(error);
      return;
    }
    if (request !== this.campaignImportGeneration) return;
    this.run(() => this.restoreCampaign(input));
  }
  private setOpen(open: boolean): void {
    const wasOpen = !this.panel.hidden, active = this.panel.ownerDocument.activeElement;
    if (open && !wasOpen) this.previousFocus = active as HTMLElement | null;
    this.panel.hidden = !open; this.callbacks.visibility(open);
    // The pause overlay takes focus when a match stops, so the panel claims it afterwards.
    if (open) { this.refreshSaveFlags(); this.update(); this.panel.querySelector<HTMLElement>('.scenario-host-close')?.focus(); }
    else if (wasOpen) { this.previousFocus?.focus(); this.previousFocus = null; }
  }
  private persist(): void {
    if (!this.owner) return;
    const key = this.owner.kind === 'campaign' ? campaignKey : realmKey;
    const problem = this.vault.write(key, this.owner.profile); if (problem) this.callbacks.notice(problem);
    if (key === campaignKey) this.hasCampaignSave = true; else this.hasRealmSave = true;
  }
  clear(): void { this.updateMessage = undefined; this.vault.reopen(); this.campaignImportGeneration++; this.rewardGeneration++; this.rewardPending = false; this.rewardClaimed = false; this.realmTools?.cancelPendingImport(); this.recorder?.destroy(); this.recorder = undefined; this.owner = undefined; this.inspectionReason = undefined; this.completionError = false; }
  resetCampaignReward(): void { this.rewardGeneration++; this.rewardPending = false; this.rewardClaimed = false; this.update(); }
  private launch(session: ScenarioSession, reason?: string, message?: string): void { this.inspectionReason = reason; this.updateMessage = message; this.setOpen(false); this.callbacks.launch(session, reason, message); this.checkpointAt = session.state.time; this.update(); }
  private installRun(kind: 'campaign', run: CampaignMission, message?: string): void;
  private installRun(kind: 'conquest', run: ConquestMission, message?: string): void;
  private installRun(kind: 'campaign' | 'conquest', run: CampaignMission | ConquestMission, message?: string): void {
    this.clear(); this.owner = { kind, profile: run.profile } as SessionScenarioProfile; this.recorder = run.recorder; this.launch(run.session, undefined, message); this.persist();
  }
  private showRealm(owner: Extract<SessionScenarioProfile, { kind: 'conquest' }>, message?: string): void { this.clear(); this.owner = owner; this.updateMessage = message; this.callbacks.menu(); this.persist(); this.setOpen(true); this.panel.querySelector<HTMLDetailsElement>('.conquest-tools')!.open = true; }
  /** Brings a decoded profile from earlier rules up to date. If that fails, the original stays open for inspection. */
  private carryOn<T extends CampaignProfile | ConquestProfile>(decoded: T, migrate: (profile: T) => ProfileMigration<T> | null): { profile: T; message?: string } {
    let migration: ProfileMigration<T> | null = null;
    try { migration = migrate(decoded); } catch (error) { this.callbacks.notice(`This profile could not be updated to the current rules, so it is open for inspection. ${error instanceof Error ? error.message : ''}`.trim()); }
    if (!migration) return { profile: decoded };
    const kind = 'campaignId' in decoded ? 'campaign' : 'realm', message = `The rules of the game changed. Your ${kind} from ${rulesName(migration.from)} carries on, and everything you won stays.${migration.restarted ? ' The battle you were in starts again from its beginning.' : ''}`;
    return { profile: migration.profile, message };
  }
  private restoreCampaign(input: unknown): void {
    const { profile, message } = this.carryOn(decodeCampaignProfile(input), migrateCampaignProfile), reason = campaignRulesCompatibility(profile).reason;
    if (!reason && (profile.active || profile.history.length === 0)) { this.installRun('campaign', prepareCampaignMission(profile), message); return; }
    this.clear(); this.owner = { kind: 'campaign', profile };
    const checkpoint = profile.active?.checkpoint ?? profile.history.at(-1)?.checkpoint;
    if (checkpoint) this.launch(restoreScenario(checkpoint), reason ?? undefined, message);
    else { this.updateMessage = message; this.callbacks.menu(); this.setOpen(true); }
    this.persist(); this.update();
  }
  private restoreRealm(input: unknown): void {
    const { profile, message } = this.carryOn(decodeConquestProfile(input), migrateConquestProfile), reason = conquestRulesCompatibility(profile).reason;
    if (profile.active && !reason) { this.installRun('conquest', prepareConquestBattle(profile, profile.active.regionId, profile.active.mode), message); return; }
    if (profile.active) { this.clear(); this.owner = { kind: 'conquest', profile }; this.launch(restoreScenario(profile.active.checkpoint), reason!); this.persist(); }
    else this.showRealm({ kind: 'conquest', profile }, message);
  }
  /** Opens a saved match whose campaign or realm has to be brought up to date first. False when it needs no update. */
  resume(owner: SessionScenarioProfile, before?: () => void): boolean {
    let updated: boolean;
    try { updated = !!(owner.kind === 'campaign' ? migrateCampaignProfile(owner.profile) : migrateConquestProfile(owner.profile)); } catch { return false; }
    if (updated) { before?.(); this.run(() => { if (owner.kind === 'campaign') this.restoreCampaign(owner.profile); else this.restoreRealm(owner.profile); }); }
    return updated;
  }
  install(owner: SessionScenarioProfile | undefined, state: GameState): string | null {
    this.clear(); this.owner = owner; const session = scenarioSessionForState(state);
    const reason = owner ? (owner.kind === 'campaign' ? campaignRulesCompatibility(owner.profile) : conquestRulesCompatibility(owner.profile)).reason : session ? scenarioRulesCompatibility(session).reason : null;
    this.inspectionReason = reason ?? undefined;
    if (owner?.profile.active && session && !reason) this.recorder = new ScenarioRecorder(session, owner.profile.active.recording);
    this.checkpointAt = state.time; this.update(); return reason;
  }
  private checkpoint(): void {
    const session = this.session();
    if (this.owner?.profile.active && session && this.recorder && !this.reason()) {
      this.owner.profile = this.owner.kind === 'campaign' ? checkpointCampaignMission(this.owner.profile, session, this.recorder) : checkpointConquestBattle(this.owner.profile, session, this.recorder);
      this.checkpointAt = session.state.time; this.persist();
    }
  }
  snapshot(): SessionScenarioProfile | undefined {
    this.checkpoint();
    return this.owner ? structuredClone(this.owner) : undefined;
  }
  private rewardAvailable(): boolean {
    return !!this.callbacks.claimCampaignVictory && this.owner?.kind === 'campaign' && !this.owner.profile.active && !this.owner.profile.carried && campaignProgress(this.owner.profile).finished && !this.reason();
  }
  private async claimCampaignReward(): Promise<void> {
    if (!this.rewardAvailable() || this.rewardPending || this.rewardClaimed || this.owner?.kind !== 'campaign') return;
    const profile = structuredClone(this.owner.profile), missionId = CAMPAIGNS[profile.campaignId].chapters[3], generation = this.rewardGeneration;
    this.rewardPending = true; this.update();
    try {
      await this.callbacks.claimCampaignVictory!(missionId, profile);
      if (generation !== this.rewardGeneration) return;
      this.rewardClaimed = true;
      this.callbacks.notice('Campaign victory verified. Open Cosmetics to choose earned items.');
    } catch (error) { if (generation === this.rewardGeneration) this.error(error); }
    finally { if (generation === this.rewardGeneration) { this.rewardPending = false; this.update(); } }
  }
  step(): void {
    const session = this.session(); if (!this.owner?.profile.active || !session || !this.recorder || this.completionError || this.reason()) return;
    if (session.runtime.outcome !== 'playing' && (this.owner.kind === 'conquest' || session.runtime.outcome === 'won')) {
      try {
        const recording = this.recorder.archive(); this.owner.profile = this.owner.kind === 'campaign' ? completeCampaignMission(this.owner.profile, session, recording) : completeConquestBattle(this.owner.profile, session, recording);
        this.recorder.destroy(); this.recorder = undefined; this.persist(); this.update();
      } catch (error) { this.completionError = true; this.error(error); }
    } else if (session.state.time - this.checkpointAt >= 2) { try { this.checkpoint(); } catch (error) { this.completionError = true; this.error(error); } }
  }
  private reset(): void {
    if (this.reason()) throw new Error(this.reason()!);
    if (this.owner?.kind === 'campaign' && this.owner.profile.active) this.installRun('campaign', resetCampaignMission(this.owner.profile));
    else if (this.owner?.kind === 'conquest' && this.owner.profile.active) this.installRun('conquest', prepareConquestBattle({ ...this.owner.profile, active: null }, this.owner.profile.active.regionId, this.owner.profile.active.mode));
    else {
      // A finished chapter from earlier rules can also be tried again, so only its definition counts.
      const session = this.session(); if (session) { const again = createScenario(session.definition); this.clear(); this.launch(again); }
    }
  }
  update(options: { blocked?: boolean; photo?: boolean; polling?: boolean } = {}): void {
    if ((options.blocked || options.photo) && !this.panel.hidden) this.setOpen(false);
    this.panel.classList.toggle('scenario-photo-hidden', !!options.photo);
    if (options.polling && this.panel.hidden && !this.owner && !this.session()) return;
    this.missionTools?.update(); this.realmTools?.update();
    this.saveCampaign.disabled = this.owner?.kind !== 'campaign';
    this.claimReward.hidden = !this.callbacks.claimCampaignVictory || this.owner?.kind !== 'campaign' || !campaignProgress(this.owner.profile).finished;
    this.claimReward.disabled = !this.rewardAvailable() || this.rewardPending || this.rewardClaimed;
    this.claimReward.textContent = this.rewardPending ? 'Verifying campaign reward…' : this.rewardClaimed ? 'Campaign reward claimed' : 'Claim campaign cosmetic reward';
    this.resumeCampaign.disabled = !this.hasCampaignSave;
    this.updateNotice.hidden = !this.updateMessage; this.updateNotice.textContent = this.updateMessage ?? '';
    const carried = this.owner?.kind === 'campaign' ? this.owner.profile.carried?.chapters : undefined;
    this.claimReward.title = carried ? 'The server can only check campaigns played under one set of rules. Finish a new campaign to earn this reward.' : '';
    const standing = carried ? `. ${carried === 1 ? 'Chapter 1 was' : `Chapters 1–${carried} were`} won under earlier rules. The server cannot check ${carried === 1 ? 'it' : 'them'}, so this campaign earns no cosmetic reward.` : '';
    const nextStatus = this.owner?.kind === 'campaign' ? `${CAMPAIGNS[this.owner.profile.campaignId].title} · ${this.owner.profile.history.length}/4 chapters completed${standing}${this.reason() ? ` · ${this.reason()}` : ''}` : 'Campaign profiles preserve the army and chosen route.';
    if (this.status.textContent !== nextStatus) this.status.textContent = nextStatus;
  }
}
