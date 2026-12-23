import type Phaser from 'phaser';

export interface AtlasFiles { key: string; image: string; data: string }

async function download(url: string, signal: AbortSignal): Promise<Response> {
  const response = await fetch(url, { signal });
  if (!response.ok) throw new Error(`${url} answered ${response.status}`);
  return response;
}

function loadImage(blob: Blob): Promise<HTMLImageElement> {
  const url = URL.createObjectURL(blob), image = new Image();
  return new Promise<HTMLImageElement>((resolve, reject) => {
    image.onload = () => resolve(image);
    image.onerror = () => reject(new Error('The atlas picture is damaged'));
    image.src = url;
  }).finally(() => URL.revokeObjectURL(url));
}

/**
 * Adds an atlas to a running match without dropping frames. Phaser's loader
 * hands WebGL a compressed picture, which the browser then decodes on the main
 * thread: about 100 ms for each sheet. An ImageBitmap is decoded in the background.
 */
export async function streamAtlas(textures: Phaser.Textures.TextureManager, atlas: AtlasFiles, signal: AbortSignal): Promise<void> {
  const [blob, frames] = await Promise.all([
    download(atlas.image, signal).then(response => response.blob()),
    download(atlas.data, signal).then(response => response.json() as Promise<object>),
  ]);
  const image = await loadImage(blob);
  // WebGL ignores Phaser's flip and alpha upload settings for a bitmap, so apply them here.
  const bitmap = (textures.game.renderer as Phaser.Renderer.WebGL.WebGLRenderer).gl
    ? await createImageBitmap(blob, { imageOrientation: 'flipY', premultiplyAlpha: 'premultiply' }).catch(() => undefined)
    : undefined;
  try {
    signal.throwIfAborted();
    const texture = textures.addAtlasJSONHash(atlas.key, (bitmap ?? image) as HTMLImageElement, frames);
    if (!texture) throw new Error(`Could not add atlas ${atlas.key}`);
    if (!bitmap) return;
    // Clicks read the picture's alpha, and a restored WebGL context uploads it again.
    // Keep the compressed picture for both, and free the decoded one.
    const [source] = texture.source;
    source.source = source.image = image;
    (source.glTexture as Phaser.Renderer.WebGL.Wrappers.WebGLTextureWrapper).pixels = image as never;
  } finally {
    bitmap?.close();
  }
}
