import { test, expect } from "bun:test";
import { mkdtemp, writeFile, mkdir, rm, readFile } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { workspace } from "./terminal";
import { loadConfig } from "../src/config/store";

const serviceText = (name: string, msg: string) => {
  const command =
    "printf '%s\\n' " +
    JSON.stringify(msg) +
    "; while read -r line; do echo " +
    name +
    "-ACK:$line; done";
  return (
    "[services." +
    name +
    ']\nrepo="stack"\ncwd="."\ncommand=' +
    JSON.stringify(command) +
    "\n"
  );
};
const config =
  serviceText("web", "client request failed") +
  serviceText("api", "error request timeout TIMEOUT");
const f7 = "\x1b[18~",
  f8 = "\x1b[19~",
  f6 = "\x1b[17~",
  esc = "\x1b";
async function fixture(
  text: string | null,
  run: (ui: ReturnType<typeof workspace>, dir: string) => Promise<void>,
  cols = 110,
  rows = 24,
) {
  const root = await mkdtemp(join(tmpdir(), "crew-nav-"));
  const dir = join(root, "workspace");
  await mkdir(dir);
  try {
    if (text) await writeFile(join(dir, "crew.toml"), text);
    const app = workspace(dir, cols, rows);
    try {
      await run(app, dir);
    } finally {
      if (app.child.exitCode === null) await app.close();
    }
  } finally {
    await rm(root, { recursive: true, force: true });
  }
}
test(
  "search across services drills into the chosen snapshot and returns to results",
  () =>
    fixture(config, async ({ go, wait, send, frame, cmd }) => {
      await wait("client request failed");
      await go("\x1bOQapi\r", "error request");
      await go("\x1bOQweb\r", "client request");
      await go(f8, "All service logs");
      await go("request", "1 hit");
      expect(frame().join("\n")).toContain("2 services");
      await go("\x01timeout", "2 hits");
      await go("\r", "api / Logs");
      await go("\r", "2 of 2");
      await go(esc, "All service logs");
      expect(frame().join("\n")).toContain("timeout");
      await go(esc, "stack / api");
      await go("hello\r", "api-ACK:hello");
      await cmd("diagnostics", "Service: api");
      await go(esc, "stack / api");
      await go("\x0b", "Recent");
      expect(frame().findIndex((l) => l.includes("Stop service"))).toBeLessThan(
        frame().findIndex((l) => l.includes("Recent")),
      );
      send(esc);
    }),
  15000,
);

test(
  "fullscreen is reversible, preserves the child and returns terminal shortcuts",
  () =>
    fixture(config, async ({ wait, go, send, frame, resize }) => {
      await wait("client request");
      send(f7);
      await wait("fullscreen", () => frame()[0].startsWith("client request"));
      expect(frame().join("\n")).not.toContain("Ctrl+Q");
      await go("focus\r", "web-ACK:focus");
      resize(40, 12);
      await go(f7, "Services");
      await go("restored\r", "web-ACK:restored");
      await go("\x1bOQ", "Switch service");
      await go("api\r", "error request");
      await go("active\r", "api-ACK:active");
    }),
  15000,
);

test(
  "sidebar resizes with keys and drag, survives relaunch and yields to compact layouts",
  () =>
    fixture(config, async (app, dir) => {
      const titleX = () =>
        app
          .frame()
          .find((l) => l.includes("stack / web"))
          ?.indexOf("stack / web");
      await app.wait("client request");
      expect(titleX()).toBe(26);
      app.send(f6 + "\x1b[1;5C");
      await app.wait("wider sidebar", () => titleX() === 28);
      app.send("\x1b[<0;26;10M\x1b[<32;34;10M\x1b[<0;34;10m");
      await app.wait("drag", () => titleX() === 36);
      app.resize(40, 12);
      await app.wait("Services");
      app.resize(110, 24);
      await app.wait("stack / web");
      expect(titleX()).toBe(36);
      await app.close();
      const second = workspace(dir);
      try {
        await second.wait("client request");
        expect(second.frame()[1].indexOf("stack / web")).toBe(36);
      } finally {
        await second.close();
      }
    }),
  15000,
);

test(
  "setup handles relative paths, preserves draft under Help and starts the service",
  () =>
    fixture(null, async ({ go, wait, click }, dir) => {
      await mkdir(join(dir, "../other repo"));
      await wait("Create your workspace");
      await click("+ Add service");
      await wait("Service name");
      await go(
        "worker\t\x01other\t\x01../other repo\tprintf READY; read line",
        "printf READY",
      );
      await go("\x1bOP", "Keyboard shortcuts");
      await go("save", "Save service");
      await go(esc, "printf READY");
      await click("Save service");
      await wait("Save & start");
      await click("Save & start");
      await wait("READY");
      const doc = await loadConfig(join(dir, "crew.toml"));
      expect(doc?.config.services[0].cwd).toEndWith("/other repo");
    }),
  15000,
);

test(
  "compact setup validates, discovers scripts without running them, and cancels unchanged",
  () =>
    fixture(
      null,
      async ({ go, wait, click, send, child }, dir) => {
        await writeFile(
          join(dir, "package.json"),
          JSON.stringify({ scripts: { dev: "touch should-not-run" } }),
        );
        await wait("Create workspace");
        send("\x15");
        await click("Create workspace");
        await wait("workspace name");
        await go("sample\r\r", "Service name");
        await click("Find scripts");
        await wait("dev");
        await click("dev");
        await wait("bun run 'dev'");
        await go(esc, "Create workspace");
        send(esc);
        expect(await child.exited).toBe(0);
        child.terminal?.close();
        expect(await loadConfig(join(dir, "crew.toml"))).toBeNull();
        expect(
          await Bun.file(join(dir, "should-not-run")).exists(),
        ).toBeFalse();
      },
      40,
      12,
    ),
  15000,
);

test(
  "external edits block removal before shutdown and failed reload keeps the draft",
  () =>
    fixture(config, async ({ click, wait, go, cmd }, dir) => {
      const file = join(dir, "crew.toml");
      await wait("client request");
      await click("More");
      await click("Remove service");
      await wait("Remove web?");
      await writeFile(file, "malformed = [");
      await click("Remove service");
      await wait("Reload file");
      await click("Reload file");
      await click("Discard & reload");
      await wait("TOML");
      await go(esc, "Remove web?");
      await go(esc, "stack / web");
      await go("still-alive\r", "web-ACK:still-alive");
      expect(await readFile(file, "utf8")).toBe("malformed = [");
      await cmd("edit", "Edit service");
      await go("\x01draft\x1b[13;5u", "Reload file");
      await click("Reload file");
      await go("\r", "draft");
    }),
  15000,
);
