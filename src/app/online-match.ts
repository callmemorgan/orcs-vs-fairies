import { OnlineApi, OnlineMatchConnection } from '../online/client';
import { observationToRenderState } from '../online/render-state';
import type { OnlineRenderState } from '../online/render-state';
import type { OnlineMatchRequest } from '../ui/OnlineLobby';
import type { App } from './app';

const SNAPSHOT_TIMEOUT_MS = 45_000;

/** The connection to a match on the server, and the latest view it sent. */
export class OnlineMatch {
  readonly api = new OnlineApi();
  connection?: OnlineMatchConnection;
  render?: OnlineRenderState;
  private connecting?: OnlineMatchConnection;

  constructor(private readonly app: App) {}

  async join(request: OnlineMatchRequest) {
    const { match, campaign, launcher, shell } = this.app, token = match.supersede();
    let latest: OnlineRenderState | undefined;
    this.connecting?.dispose();
    const noticeWhileWanted = (message: string) => { if (this.connection === connection || this.connecting === connection) shell.notice(message); };
    const connection = new OnlineMatchConnection({
      api: this.api, ...request,
      onObservation: view => {
        latest = observationToRenderState(view, request.role);
        if (this.connection === connection) { this.render = latest; match.scene?.applyRemoteFrame(latest); }
      },
      onStatus: (_status, message) => noticeWhileWanted(message),
      onReceipt: receipt => {
        if (this.connection === connection && !receipt.accepted) shell.notice(`The server rejected the order (${receipt.reason ?? 'unavailable'}).`);
      },
      onNotice: noticeWhileWanted,
    });
    this.connecting = connection;
    try {
      await connection.connect();
      await connection.waitForSnapshot(SNAPSHOT_TIMEOUT_MS);
      if (!match.isCurrent(token) || !latest) throw new Error('Another match replaced this connection request.');
      campaign.clear();
      launcher.launch({ state: latest.state, remote: { connection, render: latest }, token });
    } catch (error) {
      connection.dispose();
      if (this.connecting === connection) this.connecting = undefined;
      throw error;
    }
  }

  /** Gives up the match on screen. Missing when there is nothing to surrender. */
  get surrender(): (() => void) | undefined {
    const { match, shell } = this.app, { connection } = this;
    if (!connection || !match.scene || match.scene.readOnly || match.isEliminated || match.isOver) return undefined;
    return () => {
      if (!connection.dispatch({ type: 'surrender' })) shell.notice('The surrender was not sent. Wait for the connection to return, then try again.');
    };
  }

  /** Makes this the connection of the match on screen, and ends the previous one. */
  adopt(remote?: { connection: OnlineMatchConnection; render: OnlineRenderState }) {
    if (this.connection !== remote?.connection) {
      this.connection?.dispose();
      this.connection = remote?.connection;
      this.render = remote?.render;
    }
    if (remote && this.connecting === remote.connection) this.connecting = undefined;
  }

  close() {
    this.connecting?.dispose();
    this.connecting = undefined;
    this.adopt();
    this.render = undefined;
  }
}
