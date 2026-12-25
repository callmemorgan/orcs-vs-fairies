import { expect, it } from 'vitest';
import { keepBufferOrder } from '../src/game/buffer-order';

const context = (renderer: string) => {
  const calls: string[] = [];
  return { calls, RENDERER: 7937 as const, getExtension: () => ({ UNMASKED_RENDERER_WEBGL: 2 }) as never, getParameter: (name: number) => name === 2 ? renderer : 'WebKit WebGL', bufferSubData: (...args: unknown[]) => void calls.push(`upload ${args.join()}`), flush: () => void calls.push('flush') };
};

it('sends drawing commands off before an upload with the OpenGL driver of NVIDIA', () => {
  const gl = context('ANGLE (NVIDIA Corporation, NVIDIA GeForce RTX 5090/PCIe/SSE2, OpenGL ES 3.2)');
  expect(keepBufferOrder(gl)).toBe(true);
  gl.bufferSubData(1, 2, 3);
  expect(gl.calls).toEqual(['flush', 'upload 1,2,3']);
});

it.each(['ANGLE (NVIDIA, Vulkan 1.4.357 (NVIDIA GeForce RTX 5090), NVIDIA)', 'ANGLE (NVIDIA, NVIDIA GeForce RTX 3060 Direct3D11 vs_5_0 ps_5_0)', 'ANGLE (AMD, Radeon, OpenGL ES 3.2)', 'Apple GPU'])('leaves %s alone', renderer => {
  const gl = context(renderer), { bufferSubData } = gl;
  expect(keepBufferOrder(gl)).toBe(false);
  expect(gl.bufferSubData).toBe(bufferSubData);
});
