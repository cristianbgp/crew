import { test } from "bun:test";
import { workspace } from "./terminal";
import { strict as assert } from "node:assert";
import {
  realpath,
  mkdtemp,
  writeFile,
  readFile,
  appendFile,
  readdir,
  rm,
  stat,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { loadConfig } from "../src/config/store";
import { loadWorkspaceState } from "../src/state/workspace";
import { ServiceLinks } from "../src/ui/bridge";

test("service workflows preserve input, files, group state, diagnostics and clipboard selection", async () => {
  const dir = await mkdtemp(join(tmpdir(), "crew-parity-"));
  const file = join(dir, "crew.toml");
  const command =
    "printf 'selectable text\\nbefore\\nERROR timeout\\nafter\\n'; while read -r line; do echo ACK:$line; done";
  const config =
    '# keep this comment\nname = "Bridge"\n[services.web]\nrepo="app"\ncwd="."\ncommand=' +
    JSON.stringify(command) +
    '\nready = {log="selectable"}\nextra=23\n[services.api]\nrepo="app"\ncwd="."\ncommand="echo API_READY; read line"\nautostart=false\ndepends_on=["web"]\n';
  await writeFile(file, config);
  await writeFile(
    join(dir, "package.json"),
    JSON.stringify({ scripts: { "dev:api": "echo hi" } }),
  );
  let app = workspace(dir);
  try {
    const { go, click, wait, copied, cmd, frame } = app;
    await wait("selectable text");
    await wait("● ready");
    await go("\x1b[<0;27;5M\x1b[<32;36;5M\x1b[<0;36;5m\x03", "Copy requested");
    await copied("selectable");
    await go("\x1b[200~hello world\x1b[201~\r", "ACK:hello world");

    await go("\x06", "Search output");
    await go("timeout", "1 of 1");
    await click("Copy context");
    await copied(
      "selectable text\nbefore\nERROR timeout\nafter\nhello world\nACK:hello world",
    );
    await go("\x0c", "Context 5");
    await go("\x0f", "All output");
    await go("\x0f", "Matches");
    await go("\x10", "Pause");
    await click("Latest");
    await wait("Live");
    await go("\x1b", "app / web");

    await cmd("diagnostics", "Service: web");
    await click("Export logs");
    await wait("Saved ");
    const folder = join(dir, "crew/logs"),
      logs = await readdir(folder);
    assert.equal(logs.length, 1);
    const path = join(folder, logs[0]);
    assert.equal((await stat(path)).mode & 0o777, 0o600);
    assert((await readFile(path, "utf8")).includes("ERROR timeout"));
    await go("\x1b", "app / web");

    await cmd("edit", "Edit service");
    await go("\x01localdraft", "localdraft");
    await go("\x1bOP", "Keyboard shortcuts");
    await go("save", "Save service");
    await go("\x1b", "localdraft");
    await appendFile(file, "# external edit\n");
    await go("\x1b[13;5u", "Reload file");
    await click("Reload file");
    await wait("Keep editing");
    await go("\r", "localdraft");
    await click("Reload file");
    await click("Discard & reload");
    await wait("Configuration reloaded");
    assert(!(await readFile(file, "utf8")).includes("localdraft"));
    await go("alive\r", "ACK:alive");

    await cmd("edit service", "Edit service");
    await go("\t\t\x01echo NEW_COMMAND; read line", "NEW_COMMAND");
    await go("\x1b[13;5u", "Saved service");
    await go("unchanged\r", "ACK:unchanged");
    const saved = await readFile(file, "utf8");
    assert(
      saved.includes("extra=23") &&
        saved.includes("# keep this comment") &&
        saved.includes("# external edit"),
    );
    assert.deepEqual((await loadConfig(file))!.config.services[0].ready, {
      log: "selectable",
      timeoutMs: 30000,
    });
    await cmd("edit service", "Edit service");
    await go("\t\t\x01" + command, "selectable text");
    await go("\x1b[13;5u", "Saved service");

    await cmd("start group", "2/2 running");
    await wait("2/2 succeeded");
    await go("\x1bOQ", "Search name");
    await go("api\r", "API_READY");
    await cmd("stop group", "0/2 running");
    await wait("2/2 succeeded");
    await cmd("restart group", "2/2 running");
    await wait("2/2 succeeded");
    await click("▾ app");
    await wait("▸ app");
    assert(!frame().some((s) => s.includes("● web")));
    await go("\x1bOQ", "Search name");
    await go("web\r", "▾ app");

    await cmd("add service", "Add service");
    await click("Save service");
    await wait("Enter a service name");
    await click("Find scripts");
    await wait("dev:api");
    await click("dev:api");
    await wait("bun run 'dev:api'");
    await click("Start automatically");
    await click("Save service");
    await wait("Service added");
    assert.equal((await loadConfig(file))!.config.services[2].autostart, false);
    await click("More");
    await click("Remove service");
    await wait("Remove dev:api?");
    await go("\r", "Start service");
    assert.equal((await loadConfig(file))!.config.services.length, 3);
    await click("More");
    await click("Remove service");
    await wait("Remove dev:api?");
    await click("Remove service");
    await wait("Removed dev:api");
    assert.equal((await loadConfig(file))!.config.services.length, 2);

    await go("\x1bOQ", "Search name");
    await go("api\r", "API_READY");
    await click("▾ app");
    await wait("▸ app");
    await app.close();
    const state = await loadWorkspaceState(
      await realpath(file),
      join(dir, "crew"),
    );
    assert.deepEqual(state, { selected: "api", collapsed: ["app"] });
    app = workspace(dir);
    await app.wait("app / api");
    await app.wait("▸ app");

    await app.close();
  } finally {
    if (app.child.exitCode === null) await app.close();
    await rm(dir, { recursive: true, force: true });
  }
}, 20000);
test("only complete credential-free URLs from the latest generation are offered", () => {
  const links = new ServiceLinks();
  links.feed(1, Buffer.from("Local http://127.0.0.1:30"));
  assert.equal(links.primary(), undefined);
  links.feed(1, Buffer.from("00/\nhttp://user:password@example.com\n"));
  assert.deepEqual(links.urls, ["http://127.0.0.1:3000/"]);
  links.feed(2, Buffer.from("hello"));
  assert.deepEqual(links.urls, []);
});
