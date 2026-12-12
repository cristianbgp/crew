import { truncate, widthOf, wrap, type Key } from "tui";
import { paint, text, type Frame } from "./host";
import { Field, step, control } from "./fields";
import type { Palette, Hit } from "./chrome";

export type Choice = {
  label: string;
  action: string;
  detail?: string;
  search?: string;
  preview?: { before: string; hit: string; after: string };
};
export class Menu {
  input = new Field();
  index = 0;
  page = 5;
  footer = 0;
  hint = "↑ ↓ Move   Enter Select";
  clear() {
    this.input.reset();
    this.index = 0;
    this.footer = 0;
  }
  constructor(
    public title: string,
    public placeholder: string,
    public choices: Choice[],
    readonly kind:
      | "actions"
      | "help"
      | "drawer"
      | "switch"
      | "commands"
      | "search" = "actions",
  ) {}
  get help() {
    return this.kind === "help";
  }
  get drawer() {
    return this.kind === "drawer";
  }
  filtered() {
    const value = this.input.value.trim().toLowerCase();
    if (!value) return this.choices;
    const terms = value.split(/\s+/);
    const score = (s: string) =>
      s.toLowerCase() === value ? 2 : s.toLowerCase().startsWith(value) ? 1 : 0;
    return this.choices
      .filter((row) => {
        const content = [row.label, row.detail, row.search]
          .join(" ")
          .toLowerCase();
        return terms.every((t) => content.includes(t));
      })
      .sort((a, b) => score(b.label) - score(a.label));
  }
  key(k: Key, act: (id: string) => void) {
    if (this.help && k.name === "tab") {
      this.footer = (this.footer + (k.shift ? 2 : 1)) % 3;
      return;
    }
    if (this.help && this.footer && (k.name === "enter" || k.text === " "))
      return act(this.footer === 1 ? "close" : "quit");
    if (this.footer) this.footer = 0;
    if (k.name === "enter") {
      const item = this.filtered()[this.index];
      if (item?.action) act(item.action);
    } else if (
      ["up", "down", "tab", "pageup", "pagedown"].includes(k.name) ||
      ((this.help || k.ctrl) && ["home", "end"].includes(k.name))
    )
      this.index = step(this.index, this.filtered().length, k, this.page);
    else if (this.placeholder && this.input.key(k)) this.index = 0;
  }
  scroll(n: number) {
    this.index = Math.max(
      0,
      Math.min(this.filtered().length - 1, this.index + n),
    );
  }
  draw(f: Frame, p: Palette, hits: Hit[]) {
    const w = f.rect.columns,
      h = f.rect.rows,
      x = Math.max(2, Math.floor((w - 80) / 2)),
      room = w - x * 2;
    const put = (y: number, v: string, fg = p.fg, bg = p.bg, bold = false) =>
      text(f, x, y, truncate(v, room), { fg, bg, bold });
    const list = this.filtered();
    this.page = h - (this.placeholder ? 4 : 3);
    this.scroll(0);
    const count =
      this.kind === "search"
        ? list.length + (list.length === 1 ? " service" : " services")
        : this.input.value
          ? list.length + " of " + this.choices.length
          : list.length + (this.kind === "switch" ? " services" : "");
    put(
      0,
      truncate(this.title, this.placeholder ? room - widthOf(count) - 2 : room),
      p.mint,
      p.bg,
      true,
    );
    if (this.placeholder) {
      text(f, x + room - widthOf(count), 0, count, { fg: p.faint, bg: p.bg });
      this.input.draw(
        f,
        p,
        x,
        1,
        room - (this.input.value ? 7 : 0),
        !this.footer,
        this.placeholder,
      );
      if (this.input.value)
        control(f, p, hits, x + room - 5, 1, "Clear", "clear-query");
    }
    const offset = Math.max(0, this.index - this.page + 1);
    list.slice(offset, offset + this.page).forEach((row, j) => {
      const y = j + (this.placeholder ? 3 : 2),
        selected = this.index === offset + j,
        bg = selected ? p.selected : p.panel;
      paint(f, { x: x - 1, y, columns: room + 2, rows: 1 }, { bg });
      const label = (selected ? "▎ " : "  ") + row.label;
      put(y, label, selected ? p.mint : p.fg, bg, selected);
      const col = Math.max(
        widthOf(label) + 2,
        Math.floor(room * (this.kind === "search" ? 0.28 : 0.46)),
      );
      if (row.detail && room - col >= 4)
        text(f, x + col, y, truncate(row.detail, room - col), {
          fg: p.faint,
          bg,
        });
      if (row.preview && row.detail) {
        const { before, hit, after } = row.preview;
        let left = x + col + widthOf(row.detail) + 2;
        const available = x + room - left;
        if (available > 3) {
          const lead = widthOf(before + hit) <= available ? before : "…";
          left = text(f, left, y, lead, { fg: p.fg, bg });
          left = text(f, left, y, truncate(hit, x + room - left), {
            fg: p.bg,
            bg: selected ? p.mint : p.gold,
            bold: true,
          });
          if (left < x + room)
            text(f, left, y, truncate(after, x + room - left), {
              fg: p.fg,
              bg,
            });
        }
      }
      if (row.action)
        hits.push({ x: x - 1, y, w: room + 2, action: row.action });
    });
    if (!list.length)
      put(
        3,
        this.help
          ? "No shortcuts found"
          : this.kind === "switch"
            ? "No matching services"
            : "No results",
        p.faint,
      );
    const close = this.drawer ? "Close services" : "Esc Close";
    control(f, p, hits, x, h - 1, close, "close", this.footer === 1);
    if (this.help)
      control(
        f,
        p,
        hits,
        x + room - 11,
        h - 1,
        "Ctrl+Q Quit",
        "quit",
        this.footer === 2,
      );
    if (room >= (this.help ? 55 : 40))
      text(f, x + widthOf(close) + 3, h - 1, this.hint, {
        fg: p.faint,
        bg: p.bg,
      });
  }
}
export class Details {
  offset = 0;
  notice = "";
  focus = 0;
  constructor(
    readonly title: string,
    readonly lines: string[],
    readonly canExport = false,
  ) {}
  key(k: Key, h: number, act: (s: string) => void) {
    if (k.name === "tab" && this.canExport) this.focus = 1 - this.focus;
    if (k.name === "enter" || k.text === " ")
      act(this.focus ? "export" : "close");
    if (["up", "down", "pageup", "pagedown"].includes(k.name))
      this.offset +=
        (k.name === "up" || k.name === "pageup" ? -1 : 1) *
        (k.name.startsWith("page") ? Math.max(1, h - 6) : 1);
    if (k.name === "home") this.offset = 0;
    if (k.name === "end") this.offset = Infinity;
  }
  draw(f: Frame, p: Palette, hits: Hit[]) {
    const w = f.rect.columns,
      h = f.rect.rows,
      x = Math.max(2, Math.floor((w - 90) / 2)),
      room = w - x * 2;
    text(f, x, 0, truncate(this.title, room), {
      fg: p.mint,
      bg: p.bg,
      bold: true,
    });
    const lines = this.lines.flatMap((l) => (l ? wrap(l, room) : [""]));
    const space = h - 5;
    this.offset = Math.max(0, Math.min(this.offset, lines.length - space));
    lines.slice(this.offset, this.offset + space).forEach((s, i) =>
      text(f, x, i + 2, s, {
        fg: s.startsWith("Failure") ? p.red : p.fg,
        bg: p.bg,
      }),
    );
    text(f, x, h - 2, truncate(this.notice || "↑ ↓ Scroll   PgUp PgDn", room), {
      fg: p.faint,
      bg: p.bg,
    });
    const pos = control(
      f,
      p,
      hits,
      x,
      h - 1,
      "Close · Esc",
      "close",
      !this.focus,
    );
    if (this.canExport)
      control(f, p, hits, pos, h - 1, "Export logs", "export", !!this.focus);
  }
}
const sections = [
  [
    "Daily essentials",
    [
      ["Ctrl+K", "Search commands & services", "Workspace"],
      ["Ctrl+Shift+P", "Open command palette", "Workspace"],
      ["F2", "Switch service", "Workspace"],
      ["F7", "Toggle fullscreen terminal", "Workspace"],
      ["F8", "Search all service logs", "Workspace"],
      ["Ctrl+← / →", "Resize sidebar", "Sidebar"],
      ["Ctrl+F / F4", "Search logs", "Workspace"],
      ["F6 / Shift+F6", "Next / previous focus area", "Workspace"],
      ["Ctrl+Shift+C", "Copy selection or screen", "Terminal"],
      ["F1", "Show / hide shortcuts", "Everywhere"],
      ["Ctrl+Q", "Quit crew & stop services", "Everywhere"],
    ],
  ],
  [
    "Commands · type action, then Enter",
    [
      ["Ctrl+K → restart", "Restart service", "Workspace"],
      ["Ctrl+K → start service", "Start service", "Workspace"],
      ["Ctrl+K → stop service", "Stop service", "Workspace"],
      ["Ctrl+K → add service", "Add service", "Workspace"],
      ["Ctrl+K → edit", "Edit service", "Workspace"],
      ["Ctrl+K → diagnostics", "Inspect service diagnostics", "Workspace"],
      ["Ctrl+K → export", "Export logs", "Workspace"],
    ],
  ],
  [
    "Navigation",
    [
      ["Tab / Shift+Tab", "Next / previous control", "crew controls"],
      ["↑ / ↓", "Choose an item", "Menus"],
      ["Enter", "Activate selected item", "Menus"],
      ["Escape", "Close the current panel", "Panels"],
      ["PgUp / PgDn", "Page through results", "Commands & services"],
      ["Ctrl+Home / Ctrl+End", "First / last result", "Commands & services"],
      ["Ctrl+U", "Clear service or command search", "Commands & services"],
      ["↑↓ / PgUp / PgDn", "Scroll shortcuts", "This guide"],
      ["Home / End", "First / last shortcut", "This guide"],
    ],
  ],
  [
    "Service terminal",
    [
      ["Type / paste", "Send input to service", "Terminal"],
      ["Ctrl+C", "Copy selection or interrupt", "Terminal"],
      ["Scroll", "Browse terminal history", "Terminal"],
      ["Drag", "Select text to copy", "Terminal"],
    ],
  ],
  [
    "Output inspector",
    [
      ["Enter / Shift+Enter", "Next / previous match", "Logs search"],
      ["Ctrl+F", "Focus log search", "Logs only"],
      ["Ctrl+O", "Reveal match in full output", "Logs search"],
      ["Ctrl+L", "Cycle surrounding lines", "Logs"],
      ["Ctrl+Shift+C", "Copy match with context", "Logs"],
      ["Ctrl+R", "Refresh snapshot", "Logs"],
      ["Alt+← / →", "Pan long lines", "Logs"],
      ["Ctrl+P", "Pause / resume output view", "Logs only"],
      ["Ctrl+End", "Follow latest output", "Logs only"],
      ["↑↓", "Previous / next match", "Logs search"],
      ["PgUp / PgDn", "Browse captured output", "Logs only"],
      ["Esc / F4", "Close output inspector", "Logs only"],
    ],
  ],
  [
    "Terminal & Mac notes",
    [
      ["Cmd+K", "Commands, if forwarded", "Host dependent"],
      ["Cmd+C", "Copy, if forwarded", "Host dependent"],
      ["Shift+drag", "Use Warp selection, then Cmd+C", "Warp"],
      ["Fn + F-key", "May be needed on Mac", "Keyboard"],
    ],
  ],
  [
    "Service forms",
    [
      ["Tab / Shift+Tab", "Next / previous field", "Forms"],
      ["Enter", "Next field", "Forms"],
      ["Ctrl+Enter", "Save service", "Forms"],
      ["Ctrl+A", "Select field text", "Forms"],
      ["Escape", "Cancel form", "Forms"],
    ],
  ],
] as const;

export function guide() {
  const entries: Choice[] = [];
  for (const [scope, keys] of sections)
    for (const [combo, name, where] of keys)
      entries.push({
        label: combo + "  " + name,
        detail: where,
        search: scope + " " + where,
        action: "",
      });
  return new Menu("Keyboard shortcuts", "Search shortcuts", entries, "help");
}
