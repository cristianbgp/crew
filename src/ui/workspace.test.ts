import { test, expect } from "bun:test";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createConfig } from "../config/store";
import { waitFor } from "../../tests/helpers";
import { renderWorkspace } from "../../tests/ui-helpers";
import { dark, light } from "./chrome";

const esc = "\x1b",
  help = esc + "OP",
  switcher = esc + "OQ",
  commands = "\x0b";
type UI = Awaited<ReturnType<typeof renderWorkspace>>;
async function exercise(
  command: string,
  run: (t: UI) => Promise<void>,
  width = 110,
  height = 24,
  auto = true,
) {
  const dir = await mkdtemp(join(tmpdir(), "crew-view-"));
  const state = process.env.XDG_STATE_HOME;
  const theme = process.env.CREW_THEME;
  process.env.XDG_STATE_HOME = dir;
  process.env.CREW_THEME = "auto";
  try {
    const { path } = await createConfig(join(dir, "crew.toml"), {
      name: "Project",
      services: [
        { repo: "app", id: "web", command, cwd: dir, autostart: auto },
        {
          repo: "tools",
          id: "api",
          command: "printf 'SECOND\\n'; read line",
          cwd: dir,
          autostart: false,
        },
      ],
    });
    const t = await renderWorkspace(path, width, height);
    try {
      await run(t);
    } finally {
      await t.close();
    }
  } finally {
    if (state === undefined) delete process.env.XDG_STATE_HOME;
    else process.env.XDG_STATE_HOME = state;
    if (theme === undefined) delete process.env.CREW_THEME;
    else process.env.CREW_THEME = theme;
    await rm(dir, { recursive: true, force: true });
  }
}
const interactive =
  "printf 'FIRST\\n'; while read -r line; do echo ACK:$line; done";
test("URLs appear only when complete, are copied or opened explicitly and keep typing focused", () =>
  exercise(
    "stty -echo; printf 'http://localhost:30'; read line; printf '00/\\n'; read line",
    async (t) => {
      await waitFor(() => t.text().includes("localhost:30"));
      expect(t.text()).not.toContain("Open ↗");
      t.send("\r");
      await waitFor(() => t.text().includes("Open ↗"));
      expect(t.urls).toBeEmpty();
      t.send(commands + "copy url\r");
      expect(t.copies).toEqual(["http://localhost:3000/"]);
      t.click("Open ↗");
      expect(t.urls).toEqual(["http://localhost:3000/"]);
    },
  ));
test("theme updates preserve explicit RGB, service input and selection", () =>
  exercise(
    "printf 'FIRST\\033[38;2;18;52;86mX\\033[0m\\n'; while read -r line; do echo ACK:$line; done",
    async (t) => {
      await waitFor(() => t.text().includes("FIRSTX"));
      const color = (x: number) =>
        t.frame.styles.foregrounds[t.frame.cells.styles[4 * 110 + x]] &
        0xffffff;
      expect(color(26)).toBe(0xdce2ed);
      expect(color(31)).toBe(0x123456);
      t.send("\x1b[<0;27;5M\x1b[<32;31;5M\x1b[<0;31;5m");
      t.theme(true);
      expect(color(26)).toBe(0x202833);
      expect(color(31)).toBe(0x123456);
      t.click("Copy");
      expect(t.copies).toEqual(["FIRST"]);
      t.send("after\r");
      await waitFor(() => t.text().includes("ACK:after"));
    },
  ));
test("stopped services explain how to start and retain output after stopping", () =>
  exercise(
    interactive,
    async (t) => {
      expect(t.text()).toContain("Start service");
      t.click("Start service");
      await waitFor(() => t.text().includes("FIRST"));
      t.click("Stop");
      await waitFor(() => t.text().includes("○ stopped"));
      expect(t.text()).toContain("FIRST");
      expect(t.text()).not.toContain("No output yet.");
    },
    40,
    12,
    false,
  ));
