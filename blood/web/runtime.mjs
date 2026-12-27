// An owning wrapper around the freestanding Blood module. Every pointer here
// is a scratch buffer, never a reference into a running game's state.
export class Runtime {
  #io = {ptr: 0, size: 0};
  #commands = {ptr: 0, size: 0};
  #encoder = new TextEncoder();
  #decoder = new TextDecoder();

  constructor(instance, seed, room = false) {
    this.api = instance.exports;
    this.api.__wasm_call_ctors?.();
    this.room = room;
    this.handle = room ? this.api.ovf_room_new(seed) : this.api.ovf_new(seed);
  }

  #reserve(block, size) {
    if (block.size < size) {
      if (block.ptr) this.api.blood_free(block.ptr, block.size);
      block.size = Math.max(size, 4096);
      block.ptr = this.api.blood_alloc(block.size, 16) >>> 0;
      if (!block.ptr) throw new Error('Could not allocate the Blood frame buffer.');
    }
    return block.ptr;
  }

  load(index, source) {
    const bytes = typeof source === 'string' ? this.#encoder.encode(source) : new Uint8Array(source);
    const ptr = this.#reserve(this.#io, bytes.length);
    new Uint8Array(this.api.memory.buffer, ptr, bytes.length).set(bytes);
    if (this.room) return Boolean(this.api.ovf_room_input(this.handle, index, ptr, bytes.length));
    if (!this.api.ovf_load(this.handle, index, ptr, bytes.length)) throw new Error(`Cannot read game data ${index}.`);
  }

  input(kind, x = 0, y = 0, key = 0, mods = 0, delta = 0) {
    this.api.ovf_input(this.handle, kind, x, y, key, mods, delta);
  }

  frame(width, height, dt) {
    const size = this.api.ovf_frame(this.handle, width, height, dt);
    const words = Number(size >> 32n);
    const bytes = Number(size & 0xffffffffn);
    const p = this.#reserve(this.#commands, words * 4);
    const q = this.#reserve(this.#io, bytes);
    const scale = this.api.ovf_paint(this.handle, p, words, q, bytes);
    // Memory can grow inside any export. Read views only after the final call.
    const memory = this.api.memory.buffer;
    return { scale, words: new Float32Array(memory, p, words), bytes: new Uint8Array(memory, q, bytes) };
  }

  drain() {
    const packets = this.#read(this.room ? this.api.ovf_room_output : this.api.ovf_outbox);
    return packets ? JSON.parse(packets) : [];
  }
  tick() { return Boolean(this.api.ovf_room_tick(this.handle)); }
  result() { return this.api.ovf_room_result(this.handle); }
  delta(left, right, outcome) { return this.api.ovf_rating_delta(left,right,outcome); }
  depart(index) { this.api.ovf_room_depart(this.handle, index); }

  save() { return this.#read(this.api.ovf_save); }
  suspend() { this.api.ovf_suspend(this.handle); }
  recording() { return this.#read(this.room ? this.api.ovf_room_recording : this.api.ovf_replay); }
  profile() { return this.#read(this.api.ovf_profile); }

  #read(read) {
    const n = read(this.handle, 0, 0) >>> 0;
    if (n === 0) return;
    const ptr = this.#reserve(this.#io, n);
    read(this.handle, ptr, n);
    return this.#decoder.decode(new Uint8Array(this.api.memory.buffer, ptr, n));
  }

  samples(n) {
    const p = this.#reserve(this.#io, n * 4);
    this.api.ovf_audio(this.handle, p, n);
    return new Float32Array(this.api.memory.buffer, p, n);
  }

  pad(buttons, axes, zoom, dt) {
    this.api.ovf_pad(this.handle, buttons, axes[0] || 0, axes[1] || 0, axes[2] || 0, axes[3] || 0, zoom, dt);
  }
  chord(key) { return Boolean(this.api.ovf_chord(this.handle,key)); }
  chooseFile() { return Boolean(this.api.ovf_import_requested(this.handle)); }
  download() { return this.#read(this.api.ovf_download); }
  capture() { return Boolean(this.api.ovf_capture(this.handle)); }

  step(ticks) { return this.api.ovf_step(this.handle, ticks) >>> 0; }

  close() {
    if (this.handle === null) return;
    if (this.room) this.api.ovf_room_free(this.handle);
    else this.api.ovf_free(this.handle);
    this.handle = null;
    for (const {ptr, size} of [this.#commands, this.#io]) if (ptr) this.api.blood_free(ptr, size);
  }
}
