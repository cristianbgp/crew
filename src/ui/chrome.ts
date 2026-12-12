import { truncate, widthOf, type Color } from "tui";
import { paint, text, type Frame } from "./host";
import { control } from "./fields";

export type Palette = {
  bg: Color;
  side: Color;
  panel: Color;
  line: Color;
  fg: Color;
  faint: Color;
  mint: Color;
  selected: Color;
  red: Color;
  gold: Color;
};
export const dark: Palette = {
  bg: "#111318",
  side: "#191c23",
  panel: "#14171e",
  line: "#303744",
  fg: "#dce2ed",
  faint: "#949fb2",
  mint: "#a9c7b4",
  selected: "#2c3a34",
  red: "#ef9296",
  gold: "#e8c78d",
};
export const light: Palette = {
  bg: "#f5f6f8",
  side: "#e9edf1",
  panel: "#ffffff",
  line: "#cbd3dd",
  fg: "#202833",
  faint: "#526071",
  mint: "#246548",
  selected: "#cbe2d3",
  red: "#a12632",
  gold: "#765111",
};
export type Item = {
  id: string;
  repo: string;
  mark: string;
  status: string;
  running: boolean;
};
export type Hit = { x: number; y: number; w: number; action: string };
export function layout(w: number, h: number, nav?: Navigation) {
  if (nav?.fullscreen) return { x: 0, y: 0, columns: w, rows: h, side: 0 };
  const side =
    w >= 80 && h >= 16 ? Math.min(w - 48, nav?.sidebarWidth ?? 24) : 0;
  const pad = side ? 2 : 1;
  const top = side && h >= 22 ? 4 : 2;
  return {
    x: side + pad,
    y: top,
    columns: Math.max(1, w - side - 2 * pad),
    rows: Math.max(1, h - top - 1),
    side,
  };
}

