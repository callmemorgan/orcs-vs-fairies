import { renderEffect, type EffectId } from './effects';
import { renderInstrument, type InstrumentId } from './instruments';

/** Makes the recordings away from the main thread. A sound is `kind`, its name, and a note or a take. */
export interface SoundRequest { key: string; kind: 'instrument' | 'effect'; id: string; number: number }
export interface SoundResult { key: string; rate: number; channels: Float32Array<ArrayBuffer>[] }

const scope = self as unknown as {
  onmessage: ((event: MessageEvent<SoundRequest>) => void) | null;
  postMessage(message: SoundResult, transfer: Transferable[]): void;
};
scope.onmessage = ({ data: { key, kind, id, number } }) => {
  const { rate, channels } = kind === 'instrument' ? renderInstrument(id as InstrumentId, number) : renderEffect(id as EffectId, number);
  scope.postMessage({ key, rate, channels: channels as Float32Array<ArrayBuffer>[] }, channels.map(channel => channel.buffer as ArrayBuffer));
};
