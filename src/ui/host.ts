// Use the SDK's cell renderer and keyboard decoder directly. crew owns process
// lifetime so a terminal signal cannot cut short a five-second service shutdown.
import {
  createCells,
  createRenderer,
  colorDepthOf,
  createStyles,
  createKeyReader,
  fill,
  write,
  clear,
  type Rect,
  type StyleInput,
  type Key,
} from "tui";
import { hostInput } from "../terminal/input";
import { workspaceTitle } from "../terminal/title";
import { writeSync } from "node:fs";
export interface Frame {
  cells: ReturnType<typeof createCells>;
  styles: ReturnType<typeof createStyles>;
  rect: Rect;
  cursor: { x: number; y: number } | null;
}
export function text(
  f: Frame,
  x: number,
  y: number,
  s: string,
  style: number | StyleInput,
  clip = f.rect,
) {
  if (y < clip.y || y >= clip.y + clip.rows) return x;
  return write(
    f.cells,
    x,
    y,
    // oxlint-disable-next-line no-control-regex -- terminal control bytes
    s.replace(/[\x00-\x1f\x7f-\x9f]/g, " "),
    typeof style === "number" ? style : f.styles.style(style),
    clip.x + clip.columns,
    clip.x,
  );
}
export function paint(f: Frame, r: Rect, style: StyleInput) {
  fill(f.cells, r, f.styles.style(style));
}
export function title(name: string | null) {
  process.stdout.write("\x1b]0;" + workspaceTitle(name) + "\x07");
}
export function themeReply(s: string) {
  const rgb =
    /^11;(?:rgb:([a-f0-9]+)\/([a-f0-9]+)\/([a-f0-9]+)|#([a-f0-9]{6}))$/i.exec(
      s,
    );
  if (!rgb) return;
  const [r, g, b] = (rgb[4]?.match(/../g) ?? rgb.slice(1, 4)).map(
    (c) => parseInt(c, 16) / (16 ** c.length - 1),
  );
  return 0.2126 * r + 0.7152 * g + 0.0722 * b > 0.52 ? "light" : "dark";
}
export function startHost(
  view: (f: Frame) => void,
  key: (k: Key) => void,
  theme: (light: boolean) => void,
  quit: (error?: unknown) => void,
) {
  const input = process.stdin,
    out = process.stdout;
  const reader = createKeyReader(),
    decoder = new TextDecoder();
  const colors = colorDepthOf(process.env);
  const styles = createStyles();
  let renderer = createRenderer(styles, { colors });
  const f: Frame = {
    cells: createCells(1, 1),
    rect: { x: 0, y: 0, columns: 1, rows: 1 },
    styles,
    cursor: null,
  };
  let flush: ReturnType<typeof setTimeout> | undefined,
    closed = false,
    queued = false,
    blocked = false;
  function draw() {
    queued = false;
    if (closed || blocked) return;
    try {
      const columns = Math.max(1, out.columns || 80),
        rows = Math.max(1, out.rows || 24);
      if (columns !== f.rect.columns || rows !== f.rect.rows) {
        f.rect = { x: 0, y: 0, columns, rows };
        f.cells = createCells(columns, rows);
        renderer.resize(columns);
      }
      // A service may emit a different RGB value on every frame. The SDK
      // interns styles for the renderer lifetime. Reset both tables together.
      if (f.styles.attributes.length > 65536) {
        f.styles = createStyles();
        renderer = createRenderer(f.styles, { colors });
        renderer.resize(columns);
      }
      clear(f.cells);
      f.cursor = null;
      view(f);
      const bytes = renderer.render(f.cells, f.cursor);
      if (bytes.length && !out.write(Buffer.from(bytes))) {
        blocked = true;
        out.once("drain", drain);
      }
    } catch (e) {
      quit(e);
    }
  }
  function drain() {
    blocked = false;
    redraw();
  }
  function redraw() {
    if (!queued && !closed) {
      queued = true;
      queueMicrotask(draw);
    }
  }
  function dispatch(keys: Key[]) {
    try {
      let changed = false;
      for (const k of keys) {
        if (k.event === "release") continue;
        if (k.name === "reply") {
          const mode = themeReply(k.text);
          if (mode) {
            theme(mode === "light");
            changed = true;
          }
          continue;
        }
        key(k);
        if (k.mouse?.action !== "move") changed = true;
      }
      if (changed) redraw();
    } catch (e) {
      quit(e);
    }
  }
  const stream = hostInput((light) => {
    theme(light);
    redraw();
  });
  function data(bytes: Uint8Array) {
    clearTimeout(flush);
    const chunk = stream.read(decoder.decode(bytes, { stream: true }));
    if (chunk) dispatch(reader.read(chunk));
    const delay = stream.delay() || reader.flushDelay();
    if (delay > 0)
      flush = setTimeout(() => {
        const pending = stream.flush();
        if (pending) dispatch(reader.read(pending));
        dispatch(reader.flush());
      }, delay);
  }
  const auto = (process.env.CREW_THEME ?? "auto") === "auto";
  const wasRaw = !!input.isRaw;
  const enter =
    "\x1b[?1049h\x1b[?2004h\x1b[>1u\x1b[?1003h\x1b[?1006h\x1b[?1004h\x1b[H\x1b[2J" +
    (auto ? "\x1b[?2031h\x1b[?996n\x1b]11;?\x07" : "");
  const leave =
    "\x1b[?2026l\x1b[0m\x1b[?25h\x1b[<u\x1b[?1004l\x1b[?1006l\x1b[?1003l\x1b[?2004l" +
    (auto ? "\x1b[?2031l" : "") +
    "\x1b[?1049l\x1b[23;0t";
  function end() {
    quit();
  }
  function stop() {
    if (closed) return;
    closed = true;
    clearTimeout(flush);
    out.off("error", end);
    input.off("error", end);
    input.off("data", data);
    input.off("end", end);
    out.off("resize", redraw);
    out.off("drain", drain);
    process.off("exit", stop);
    try {
      input.setRawMode(wasRaw);
    } catch {}
    input.pause();
    try {
      writeSync(1, leave);
    } catch {}
  }
  process.once("exit", stop);
  input.setRawMode(true);
  out.write("\x1b[22;0t" + enter);
  out.on("error", end);
  input.on("error", end);
  input.on("data", data);
  input.once("end", end);
  input.resume();
  out.on("resize", redraw);
  draw();
  return { stop, redraw, frame: f };
}