export class Navigation {
  fullscreen = false;
  sidebarWidth = 24;
  resizing = false;
  resizeSidebar(columns: number) {
    this.sidebarWidth = Math.max(22, Math.min(48, this.width - 48, columns));
  }
  collapsed = new Set<string>();
  focus = "";
  offset = -1;
  rows = 0;
  height = 0;
  width = 0;
  reveal() {
    this.offset = -1;
    this.focus = "";
  }
  wheel(n: number, h: number) {
    this.offset = Math.max(
      0,
      Math.min(this.offset + n, this.rows - Math.max(1, h - 8)),
    );
  }
  move(hits: Hit[], side: number, delta: number, region: boolean) {
    const footer = Math.max(...hits.map((hit) => hit.y));
    const groups = [
      hits.filter((hit) => hit.x < side && hit.y >= 4 && hit.y < footer),
      hits.filter((hit) => hit.x >= side && hit.y < 4),
    ].filter((a) => a.length);
    const i = groups.findIndex((g) => g.some((h) => h.action === this.focus));
    if (region) {
      const next = (i + 1 + delta + groups.length + 1) % (groups.length + 1);
      this.focus = next ? groups[next - 1][0].action : "";
    } else if (i >= 0) {
      const group = groups[i],
        j = group.findIndex((h) => h.action === this.focus);
      this.focus = group[(j + delta + group.length) % group.length].action;
    }
  }
}
export function chrome(
  f: Frame,
  p: Palette,
  name: string,
  items: Item[],
  active: number,
  hits: Hit[],
  nav: Navigation,
  feedback: string,
  hasUrl: boolean,
  pending: boolean,
  op?: string,
) {
  const w = f.rect.columns,
    h = f.rect.rows;
  const box = layout(w, h, nav),
    s = box.side,
    x = box.x;
  const a = items[active];
  const tone = (mark: string) =>
    mark === "!"
      ? p.red
      : mark === "●"
        ? p.mint
        : mark === "◌"
          ? p.gold
          : p.faint;
  const put = (
    x: number,
    y: number,
    value: string,
    fg: Color,
    bg: Color,
    bold = false,
  ) => text(f, x, y, value, { fg, bg, bold });
  const link = (
    x: number,
    y: number,
    label: string,
    action: string,
    fg = p.faint,
    bg = p.bg,
  ) => {
    put(
      x,
      y,
      label,
      nav.focus === action ? p.bg : fg,
      nav.focus === action ? p.mint : bg,
    );
    hits.push({ x, y, w: widthOf(label), action });
  };
  const button = (x: number, y: number, label: string, action: string) =>
    control(f, p, hits, x, y, label, action, nav.focus === action);
  if (s) {
    paint(f, { x: 0, y: 0, columns: s, rows: h - 1 }, { bg: p.side });
    put(s - 1, Math.floor(h / 2), "┊", nav.resizing ? p.mint : p.faint, p.side);
    put(2, 1, "crew", p.fg, p.side, true);
    const running = items.filter((i) => i.running).length,
      issues = items.filter((i) => i.mark === "!").length;
    put(
      8,
      1,
      truncate(
        running + "/" + items.length + (issues ? " · !" + issues : " running"),
        s - 9,
      ),
      issues ? p.red : p.mint,
      p.side,
    );
    put(2, 2, truncate(name, s - 4), p.faint, p.side);
    link(2, 4, "⌕ Commands   Ctrl+K", "commands", p.fg, p.side);
    const rows: ({ id: number } | { repo: string; count: string } | null)[] =
      [];
    let focus = 0;
    for (const repo of new Set(items.map((i) => i.repo))) {
      const members = items.filter((i) => i.repo === repo),
        n = members.filter((i) => i.mark === "!").length;
      rows.push({
        repo,
        count:
          members.filter((i) => i.running).length +
          "/" +
          members.length +
          (n ? " !" + n : ""),
      });
      items.forEach((item, i) => {
        if (item.repo !== repo || (nav.collapsed.has(repo) && i !== active))
          return;
        if (i === active) focus = rows.length;
        rows.push({ id: i });
      });
      rows.push(null);
    }
    const capacity = h - 8;
    nav.rows = rows.length;
    nav.offset = Math.max(
      0,
      Math.min(
        rows.length - capacity,
        nav.offset < 0 ? focus - Math.floor(capacity / 2) : nav.offset,
      ),
    );
    rows.slice(nav.offset, nav.offset + capacity).forEach((entry, i) => {
      const y = i + 6;
      if (!entry) return;
      if ("repo" in entry) {
        const { repo, count } = entry;
        const label =
          (nav.collapsed.has(repo) ? "▸ " : "▾ ") +
          truncate(repo, s - 10 - count.length);
        link(
          2,
          y,
          label +
            " ".repeat(Math.max(1, s - 7 - widthOf(label) - count.length)) +
            count,
          "collapse:" + repo,
          count.includes("!") ? p.red : p.faint,
          p.side,
        );
        link(s - 4, y, "···", "group:" + repo, p.faint, p.side);
        return;
      }
      const id = entry.id,
        item = items[id],
        action = "select:" + item.id,
        selected = id === active,
        focus = nav.focus === action;
      const bg = focus ? p.line : selected ? p.selected : p.side;
      paint(f, { x: 1, y, columns: s - 2, rows: 1 }, { bg });
      if (selected || focus) put(1, y, focus ? "›" : "▎", p.mint, bg, true);
      put(4, y, item.mark, tone(item.mark), bg);
      put(
        6,
        y,
        truncate(item.id, s - 8),
        selected ? p.mint : p.fg,
        bg,
        selected,
      );
      hits.push({ x: 1, y, w: s - 2, action });
    });
    link(2, h - 2, "+ Add service", "add", p.mint, p.side);
  }
  const y = box.y === 4 ? 1 : 0;
  if (a) {
    if (!s) link(x, y, "Services", "drawer", p.mint);
    const start = x + (s ? 0 : 10),
      status = a.mark + " " + a.status;
    const right = x + box.columns - widthOf(status);
    const showOpen = hasUrl && right - start > 16;
    const label = (s ? a.repo + " / " : "") + a.id;
    put(
      start,
      y,
      truncate(
        label,
        Math.max(1, right - start - 1 - (showOpen ? 9 : 0) - (pending ? 2 : 0)),
      ),
      p.fg,
      p.bg,
      true,
    );
    if (pending) put(right - (showOpen ? 11 : 2), y, "*", p.gold, p.bg);
    if (showOpen) button(right - 9, y, " Open ↗ ", "open");
    put(right, y, status, tone(a.mark), p.bg);
    const waiting =
      op === "restart" || op === "start" || a.status === "waiting";
    const toggle =
      op === "stop" || a.status === "stopping"
        ? "Stopping…"
        : waiting
          ? box.columns > 52
            ? op === "restart"
              ? "Cancel restart"
              : "Cancel start"
            : "Cancel"
          : a.running
            ? "Stop"
            : "Start";
    let pos = button(x, y + 1, " " + toggle + " ", "toggle");
    if (box.columns > 48 && !waiting)
      pos = button(pos, y + 1, " Restart ", "restart");
    if (x + box.columns - pos >= 24) pos = button(pos, y + 1, " Copy ", "copy");
    pos = button(pos, y + 1, " Logs F4 ", "logs");
    button(pos, y + 1, " More ", "more");
    paint(f, box, { bg: p.panel });
  } else {
    put(x, y, "Welcome to crew", p.mint, p.bg, true);
    button(x, y + 1, " Add service ", "add");
  }
  link(2, h - 1, "F1 Help", "help");
  if (feedback) link(11, h - 1, truncate(feedback, w - 25), "feedback", p.gold);
  else {
    if (w >= 40) link(12, h - 1, "F2 Switch", "switch");
    if (w >= 82) link(27, h - 1, "Ctrl+K Commands", "commands");
    if (a && w >= 94) link(48, h - 1, "F7 Fullscreen", "fullscreen");
    if (a && w >= 100) link(66, h - 1, "F8 All logs", "all-logs");
  }
  link(w - 13, h - 1, "Ctrl+Q Quit", "quit");
}