test("service actions offer details without activating removal by default", () =>
  exercise(
    interactive,
    async (t) => {
      await waitFor(() => t.text().includes("FIRST"));
      t.click("More");
      const text = t.text();
      expect(text.indexOf("Restart service")).toBeLessThan(
        text.indexOf("Command & directory"),
      );
      expect(text.indexOf("Edit service")).toBeLessThan(
        text.indexOf("Remove service"),
      );
      t.click("Command & directory");
      expect(t.text()).toContain("while read");
      t.send(esc);
      t.click("More");
      t.click("Remove service");
      t.send("\r");
      t.send("ok\r");
      await waitFor(() => t.text().includes("ACK:ok"));
    },
    40,
    12,
  ));
test("Ctrl+K export shows the path and compact diagnostics can export by keyboard", () =>
  exercise(
    interactive,
    async (t) => {
      await waitFor(() => t.text().includes("FIRST"));
      t.send(commands + "export\r");
      await waitFor(() => t.text().includes("Saved "));
      expect(t.text()).toContain("Diagnostics");
      t.send(esc);
      t.send(commands + "diagnostics\r");
      t.send("\t\r");
      await waitFor(() => t.text().includes("Saved "));
    },
    40,
    12,
  ));
test("form validation, tab sequence, Help and paste keep unsaved edits out of the service", () =>
  exercise(
    interactive,
    async (t) => {
      await waitFor(() => t.text().includes("FIRST"));
      t.send(commands + "edit\r");
      t.send("\t\t\x15\x1b[13;5u");
      await waitFor(() => t.text().includes("Enter a command"));
      expect(t.text()).not.toContain("Reload file");
      t.send("\x1b[200~unsaved\x1b[201~\t ");
      expect(t.text()).toContain("[ ] Start automatically");
      t.send(help + "forms");
      expect(t.text()).toContain("Save service");
      t.send(esc);
      expect(t.text()).toContain("unsaved");
      t.send(esc);
      t.send("ok\r");
      await waitFor(() => t.text().includes("ACK:ok"));
      expect(t.text()).not.toContain("unsaved");
    },
    40,
    12,
  ));
test("searchable shortcuts opened by command restore the terminal, filtering stays isolated", () =>
  exercise(interactive, async (t) => {
    await waitFor(() => t.text().includes("FIRST"));
    t.send(commands + "shortcuts\r");
    expect(t.text()).toContain("Keyboard shortcuts");
    t.send("restart");
    expect(t.text()).toContain("Restart service");
    t.send("\t\r");
    t.send("ok\r");
    await waitFor(() => t.text().includes("ACK:ok"));
    expect(t.text()).not.toContain("restart");
  }));
test("switcher ranks exact names, clears filters and matches unordered command and group terms", () =>
  exercise(
    "echo api",
    async (t) => {
      t.send(switcher + "api");
      expect(t.text()).toContain("▎ api");
      expect(t.text()).toContain("2 of 2");
      t.send(" missing");
      expect(t.text()).toContain("0 of 2");
      t.click("Clear");
      expect(t.text()).toContain("2 services");
      t.send("second tools");
      expect(t.text()).toContain("1 of 2");
      t.send("\r");
      expect(t.text()).toContain("tools / api");
    },
    80,
    16,
    false,
  ));
test("selected service is visible after a switch, F6 navigation and group collapse", () =>
  exercise(interactive, async (t) => {
    await waitFor(() => t.text().includes("FIRST"));
    t.send(switcher + "tools api\r");
    expect(t.text()).toContain("tools / api");
    t.click("▾ tools");
    expect(t.text()).toContain("▸ tools");
    expect(t.text()).toContain("○ api");
    t.send("\x1b[17~\t");
    expect(t.text()).toContain("▎  ○ api");
    t.send(esc);
    t.click("web");
    expect(t.text()).toContain("FIRST");
  }));
test("light and dark palettes keep readable contrast for text and status colors", () => {
  const luminance = (hex: string) => {
    const channels = hex
      .slice(1)
      .match(/../g)!
      .map((s) => parseInt(s, 16) / 255)
      .map((v) => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4));
    return channels[0] * 0.2126 + channels[1] * 0.7152 + channels[2] * 0.0722;
  };
  for (const p of [light, dark])
    for (const fg of [p.fg, p.faint, p.mint, p.red, p.gold])
      for (const bg of [p.bg, p.side, p.panel]) {
        const a = luminance(String(fg)),
          b = luminance(String(bg));
        expect(
          (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05),
        ).toBeGreaterThanOrEqual(4.5);
      }
});
