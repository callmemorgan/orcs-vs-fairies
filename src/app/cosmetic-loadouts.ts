import type { FactionId, Side } from '../core/types';
import { resolveCosmeticLoadout, type CosmeticLoadout } from '../game/Cosmetics';
import { CosmeticApi } from '../online/cosmetic-client';
import type { Account } from '../online/protocol';
import type { CampaignProfile } from '../core/campaign';
import type { App } from './app';

/** Follows the signed-in account and dresses the match with the cosmetics its players chose. */
export class CosmeticLoadouts {
  readonly api = new CosmeticApi();
  /** Undefined until the first check, then null for a visitor who is not signed in. */
  private accountId?: string | null;
  private accountEpoch = 0;
  private readonly own = new Map<FactionId, CosmeticLoadout>();
  private hosted = new Map<Side, CosmeticLoadout>();
  private hostedRequest = 0;
  private checking = false;

  constructor(private readonly app: App) {}

  apply() {
    const { match, online, replay } = this.app, { scene, side } = match;
    if (!scene) return;
    if (online.connection) scene.setCosmeticLoadouts(this.hosted);
    else scene.setCosmeticLoadouts(replay.player ? new Map() : new Map([[side, this.own.get(scene.state.players[side].faction) ?? {}]]));
  }

  matchStarted() {
    this.hosted = new Map();
    this.apply();
    if (this.app.online.connection) void this.refreshHosted();
  }

  setOwn(faction: FactionId, loadout: CosmeticLoadout, accountId?: string) {
    if (accountId !== this.accountId) return;
    this.own.set(faction, loadout);
    this.apply();
  }

  async profileChanged(account?: Account) {
    if (account?.id === this.accountId) await this.refreshHosted();
  }

  accountChanged(account: Account | null) {
    const id = account?.id ?? null, { campaign, cosmetics } = this.app;
    if (this.accountId === id) return;
    this.accountId = id;
    this.accountEpoch++;
    campaign.resetCampaignReward();
    this.own.clear();
    this.apply();
    cosmetics.reset();
    if (id) void cosmetics.refresh();
  }

  /** Asks the server who is signed in. A failure leaves the last known account in place. */
  async refreshAccount() {
    if (this.checking) return;
    this.checking = true;
    const epoch = this.accountEpoch;
    try {
      const account = await this.app.online.api.session();
      if (epoch === this.accountEpoch) this.accountChanged(account);
    } catch { /* Local play does not need an account. */ } finally {
      this.checking = false;
    }
  }

  async claimCampaignVictory(missionId: string, profile: CampaignProfile) {
    const { accountId, accountEpoch } = this;
    const requireSameAccount = (message: string) => {
      if (accountId !== this.accountId || accountEpoch !== this.accountEpoch) throw new Error(message);
    };
    if (!accountId) throw new Error('Sign in through Online play before claiming campaign cosmetics.');
    await this.api.claimCampaignVictory(missionId, profile);
    requireSameAccount('The account changed while claiming the campaign reward. Review your cosmetic unlocks before retrying.');
    await this.app.cosmetics.refresh();
    requireSameAccount('The account changed while refreshing cosmetic unlocks.');
  }

  private async refreshHosted() {
    const { match, online } = this.app, request = ++this.hostedRequest, { connection } = online, { token } = match;
    if (!connection) return;
    const current = () => request === this.hostedRequest && connection === online.connection && match.isCurrent(token);
    try {
      const { players } = await this.api.matchCosmetics(connection.matchId), { scene } = match;
      if (!current() || !scene) return;
      this.hosted = new Map(players
        .filter(player => scene.state.players[player.side]?.faction === player.factionId)
        .map(player => [player.side, resolveCosmeticLoadout(player.factionId, player.loadout)]));
      this.apply();
    } catch {
      if (current()) { this.hosted.clear(); this.apply(); }
    }
  }
}
