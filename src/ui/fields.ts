import { createTextEditing, truncate, widthOf, type Key } from "tui";
import { paint, text, type Frame } from "./host";
import type { Palette, Hit } from "./chrome";
const editor = createTextEditing();
export class Field {
  cursor: number;
  selected = false;
  constructor(public value = "") {
    this.cursor = value.length;
  }
  reset(value = "") {
    this.value = value;
    this.cursor = value.length;
    this.selected = false;
  }
  key(k: Key) {
    if (k.ctrl && k.base === "a") {
      this.selected = true;
      this.cursor = this.value.length;
      return false;
    }
    if (k.ctrl && k.base === "u") {
      this.reset();
      return true;
    }
    const previous = this.value;
    if (this.selected) {
      this.selected = false;
      if (["backspace", "delete"].includes(k.name)) {
        this.reset();
        return true;
      }
      if (k.name === "paste" || (k.name === "char" && !k.ctrl && !k.alt))
        this.reset();
      else if (k.name === "left") {
        this.cursor = 0;
        return false;
      }
    }
    const change = editor.edit(this, k);
    if (change) {
      this.value = change.value;
      this.cursor = change.cursor;
    }
    return this.value !== previous;
  }
  draw(
    f: Frame,
    p: Palette,
    x: number,
    y: number,
    w: number,
    focus: boolean,
    placeholder = "",
  ) {
    const bg = focus ? (this.selected ? p.mint : p.line) : p.panel;
    paint(f, { x, y, columns: w, rows: 1 }, { bg });
    // oxlint-disable-next-line no-control-regex -- terminal control bytes
    const safe = (v: string) => v.replace(/[\x00-\x1f\x7f]/g, " ");
    const cursor = focus ? this.cursor : 0;
    const prefix = Array.from(safe(this.value.slice(0, cursor))).slice(-w);
    let width = widthOf(prefix.join("")),
      offset = 0;
    while (width >= w && offset < prefix.length)
      width -= widthOf(prefix[offset++]);
    text(
      f,
      x,
      y,
      truncate(
        this.value
          ? prefix.slice(offset).join("") + safe(this.value.slice(cursor))
          : placeholder,
        w,
      ),
      { fg: focus && this.selected ? p.bg : this.value ? p.fg : p.faint, bg },
    );
    if (focus) f.cursor = { x: x + Math.max(0, width), y };
  }
}
export function control(
  f: Frame,
  p: Palette,
  hits: Hit[],
  x: number,
  y: number,
  label: string,
  action: string,
  active = false,
  danger = false,
) {
  const value = truncate(label, Math.max(0, f.rect.columns - x - 1));
  text(f, x, y, value, {
    fg: active ? p.bg : danger ? p.red : p.fg,
    bg: active ? (danger ? p.red : p.mint) : p.line,
    bold: active,
  });
  hits.push({ x, y, w: widthOf(value), action });
  return x + widthOf(value) + 1;
}
export function step(index: number, n: number, k: Key, page = 1) {
  if (!n) return 0;
  if (k.name === "home") return 0;
  if (k.name === "end") return n - 1;
  if (k.name === "pageup") return Math.max(0, index - page);
  if (k.name === "pagedown") return Math.min(n - 1, index + page);
  return (
    (index + n + (k.shift || k.name === "up" || k.name === "left" ? -1 : 1)) % n
  );
}
