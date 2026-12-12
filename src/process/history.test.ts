import { test } from "bun:test";
import { strict as assert } from "node:assert";
import { OutputHistory } from "./history";
test("history matches a contiguous tail across growth, wraps, oversized writes and external mutations", async () => {
  let seed = 42;
  const random = () => (seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0);
  for (const capacity of [1, 2, 7, 128, 1023, 1048576]) {
    const history = new OutputHistory(capacity);
    let expected = Buffer.alloc(0);
    for (let i = 0; i < (capacity > 1024 ? 40 : 500); i++) {
      const previous = history.snapshot();
      const count =
        [0, capacity, capacity + 1, Math.floor(capacity / 2), 1][i] ??
        random() % (capacity + 3);
      const bytes = Buffer.alloc(count);
      for (let n = 0; n < count; n++) bytes[n] = random() >>> 24;
      history.append(bytes);
      assert(Buffer.from(previous).equals(expected));
      expected = Buffer.concat([expected, bytes]).subarray(-capacity);
      bytes.fill(0);
      assert(Buffer.from(history.snapshot()).equals(expected));
      history.snapshot().fill(0);
      assert(Buffer.from(history.snapshot()).equals(expected));
    }
  }
}, 20000);
