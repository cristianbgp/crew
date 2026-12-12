import { stripVTControlCharacters } from "node:util";
import { widthOf, truncate, type Key } from "tui";
import { paint, text, type Frame } from "./host";
import { Field, control, step } from "./fields";
import { LogIndex } from "./log-search";
import type { Hit, Palette } from "./chrome";

export const decode = (history: Uint8Array) =>
  stripVTControlCharacters(new TextDecoder().decode(history))
    .replace(/\r\n?/g, "\n")
    .replaceAll("\t", "    ")
    .split("\n")
    .slice(-5000);
const radii = [0, 1, 3, 5, 10];
export class Logs {
  input = new Field();
  paused = false;
  focus = "";
  notice = "";
  pan = 0;
  controls: string[] = [];
  query = "";
  context = 2;
  all = false;
  active = 0;
  scroll = 0;
  pending = false;
  lines: string[] = [];
  matches = new LogIndex();
  rows: number[] = [];

  update(lines: string[], query: string) {
    if (this.query !== query) {
      this.active = 0;
      this.scroll = 0;
    }
    this.query = query;
    if (this.lines !== lines) this.pending = false;
    this.lines = lines;
    this.matches = new LogIndex(lines, query);
    if (!query) this.all = false;
    this.active = Math.max(0, Math.min(this.active, this.matches.length - 1));
    this.rebuild();
  }
  rebuild() {
    this.rows = [];
    this.scroll = 0;
    if (!this.query || this.all) {
      this.rows = this.lines.map((_, i) => i);
      return;
    }
    this.rows = this.matches.rows(this.lines.length, radii[this.context]);
  }
  next(n: number) {
    const count = this.matches.length;
    if (count) this.active = (this.active + n + count) % count;
    this.scroll = 0;
  }
  cycle() {
    this.context = (this.context + 1) % radii.length;
    this.all = false;
    this.rebuild();
  }
  reveal() {
    this.all = !this.all;
    this.rebuild();
  }
  contextText() {
    const m = this.matches.at(this.active);
    if (!m) return "";
    const n = radii[this.context];
    return this.lines.slice(Math.max(0, m.line - n), m.line + n + 1).join("\n");
  }
  action(id: string, read: () => string[]) {
    this.focus = "";
    if (id === "next" || id === "prev") {
      this.next(id === "next" ? 1 : -1);
      this.pan = 0;
    }
    if (id === "context") this.cycle();
    if (id === "matches" && this.all) id = "view";
    if (id === "view" && this.query) {
      this.reveal();
      this.pan = 0;
      this.paused = true;
    }
    if (id === "refresh") this.update(read(), this.query);
    if (id === "pause") {
      this.paused = !this.paused;
      if (!this.paused) this.update(read(), this.query);
    }
    if (id === "latest") {
      this.paused = false;
      this.input.reset();
      this.pan = 0;
      this.update(read(), "");
    }
  }
  key(
    k: Key,
    page: number,
    perform: (id: string) => void,
    read: () => string[],
  ) {
    const ctrl = (s: string) => k.ctrl && k.base === s;
    this.notice = "";
    if (ctrl("o")) return perform("view");
    if (ctrl("p")) return perform("pause");
    if (ctrl("r")) return perform("refresh");
    if (ctrl("l")) return perform("context");
    if (ctrl("end")) return perform("latest");
    if (ctrl("f")) {
      this.focus = "";
      return;
    }
    if (ctrl("c") && k.shift) return perform("copy-match");
    if (k.name === "tab") {
      const choices = ["", ...this.controls];
      this.focus =
        choices[step(choices.indexOf(this.focus), choices.length, k)];
      return;
    }
    if (this.focus && (k.name === "enter" || k.text === " "))
      return perform(this.focus);
    if (k.alt && (k.name === "left" || k.name === "right")) {
      this.pan = Math.max(0, this.pan + (k.name === "left" ? -10 : 10));
      return;
    }
    if (k.name === "pageup" || k.name === "pagedown") {
      this.scroll += (k.name === "pageup" ? -1 : 1) * page;
      this.paused = true;
      return;
    }
    if (["enter", "newline", "up", "down"].includes(k.name)) {
      const forward = !(k.shift || k.name === "up");
      if (this.query) perform(forward ? "next" : "prev");
      else {
        this.scroll += forward ? 1 : -1;
        this.paused = true;
      }
      return;
    }
    if (!this.focus && this.input.key(k)) {
      const query = this.input.value;
      if (!query) return perform("latest");
      this.update(!this.paused ? read() : this.lines, query);
      this.pan = 0;
      this.paused = true;
    }
  }
  draw(f: Frame, p: Palette, id: string, hits: Hit[]) {
    const { columns: w, rows: h } = f.rect;
    const put = (
      x: number,
      y: number,
      s: string,
      fg = p.fg,
      bg = p.bg,
      bold = false,
    ) => text(f, x, y, s, { fg, bg, bold });
    const match = this.matches.at(this.active);
    const status = this.query
      ? match
        ? this.active + 1 + " of " + this.matches.length
        : "No matches"
      : this.paused
        ? "Paused"
        : "Live";
    put(
      2,
      0,
      truncate(
        id + " / Logs" + (this.pending ? " · new output" : ""),
        w - 6 - widthOf(status),
      ),
      p.fg,
      p.bg,
      true,
    );
    put(w - 2 - widthOf(status), 0, status, p.mint);
    const btn = (x: number, y: number, label: string, action: string) =>
      control(f, p, hits, x, y, label, action, this.focus === action);
    this.input.draw(
      f,
      p,
      2,
      1,
      w - (this.query ? 10 : 4),
      !this.focus,
      "Search output",
    );
    hits.push({ x: 2, y: 1, w: w - (this.query ? 10 : 4), action: "field" });
    if (this.query) btn(w - 7, 1, "Clear", "latest");
    if (this.query) {
      let pos = btn(
        2,
        2,
        this.all ? "All output" : "Matches",
        w < 55 ? "view" : this.all ? "all" : "matches",
      );
      pos = btn(pos, 2, "Context " + radii[this.context], "context");
      if (w >= 55) pos = btn(pos, 2, this.all ? "Matches" : "Reveal", "view");
      if (this.pending) btn(pos, 2, "Refresh", "refresh");
    } else {
      put(
        2,
        2,
        truncate("Retained output · " + this.lines.length + " lines", w - 13),
        p.faint,
      );
      if (this.pending) btn(w - 10, 2, "Refresh", "refresh");
    }
    if (w >= 75 && this.query)
      put(w - 8, 2, this.paused ? "Paused" : "Live", p.faint);
    const height = h - 5;
    const target = match ? this.rows.indexOf(match.line) : this.rows.length;
    const end = Math.max(0, this.rows.length - height);
    const center = Math.min(end, Math.max(0, target - Math.floor(height / 2)));
    const start = Math.max(0, Math.min(end, center + this.scroll));
    this.scroll = start - center;
    paint(f, { x: 0, y: 3, columns: w, rows: height }, { bg: p.panel });
    if (!this.query && !this.lines.some(Boolean))
      put(2, 4, "No output yet.", p.faint, p.panel);
    if (this.query && !match) {
      put(2, 4, "No results in this snapshot", p.faint, p.panel);
      put(2, 5, "Try fewer words or Clear.", p.faint, p.panel);
    }
    const col = String(this.lines.length).length + 4;
    for (let row = 0; row < height && start + row < this.rows.length; row++) {
      const i = this.rows[start + row],
        y = 3 + row;
      if (i < 0) {
        put(col, y, "… " + -i + " lines hidden …", p.faint, p.panel);
        continue;
      }
      const line = this.lines[i],
        selected = match?.line === i;
      const bg = selected ? p.selected : p.panel;
      if (selected) paint(f, { x: 0, y, columns: w, rows: 1 }, { bg });
      put(
        1,
        y,
        (selected ? "▎" : " ") + String(i + 1).padStart(col - 4),
        selected ? p.mint : p.faint,
        bg,
      );
      const starts = this.matches.byLine.get(i)?.starts ?? [];
      const focus = selected ? match?.start : starts[0];
      let offset = Math.min(this.pan, line.length);
      const room = w - col - 1;
      if (
        !offset &&
        focus !== undefined &&
        widthOf(line.slice(0, focus + this.query.length)) > room - 1
      ) {
        offset = Math.max(0, focus - 6);
      }
      if (/[\uDC00-\uDFFF]/.test(line[offset])) offset--;
      const prefix = offset ? "…" : "";
      const visible = truncate(
        prefix + line.slice(offset, offset + room * 8),
        room,
      );
      put(col, y, visible, p.fg, bg);
      for (const at of starts) {
        if (at < offset) continue;
        const x = col + widthOf(prefix + line.slice(offset, at));
        if (x >= w - 1) break;
        put(
          x,
          y,
          truncate(line.slice(at, at + this.query.length), w - x - 1),
          p.bg,
          selected && at === match?.start ? p.mint : p.gold,
          true,
        );
      }
    }
    put(
      2,
      h - 2,
      truncate(
        this.notice ||
          (w >= 75
            ? "↵ Next   Shift+↵ Previous   ^O Reveal   ^L Context   ^R Refresh"
            : "↵ Next   ^L Context   ^O View"),
        w - 3,
      ),
      p.faint,
    );
    let pos = 2;
    if (this.query) {
      pos = btn(pos, h - 1, w >= 60 ? "Previous" : "Prev", "prev");
      pos = btn(pos, h - 1, "Next", "next");
    }
    pos = btn(pos, h - 1, this.paused ? "Resume" : "Pause", "pause");
    pos = btn(pos, h - 1, "Latest", "latest");
    if (w >= 70 && match) pos = btn(pos, h - 1, "Copy context", "copy-match");
    btn(pos, h - 1, w >= 60 ? "Close · Esc" : "Esc", "close");
    this.controls = [
      ...new Set(hits.map((h) => h.action).filter((x) => x !== "field")),
    ];
  }
}
