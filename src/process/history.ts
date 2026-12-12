// Fixed-size tail. Allocate only on first output. A snapshot is an independent
// contiguous byte array, so a later write cannot mutate a pending export.
export class OutputHistory {
  private buffer?: Uint8Array;
  private cursor = 0;
  private size = 0;
  constructor(private readonly capacity = 1_048_576) {
    if (!Number.isSafeInteger(capacity) || capacity < 1)
      throw Error("Invalid history capacity");
  }
  append(bytes: Uint8Array) {
    if (!bytes.length) return;
    // Grow geometrically, so idle or quiet services need only a few KiB.
    const required = Math.min(this.capacity, this.size + bytes.length);
    if (!this.buffer || this.buffer.length < required) {
      const next = new Uint8Array(
        Math.min(
          this.capacity,
          Math.max(4096, 2 ** Math.ceil(Math.log2(required))),
        ),
      );
      if (this.buffer) next.set(this.buffer);
      this.buffer = next;
    }
    const buffer = this.buffer;
    if (bytes.length >= this.capacity) {
      buffer.set(bytes.subarray(-this.capacity));
      this.size = this.capacity;
      this.cursor = 0;
      return;
    }
    const n = Math.min(bytes.length, this.capacity - this.cursor);
    buffer.set(bytes.subarray(0, n), this.cursor);
    if (n < bytes.length) buffer.set(bytes.subarray(n));
    this.cursor = (this.cursor + bytes.length) % this.capacity;
    this.size = Math.min(this.capacity, this.size + bytes.length);
  }
  get length() {
    return this.size;
  }
  snapshot() {
    const buffer = this.buffer;
    if (!buffer) return new Uint8Array();
    if (this.size < this.capacity) return buffer.slice(0, this.size);
    const out = new Uint8Array(this.size);
    out.set(buffer.subarray(this.cursor));
    out.set(buffer.subarray(0, this.cursor), this.size - this.cursor);
    return out;
  }
}
