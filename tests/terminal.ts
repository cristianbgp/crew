import { Terminal } from "@xterm/headless";
import { strict as assert } from "node:assert";
import { resolve } from "node:path";

export const bin = resolve(process.env.CREW_TEST_EXECUTABLE || "src/entry.ts");
export function workspace(
  dir: string,
  cols = 110,
  rows = 24,
  argv = [bin, "dev"],
) {
  const screen = new Terminal({ cols, rows, allowProposedApi: true });
  let raw = "";
  const child = Bun.spawn(argv, {
    cwd: dir,
    env: {
      ...process.env,
      CREW_THEME: "dark",
      COLORTERM: "truecolor",
      NO_COLOR: undefined,
      TERM: "xterm-256color",
      SSH_TTY: "test-osc",
      XDG_STATE_HOME: dir,
      SHELL: "/bin/sh",
    },
    terminal: {
      cols,
      rows,
      data(_, b) {
        screen.write(b);
        raw = (raw + Buffer.from(b).toString()).slice(-131072);
      },
    },
  });
  const frame = () =>
    Array.from(
      { length: screen.rows },
      (_, i) =>
        screen.buffer.active
          .getLine(i + screen.buffer.active.baseY)
          ?.translateToString(true) ?? "",
    );
  const send = (value: string) => child.terminal!.write(value);
  const wait = async (
    s: string,
    predicate = () => frame().join("\n").includes(s),
  ) => {
    const until = performance.now() + 4000;
    while (!predicate() && performance.now() < until && child.exitCode === null)
      await Bun.sleep(15);
    assert(predicate(), s + " missing\n" + frame().join("\n"));
  };
  const click = async (s: string) => {
    await wait(s);
    const lines = frame(),
      y = lines.findIndex((l) => l.includes(s)),
      x = lines[y].indexOf(s);
    send(
      "\x1b[<0;" +
        (x + 2) +
        ";" +
        (y + 1) +
        "M\x1b[<0;" +
        (x + 2) +
        ";" +
        (y + 1) +
        "m",
    );
  };
  const go = async (keys: string, marker: string) => {
    send(keys);
    await wait(marker);
  };
  const cmd = async (query: string, label: string) => {
    await go("\x0b", "Search services");
    await go(query + "\r", label);
  };
  const copied = (s: string) =>
    wait("OSC52 " + s, () =>
      raw.includes("\x1b]52;c;" + Buffer.from(s).toString("base64") + "\x07"),
    );
  async function close() {
    send("\x11");
    const timer = setTimeout(() => child.kill("SIGTERM"), 5500);
    const code = await child.exited;
    clearTimeout(timer);
    screen.dispose();
    child.terminal?.close();
    assert.equal(code, 0);
  }
  const resize = (w: number, h: number) => {
    screen.resize(w, h);
    child.terminal!.resize(w, h);
  };
  return {
    screen,
    resize,
    go,
    click,
    wait,
    send,
    copied,
    cmd,
    frame,
    close,
    child,
  };
}
