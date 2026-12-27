// Canvas implementation of the same twelve-word display list as SDL.
const fonts = ['Arial, sans-serif', 'bold Arial, sans-serif', 'Georgia, serif', 'bold Georgia, serif'];
const decoder = new TextDecoder();
const css = value => '#' + value.toString(16).padStart(6, '0');

export class Painter {
  #images = new Map();
  #surfaces = [];
  constructor(canvas) {
    this.ctx = canvas.getContext('2d', { alpha: false });
  }
  #image(name) {
    let image = this.#images.get(name);
    if (!image) {
      if (!name.startsWith('/assets/') || name.includes('..')) throw new Error('Unexpected image name.');
      image = new Image();
      image.src = '.' + name;
      image.onerror = () => console.error('Missing game art', name);
      this.#images.set(name, image);
    }
    return image;
  }
  preload(names) {
    return Promise.all(names.map(name => this.#image(name).decode()));
  }
  #bitmap(id, data, start, width, height, upload) {
    let surface = this.#surfaces[id];
    if (!surface || surface.width !== width || surface.height !== height) {
      surface = document.createElement('canvas');
      surface.width = width;
      surface.height = height;
      this.#surfaces[id] = surface;
    }
    if (upload) {
      const pixels = new Uint8ClampedArray(data.buffer, data.byteOffset + start, width * height * 4);
      surface.getContext('2d').putImageData(new ImageData(pixels, width, height), 0, 0);
    }
    return surface;
  }
  paint({ scale, words: p, bytes }) {
    const ctx = this.ctx;
    ctx.save();
    ctx.setTransform(scale, 0, 0, scale, 0, 0);
    ctx.textBaseline = 'middle';
    ctx.lineWidth = 1;
    ctx.save();
    for (let i = 0; i < p.length; i += 12) {
      const op = p[i], x = p[i+1], y = p[i+2], w = p[i+3], h = p[i+4];
      const color = p[i+5], a = p[i+7], u = p[i+8], v = p[i+9], sw = p[i+10], sh = p[i+11];
      ctx.globalAlpha = p[i+6];
      switch (op) {
        case 0: ctx.fillStyle = css(color); ctx.fillRect(x, y, w, h); break;
        case 1: ctx.strokeStyle = css(color); ctx.strokeRect(x, y, w, h); break;
        case 2:
          ctx.beginPath();
          ctx.moveTo(x, y); ctx.lineTo(w, h);
          ctx.strokeStyle = css(color); ctx.stroke();
          break;
        case 3: case 4:
          ctx.beginPath();
          if (op === 3) {
            ctx.moveTo(x, y-h/2); ctx.lineTo(x+w/2, y); ctx.lineTo(x, y+h/2); ctx.lineTo(x-w/2, y);
            ctx.closePath();
          } else ctx.ellipse(x, y, w/2, h/2, 0, 0, 2*Math.PI);
          if (a) { ctx.strokeStyle = css(color); ctx.stroke(); }
          else { ctx.fillStyle = css(color); ctx.fill(); }
          break;
        case 5: {
          const text = decoder.decode(bytes.subarray(u, u+v));
          ctx.font = fonts[a & 3].replace(/([A-Z])/, h + 'px $1');
          ctx.textAlign = ['left', 'center', 'right'][a >> 2];
          ctx.fillStyle = css(color);
          if (w > 0) ctx.fillText(text, x, y, w);
          else ctx.fillText(text, x, y);
          break;
        }
        case 6: {
          const name = decoder.decode(bytes.subarray(color, color + a));
          const picture = this.#image(name);
          if (!picture.complete || !picture.naturalWidth) break;
          if (sw > 0) ctx.drawImage(picture, u, v, sw, sh, x, y, w, h);
          else {
            const ratio = Math.min(w / picture.naturalWidth, h / picture.naturalHeight);
            const iw = ratio * picture.naturalWidth, ih = ratio * picture.naturalHeight;
            ctx.drawImage(picture, x + (w-iw)/2, y + (h-ih)/2, iw, ih);
          }
          break;
        }
        case 7: {
          const gradient = ctx.createLinearGradient(0, y, 0, y+h);
          gradient.addColorStop(0, css(color)); gradient.addColorStop(1, css(a));
          ctx.fillStyle = gradient;
          ctx.fillRect(x, y, w, h);
          break;
        }
        case 8:
          ctx.restore(); ctx.save();
          if (w > 0) { ctx.beginPath(); ctx.rect(x, y, w, h); ctx.clip(); }
          break;
        case 9: case 10: {
          const surface = this.#bitmap(op === 10 ? 2 : a, bytes, color, sw, sh, op !== 10 || a !== 0);
          ctx.imageSmoothingEnabled = op === 10 || a !== 0;
          ctx.drawImage(surface, x, y, w, h);
          ctx.imageSmoothingEnabled = true;
          break;
        }
        default: throw new Error(`Unknown display command ${op}.`);
      }
    }
    ctx.restore();
    ctx.restore();
  }
}
