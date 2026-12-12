import { Terminal } from "@xterm/headless";
import { type Color, type Key, type Rect } from "tui";
import { text, type Frame } from "./host";
import { ServiceLinks, terminalBridge } from "./bridge";
import type { Palette } from "./chrome";
import type { ProcessManager } from "../process/manager";

const hex = (n: number): Color =>
  ("#" + n.toString(16).padStart(6, "0")) as Color;
export function pane(id: string, manager: ProcessManager, redraw: () => void) {
  const t = new Terminal({
    allowProposedApi: true,
    scrollback: 10000,
    cols: 80,
    rows: 24,
    logLevel: "off",
  });
  let disposed = false;
  const write = (s: string) => {
    if (!disposed) manager.write(id, Buffer.from(s));
  };
  const links = new ServiceLinks();
  // Mouse reports and xterm's onBinary carry one byte per code unit.
  // UTF-8 encoding would split coordinates above column 95 into two bytes.
  const bridge = terminalBridge(t, (bytes) => {
    if (!disposed) manager.write(id, Buffer.from(bytes, "latin1"));
  });
  t.onData(write);
  const disposeOutput = manager.onOutput((e) => {
    if (e.id === id) {
      links.feed(e.generation, e.bytes);
      t.write(e.bytes, () => {
        if (!disposed) redraw();
      });
    }
  });
  function resize(b: Rect) {
    if (t.cols === b.columns && t.rows === b.rows) return;
    bridge.clear();
    t.resize(b.columns, b.rows);
    manager.resize(id, b.columns, b.rows);
  }
  function key(k: Key) {
    if (k.name === "focus" || k.name === "blur") {
      if (t.modes.sendFocusMode)
        write(k.name === "focus" ? "\x1b[I" : "\x1b[O");
      return;
    }
    const esc = "\x1b";
    const seq: Record<string, string> = {
      up: "A",
      down: "B",
      left: "D",
      right: "C",
      home: "H",
      end: "F",
    };
    const codes: Record<string, string> = {
      tab: k.shift ? esc + "[Z" : "\t",
      backspace: "\x7f",
      enter: "\r",
      newline: "\n",
      escape: esc,
      delete: esc + "[3~",
      insert: esc + "[2~",
      pageup: esc + "[5~",
      pagedown: esc + "[6~",
      f3: esc + "OR",
      f5: esc + "[15~",
      f6: esc + "[17~",
      f7: esc + "[18~",
      f8: esc + "[19~",
      f9: esc + "[20~",
      f10: esc + "[21~",
      f11: esc + "[23~",
      f12: esc + "[24~",
    };
    if (k.shift && (k.name === "pageup" || k.name === "pagedown")) {
      t.scrollPages(k.name === "pageup" ? -1 : 1);
      return;
    }
    let data = codes[k.name] ?? "";
    if (k.name === "paste")
      data = t.modes.bracketedPasteMode
        ? esc + "[200~" + k.text + esc + "[201~"
        : k.text.replace(/\r?\n/g, "\r");
    if (k.name === "char")
      data =
        (k.alt ? esc : "") +
        (k.ctrl
          ? String.fromCharCode(k.text.toUpperCase().charCodeAt(0) & 31)
          : k.text);
    if (seq[k.name]) {
      const mods = 1 + Number(k.shift) + Number(k.alt) * 2 + Number(k.ctrl) * 4;
      data =
        esc +
        (mods > 1
          ? "[1;" + mods
          : t.modes.applicationCursorKeysMode
            ? "O"
            : "[") +
        seq[k.name];
    }
    if (data) {
      bridge.clear();
      t.scrollToBottom();
      write(data);
    }
  }
  function draw(f: Frame, b: Rect, p: Palette, focused: boolean) {
    const buf = t.buffer.active,
      cell = buf.getNullCell();
    for (let y = 0; y < b.rows; y++) {
      const line = buf.getLine(buf.viewportY + y);
      if (!line) continue;
      let run = "",
        at = 0,
        style = -1;
      const flush = () => {
        if (run) text(f, b.x + at, b.y + y, run, style, b);
        run = "";
      };
      for (let x = 0; x < b.columns; x++) {
        if (!line.getCell(x, cell) || !cell.getWidth()) continue;
        const selected = bridge.range((buf.viewportY + y) * b.columns + x);
        if (
          !selected &&
          !cell.getChars() &&
          cell.isBgDefault() &&
          !cell.isInverse() &&
          !cell.isUnderline()
        ) {
          flush();
          continue;
        }
        const next = f.styles.style({
          fg: cell.isFgDefault()
            ? p.fg
            : cell.isFgRGB()
              ? hex(cell.getFgColor())
              : cell.getFgColor(),
          bg: selected
            ? p.line
            : cell.isBgDefault()
              ? p.panel
              : cell.isBgRGB()
                ? hex(cell.getBgColor())
                : cell.getBgColor(),
          bold: !!cell.isBold(),
          underline: !!cell.isUnderline(),
          dim: !!cell.isDim(),
          inverse: !!cell.isInverse(),
          italic: !!cell.isItalic(),
          strikethrough: !!cell.isStrikethrough(),
        });
        if (style !== next) flush();
        if (!run) at = x;
        style = next;
        run += cell.isInvisible()
          ? " ".repeat(cell.getWidth())
          : cell.getChars() || " ";
      }
      flush();
    }
    if (focused && !bridge.hidden && buf.viewportY === buf.baseY)
      f.cursor = {
        x: b.x + Math.min(b.columns - 1, buf.cursorX),
        y: b.y + buf.cursorY,
      };
  }
  return {
    t,
    links,
    bridge,
    draw,
    key,
    resize,
    dispose() {
      disposed = true;
      disposeOutput();
      t.dispose();
    },
  };
}
