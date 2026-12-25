type Gl = Pick<WebGLRenderingContext, 'getExtension' | 'getParameter' | 'bufferSubData' | 'flush' | 'RENDERER'>;

/**
 * Phaser fills the same vertex buffer again for every batch of a frame. NVIDIA's OpenGL driver on Linux sometimes takes
 * the new content for the batch before, so most units were missing for a frame, about once a second in a big fight.
 * Sending the drawing commands off before each upload prevents nearly all of that. Other drivers do not need it.
 */
export function keepBufferOrder(gl: Gl): boolean {
  const name = String(gl.getParameter(gl.getExtension('WEBGL_debug_renderer_info')?.UNMASKED_RENDERER_WEBGL ?? gl.RENDERER));
  if (!/NVIDIA/i.test(name) || /Vulkan|Direct3D|Metal/i.test(name)) return false;
  const upload = gl.bufferSubData.bind(gl) as (...args: unknown[]) => void;
  gl.bufferSubData = (...args: unknown[]) => { gl.flush(); upload(...args); };
  return true;
}
