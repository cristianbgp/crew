import { extractUrls, plainOutput } from "../process/diagnostics";
import type { Key, Rect } from "tui";
import type { Terminal } from "@xterm/headless";

export class ServiceLinks {
  generation = -1;
  urls: string[] = [];
  tail = "";
  decoder = new TextDecoder();
  feed(generation: number, bytes: Uint8Array) {
    if (this.generation !== generation) {
      this.generation = generation;
      this.urls = [];
      this.tail = "";
      this.decoder = new TextDecoder();
    }
    const raw = this.tail + this.decoder.decode(bytes, { stream: true });
    const last = Math.max(
      raw.lastIndexOf("\n"),
      raw.lastIndexOf("\r"),
      raw.lastIndexOf(" "),
      raw.lastIndexOf("\t"),
    );
    this.tail = raw.slice(last + 1).slice(-8192);
    if (last < 0 || !raw.includes("http")) return;
    this.urls = [
      ...new Set([
        ...this.urls,
        ...extractUrls(plainOutput(raw.slice(0, last + 1))),
      ]),
    ].slice(-12);
  }
  primary() {
    return (
      this.urls.find((s) =>
        ["localhost", "127.0.0.1", "[::1]"].includes(new URL(s).hostname),
      ) ?? this.urls[0]
    );
  }
}

export async function copy(value: string) {
  if (!value) return "Nothing to copy";
  const remote = process.env.SSH_TTY || process.env.SSH_CONNECTION;
  if (!remote) {
    const command =
      process.platform === "darwin"
        ? ["/usr/bin/pbcopy"]
        : process.env.WAYLAND_DISPLAY && Bun.which("wl-copy")
          ? ["wl-copy"]
          : process.env.DISPLAY && Bun.which("xclip")
            ? ["xclip", "-selection", "clipboard"]
            : null;
    if (command) {
      try {
        const child = Bun.spawn(command, {
          stdin: Buffer.from(value),
          stdout: "ignore",
          stderr: "ignore",
          timeout: 2000,
        });
        if ((await child.exited) === 0) return "Copied to clipboard";
      } catch {}
    }
  }
  process.stdout.write(
    "\x1b]52;c;" + Buffer.from(value).toString("base64") + "\x07",
  );
  return "Copy requested from terminal";
}

export function terminalBridge(t: Terminal, write: (s: string) => void) {
  let anchor = -1,
    tip = -1,
    drag = false,
    completed = "",
    sgr = false,
    hidden = false;
  function clear() {
    anchor = tip = -1;
    drag = false;
    completed = "";
  }
  function range(i: number) {
    return (
      anchor >= 0 &&
      tip !== anchor &&
      i >= Math.min(anchor, tip) &&
      i <= Math.max(anchor, tip)
    );
  }
  function content(start: number, end: number) {
    let result = "";
    const buf = t.buffer.active;
    for (
      let y = Math.floor(start / t.cols);
      y <= Math.floor(end / t.cols);
      y++
    ) {
      const line = buf.getLine(y);
      if (!line) continue;
      const from = Math.max(0, start - y * t.cols),
        to = Math.min(t.cols, end - y * t.cols + 1);
      if (y > Math.floor(start / t.cols) && !line.isWrapped) result += "\n";
      result += line.translateToString(true, from, to);
    }
    return result;
  }
  function selection() {
    return (
      completed ||
      (tip !== anchor && anchor >= 0
        ? content(Math.min(anchor, tip), Math.max(anchor, tip))
        : "")
    );
  }
  function visible() {
    const start = t.buffer.active.viewportY * t.cols;
    return content(start, start + t.cols * t.rows - 1).trimEnd();
  }
  for (const final of ["h", "l"])
    t.parser.registerCsiHandler({ prefix: "?", final }, (params) => {
      if (params.includes(1006)) sgr = final === "h";
      if (params.includes(25)) hidden = final === "l";
      if (params.includes(1049)) clear();
      return false;
    });
  t.onBinary((s) => write(s));
  t.onScroll(() => {
    if (!drag && completed) clear();
  });
  function mouse(k: Key, b: Rect) {
    const m = k.mouse!;
    let x = m.x - b.x,
      y = m.y - b.y;
    const action = m.action;
    const inside = x >= 0 && y >= 0 && x < t.cols && y < t.rows;
    if (!inside && !drag) return false;
    x = Math.max(0, Math.min(t.cols - 1, x));
    y = Math.max(0, Math.min(t.rows - 1, y));
    const mode = t.modes.mouseTrackingMode;
    const scroll = action.startsWith("scroll");
    if (mode !== "none" && !k.shift && inside && !drag) {
      if (
        (mode === "x10" && action !== "press") ||
        (action === "move" && mode !== "any") ||
        (action === "drag" && mode !== "drag" && mode !== "any")
      )
        return true;
      const code = scroll
        ? 64 +
          ["scroll-up", "scroll-down", "scroll-left", "scroll-right"].indexOf(
            action,
          )
        : (!sgr && action === "release"
            ? 3
            : ["left", "middle", "right", "none"].indexOf(m.button)) +
          (action === "move" || action === "drag" ? 32 : 0);
      const mods = Number(k.alt) * 8 + Number(k.ctrl) * 16;
      if (sgr)
        write(
          "\x1b[<" +
            (code + mods) +
            ";" +
            (x + 1) +
            ";" +
            (y + 1) +
            (action === "release" ? "m" : "M"),
        );
      else if (x < 223 && y < 223)
        write("\x1b[M" + String.fromCharCode(32 + code + mods, 33 + x, 33 + y));
      return true;
    }
    if (scroll) {
      if (action === "scroll-up" || action === "scroll-down")
        t.scrollLines(action === "scroll-up" ? -3 : 3);
      return true;
    }
    const i = (t.buffer.active.viewportY + y) * t.cols + x;
    if (action === "press" && m.button === "left") {
      clear();
      drag = true;
      anchor = tip = i;
    } else if (drag && (action === "drag" || action === "release")) {
      tip = i;
      if (action === "release") {
        drag = false;
        completed = selection();
      }
    }
    return true;
  }
  return {
    clear,
    range,
    selection,
    visible,
    mouse,
    get hidden() {
      return hidden;
    },
    get dragging() {
      return drag;
    },
  };
}
