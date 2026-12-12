import { renderWorkspace } from "./ui-helpers";
import { mkdtemp, rm, mkdir, writeFile } from "node:fs/promises";
import { resolve, join } from "node:path";
import { tmpdir } from "node:os";
import { createConfig } from "../src/config/store";
import { quote, alive } from "./helpers";
const seconds = Number(process.env.SOAK_SECONDS ?? 60);
const count = Number(process.env.SOAK_SERVICES ?? 12);
if (
  !Number.isInteger(seconds) ||
  seconds < 5 ||
  seconds > 86400 ||
  !Number.isInteger(count) ||
  count < 2 ||
  count > 64
)
  throw new Error("SOAK_SECONDS must be 5–86400; SOAK_SERVICES must be 2–64");
const services = Array.from({ length: count }, (_, i) => ({
  id: `service-${i}`,
  repo: `group-${i % 3}`,
  cwd: process.cwd(),
  command: `${quote(process.execPath)} ${quote(resolve("tests/fixtures/soak-output.ts"))}`,
  autostart: true,
}));
const dir = await mkdtemp(join(tmpdir(), "crew-soak-"));
process.env.XDG_STATE_HOME = dir;
const { path } = await createConfig(join(dir, "crew.toml"), {
  name: "Soak",
  services,
});
const t = await renderWorkspace(path, 100, 30);
const manager = t.manager;
const samples: {
  second: number;
  rssMiB: number;
  heapMiB: number;
  historyBytes: number;
  eventLoopDelayMs: number;
  inputMs: number;
}[] = [];
let totalBytes = 0;
const off = manager.onOutput((e) => {
  totalBytes += e.bytes.byteLength;
});
let pids: number[] = [];
const started = Date.now();
try {
  const deadline = performance.now() + 10000;
  while (
    manager.getSnapshot().some((s) => !s.pid) &&
    performance.now() < deadline
  )
    await Bun.sleep(20);
  if (manager.getSnapshot().some((s) => !s.pid))
    throw Error("Service startup failed");
  pids = manager
    .getSnapshot()
    .map((s) => s.pid!)
    .filter(Boolean);
  for (let i = 0; i < seconds; i++) {
    const tick = performance.now();
    await Bun.sleep(1000);
    const delay = Math.max(0, performance.now() - tick - 1000);

    const inputStart = performance.now();
    t.send(`ping-${i}\r`);
    while (
      !new TextDecoder()
        .decode(manager.history("service-0").subarray(-20000))
        .includes(`SOAK_ACK:ping-${i}\r`) &&
      performance.now() - inputStart < 2000
    )
      await Bun.sleep(10);
    const inputMs = performance.now() - inputStart;
    if (inputMs >= 2000)
      throw new Error("Interactive service failed to respond within 2 seconds");
    if (i % 10 === 0) {
      t.send("\x0b");
      if (!t.text().includes("Commands ·")) throw Error("Menu did not open");
      await Bun.sleep(40);
      t.send("\x1b");
    }
    if (services.some((s) => manager.historyLength(s.id) > 1048576))
      throw new Error("Replay buffer exceeded its bound");
    const memory = process.memoryUsage();
    samples.push({
      second: i + 1,
      rssMiB: memory.rss / 1048576,
      heapMiB: memory.heapUsed / 1048576,
      historyBytes: services.reduce(
        (n, s) => n + manager.historyLength(s.id),
        0,
      ),
      eventLoopDelayMs: delay,
      inputMs,
    });
    if ((i + 1) % 15 === 0)
      console.log(
        `Soak ${i + 1}/${seconds}s: RSS ${(memory.rss / 1048576).toFixed(1)} MiB`,
      );
  }
} finally {
  off();
  try {
    await t.close();
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}
if (pids.some(alive))
  throw new Error("Owned session remained alive after shutdown");
await mkdir("work", { recursive: true });
const result = {
  seconds: (Date.now() - started) / 1000,
  services: count,
  totalBytes,
  maxRssMiB: Math.max(...samples.map((s) => s.rssMiB)),
  maxInputMs: Math.max(...samples.map((s) => s.inputMs)),
  maxEventLoopDelayMs: Math.max(...samples.map((s) => s.eventLoopDelayMs)),
  cleanup: "all owned sessions stopped",
  samples,
};
await writeFile(
  "work/soak-verification.json",
  JSON.stringify(result, null, 2) + "\n",
);
console.log(
  JSON.stringify(
    {
      ...result,
      samples: `${samples.length} samples in work/soak-verification.json`,
    },
    null,
    2,
  ),
);
