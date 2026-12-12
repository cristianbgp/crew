import { quote } from "./helpers";
import { test } from "bun:test";
import { bin } from "./terminal";
import { Terminal } from "@xterm/headless";
import { strict as assert } from "node:assert";
import { mkdtemp, writeFile, readFile, rm } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
test("terminal forwards Unicode, bracketed paste, Ctrl+C, cursor, focus and mouse protocols", async () => {
  const dir = await mkdtemp(join(tmpdir(), "crew-wire-"));
  const input = join(dir, "received");
  const command = quote(process.execPath) + " --no-env-file raw.ts";
  await writeFile(
    join(dir, "crew.toml"),
    '[services.raw]\ncwd="."\ncommand=' + JSON.stringify(command),
  );
  await writeFile(input, "");
  await writeFile(
    join(dir, "raw.ts"),
    String.raw`
import { appendFileSync } from "node:fs";
process.stdin.setRawMode(true);
process.stdin.on("data",b=>{
  appendFileSync("received",b);
  if(b.includes(0x0c)) process.stdout.write("\x1b[?1006l\x1b[HLEGACY");
});
process.stdout.write("\x1b[?1049h\x1b[?1h\x1b[?1004h\x1b[?1002h\x1b[?1006h\x1b[?2004h\x1b[HREADY");
`,
  );
  const term = new Terminal({ cols: 145, rows: 24, allowProposedApi: true });
  const child = Bun.spawn([bin], {
    cwd: dir,
    env: {
      ...process.env,
      TERM: "xterm-256color",
      SHELL: "/bin/sh",
      XDG_STATE_HOME: dir,
      CREW_THEME: "dark",
    },
    terminal: {
      cols: 145,
      rows: 24,
      data(_, bytes) {
        term.write(bytes);
      },
    },
  });
  const send = (s: string | Uint8Array) => child.terminal!.write(s);
  let expected = Buffer.alloc(0);
  async function verify(
    label: string,
    chunks: (string | Uint8Array)[],
    received: string | Buffer,
  ) {
    expected = Buffer.concat([expected, Buffer.from(received)]);
    for (const chunk of chunks) {
      send(chunk);
      await Bun.sleep(8);
    }
    const end = performance.now() + 700;
    while (
      (await readFile(input)).length < expected.length &&
      performance.now() < end
    )
      await Bun.sleep(10);
    assert.deepEqual(await readFile(input), expected, label);
  }
  try {
    const deadline = performance.now() + 4000;
    while (
      !term.buffer.active
        .getLine(4)
        ?.translateToString(true)
        .includes("READY") &&
      performance.now() < deadline
    )
      await Bun.sleep(15);
    assert(
      term.buffer.active.getLine(4)?.translateToString(true).includes("READY"),
    );
    const encoded = Buffer.from("界é");
    await verify(
      "Fragmented UTF-8 to child",
      [encoded.subarray(0, 1), encoded.subarray(1, 4), encoded.subarray(4)],
      "界é",
    );
    await verify(
      "Bracketed paste isolates shortcuts and newlines",
      ["\x1b[200~", "abc\n\x11\x0b", "\x1b[201~"],
      "\x1b[200~abc\n\x11\x0b\x1b[201~",
    );
    await verify("Ctrl+C without selection", ["\x03"], "\x03");
    await verify(
      "Application cursor and modified arrows",
      ["\x1b[A\x1b[1;5D"],
      "\x1bOA\x1b[1;5D",
    );
    await verify("Focus loss and return", ["\x1b[O\x1b[I"], "\x1b[O\x1b[I");
    await verify(
      "SGR mouse drag in pane coordinates",
      ["\x1b[<0;27;5M\x1b[<32;32;5M\x1b[<0;32;5m"],
      "\x1b[<0;1;1M\x1b[<32;6;1M\x1b[<0;6;1m",
    );
    await verify("Switch to legacy mouse reporting", ["\x0c"], "\x0c");
    const until = performance.now() + 2000;
    const legacy = () =>
      term.buffer.active.getLine(4)?.translateToString(true).includes("LEGACY");
    while (!legacy() && performance.now() < until) await Bun.sleep(10);
    assert(legacy());
    await verify(
      "X10 coordinates must be single bytes",
      ["\x1b[<0;126;5M"],
      Buffer.from([27, 91, 77, 32, 132, 33]),
    );
  } finally {
    send("\x11");
    const timer = setTimeout(() => child.kill("SIGTERM"), 2000);
    const code = await child.exited;
    clearTimeout(timer);
    term.dispose();
    child.terminal?.close();
    await rm(dir, { recursive: true, force: true });
    assert.equal(code, 0);
  }
}, 20000);
