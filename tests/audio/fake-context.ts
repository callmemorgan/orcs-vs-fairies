import { vi } from 'vitest';

/** Counts what is connected, so a test can tell that nothing was left behind. */
export function fakeContext(state: AudioContextState = 'running') {
  const live = new Set<object>(), sources: FakeSource[] = [];
  const parameter = (value = 0) => ({ value, setValueAtTime: vi.fn(), linearRampToValueAtTime: vi.fn(), setTargetAtTime: vi.fn(), cancelScheduledValues: vi.fn() });
  const node = <T extends object>(extra: T) => {
    const made = Object.assign({ connect: vi.fn((next: unknown) => { live.add(made); return next; }), disconnect: vi.fn(() => { live.delete(made); }) }, extra);
    return made;
  };
  interface FakeSource { onended: (() => void) | null; stopped?: number; stop(at?: number): void; start(at?: number): void }
  const context = {
    state, currentTime: 0, sampleRate: 48000, destination: {},
    resume: vi.fn(async () => { context.state = 'running'; }), suspend: vi.fn(async () => { context.state = 'suspended'; }), close: vi.fn(async () => { context.state = 'closed'; }),
    createBuffer: (numberOfChannels: number, length: number, sampleRate: number) => ({ numberOfChannels, length, sampleRate, duration: length / sampleRate, getChannelData: () => new Float32Array(length), copyToChannel() {} }),
    createGain: () => node({ gain: parameter(1) }), createStereoPanner: () => node({ pan: parameter() }), createConvolver: () => node({ buffer: null }),
    createBiquadFilter: () => node({ type: '', frequency: parameter(), Q: parameter(), gain: parameter() }), createAnalyser: () => node({ fftSize: 0, getFloatTimeDomainData() {} }),
    createDynamicsCompressor: () => node({ threshold: parameter(), knee: parameter(), ratio: parameter(), attack: parameter(), release: parameter() }),
    createOscillator: () => node({ frequency: parameter(), start: vi.fn(), stop: vi.fn() }),
    createBufferSource() {
      const source = node({ buffer: null, loop: false, playbackRate: parameter(1), detune: parameter(), onended: null as (() => void) | null, start: vi.fn(), stop: vi.fn((at = 0) => { source.stopped = at; }), stopped: undefined as number | undefined });
      sources.push(source);
      return source;
    },
  };
  return { context: context as unknown as AudioContext, raw: context, live, sources, end: () => { for (const source of sources.splice(0)) source.onended?.(); } };
}

/** A worker that answers at once with a short silence. */
export const instantWorker = () => {
  const port = { onmessage: null as ((event: MessageEvent) => void) | null, onerror: null as unknown, terminate: vi.fn(), postMessage({ key }: { key: string }) { queueMicrotask(() => port.onmessage?.({ data: { key, rate: 32000, channels: [new Float32Array(32000)] } } as MessageEvent)); } };
  return port;
};
