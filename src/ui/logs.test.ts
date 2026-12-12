import { createCells, createStyles, rowText, createKeyReader } from "tui";
import { LogIndex } from "./log-search";
import { WorkspaceSearch } from "./workspace-search";
import { dark } from "./chrome";
import type { Frame } from "./host";

import { test, expect } from "bun:test";
import { strict as assert } from "node:assert";
import { Logs, decode } from "./logs";
test("literal log search wraps, reveals, merges context and decodes bounded history", async () => {
  const logs = new Logs();
  const lines = Array.from({ length: 80 }, (_, i) =>
    [4, 6, 61].includes(i) ? "Timeout [x] timeout" : "line " + i,
  );
  logs.update(lines, "timeout");
  assert.equal(logs.matches.length, 6);
  assert.deepEqual(
    logs.rows,
    [1, 2, 3, 4, 5, 6, 7, 8, 9, -48, 58, 59, 60, 61, 62, 63, 64],
  );
  logs.next(-1);
  assert.equal(logs.active, 5);
  logs.reveal();
  assert.equal(logs.rows.length, 80);
  assert.equal(logs.active, 5);
  logs.reveal();
  for (let i = 0; i < 3; i++) logs.cycle();
  assert.deepEqual(logs.rows, [4, -1, 6, -54, 61]);
  logs.update(lines, "[x]");
  assert.equal(logs.matches.length, 3);
  logs.update(lines, "missing");
  assert.equal(logs.matches.length, 0);
  assert.equal(logs.rows.length, 0);
  assert.equal(decode(Buffer.from("line\r\n".repeat(6000))).length, 5000);
  assert.deepEqual(decode(Buffer.from("\x1b[31mError\x1b[0m\r\nOK")), [
    "Error",
    "OK",
  ]);
}, 20000);

function render(logs: Logs, w = 40, h = 12) {
  const f: Frame = {
    rect: { x: 0, y: 0, columns: w, rows: h },
    cursor: null,
    styles: createStyles(),
    cells: createCells(w, h),
  };
  logs.draw(f, dark, "api", []);
  return Array.from({ length: h }, (_, i) => rowText(f.cells, i)).join("\n");
}
test("literal occurrences retain offsets and source lines for Unicode, punctuation and mixed case", () => {
  const lines = ["Alpha alpha", "none", "a.b axb A.B", "界 ALPHA"];
  const index = new LogIndex(lines, "alpha");
  expect([index.at(0), index.at(1), index.at(2)]).toEqual([
    { line: 0, start: 0, end: 5 },
    { line: 0, start: 6, end: 11 },
    { line: 3, start: 2, end: 7 },
  ]);
  expect(new LogIndex(lines, "a.b").length).toBe(2);
  expect(new LogIndex(lines, "").length).toBe(0);
  expect(new LogIndex(lines, ".*").length).toBe(0);
});
test("one million dense hits remain addressable and only visible rows are painted", () => {
  const logs = new Logs();
  logs.update(
    Array.from({ length: 1000 }, () => "a".repeat(1000)),
    "a",
  );
  expect(logs.matches.length).toBe(1000000);
  logs.next(-1);
  expect(logs.matches.at(logs.active)).toEqual({
    line: 999,
    start: 999,
    end: 1000,
  });
  expect(render(logs)).toContain("1000  …");
});
test("source numbers, wide snippets and two results on a long line survive reveal", () => {
  const logs = new Logs();
  logs.update(["start TOKEN", "界".repeat(50) + " token target end"], "token");
  logs.next(1);
  expect(render(logs)).toContain("token target end");
  expect(render(logs)).toContain("2  …");
  logs.reveal();
  expect(render(logs)).toContain("token target end");
  logs.next(1);
  expect(render(logs)).toContain("start TOKEN");
});
test("context radius merges nearby lines and never copies neighbors outside the active window", () => {
  const logs = new Logs();
  logs.update(
    ["noise", "before", "first ERROR", "after", "second ERROR", "end"],
    "error",
  );
  logs.context = 1;
  logs.rebuild();
  expect(logs.rows).toEqual([1, 2, 3, 4, 5]);
  expect(logs.contextText()).toBe("before\nfirst ERROR\nafter");
  logs.next(1);
  logs.context = 0;
  logs.rebuild();
  expect(logs.contextText()).toBe("second ERROR");
  expect(logs.rows).toEqual([2, -1, 4]);
});
test("refresh clamps a disappearing selected hit and navigation wraps from the visible result", () => {
  const logs = new Logs();
  logs.update(["hit", "hit", "hit"], "hit");
  logs.next(2);
  logs.action("refresh", () => ["hit", "hit"]);
  expect(logs.active).toBe(1);
  logs.next(1);
  expect(logs.active).toBe(0);
  logs.action("refresh", () => ["finished"]);
  expect(render(logs)).toContain("No results");
  logs.action("latest", () => ["recovered"]);
  expect(render(logs)).toContain("recovered");
  expect(logs.paused).toBeFalse();
});
test("the search snapshot stays frozen until refresh, resuming keeps the query and Latest clears it", () => {
  const logs = new Logs();
  let lines = ["hit"];
  const read = () => lines;
  const perform = (id: string) => logs.action(id, read);
  const send = (s: string) =>
    createKeyReader()
      .read(s)
      .forEach((k) => logs.key(k, 6, perform, read));
  send("hit");
  expect(logs.paused).toBeTrue();
  lines = ["hit", "next hit"];
  logs.pending = true;
  expect(render(logs)).toContain("Refresh");
  expect(logs.matches.length).toBe(1);
  send("\x10");
  expect(logs.query).toBe("hit");
  expect(logs.matches.length).toBe(2);
  send("\x0f");
  expect(logs.all).toBeTrue();
  expect(logs.paused).toBeTrue();
  send("\x0c");
  expect(logs.context).toBe(3);
  send("\x15");
  expect(logs.query).toBe("");
  expect(logs.paused).toBeFalse();
});
test("revealing a distant match centers the active row with its leading context", () => {
  const logs = new Logs();
  const lines = Array.from({ length: 4500 }, (_, i) =>
    i === 3200 ? "error" : "row " + i,
  );
  logs.update(lines, "error");
  logs.reveal();
  expect(render(logs)).toContain("row 3199");
  expect(render(logs)).toContain("3201  error");
});
test("cross-service snapshots handle literal matches and stay isolated through refresh", () => {
  let data = new Map([
    ["a", ["[x] [X]"]],
    ["b", ["other"]],
  ]);
  const search = new WorkspaceSearch(() => data);
  search.input.reset("[x]");
  expect(search.filtered().map((r) => r.label)).toEqual(["a"]);
  const inspector = search.inspect("a");
  data = new Map([["b", ["[x]"]]]);
  search.refresh();
  expect(search.filtered().map((r) => r.label)).toEqual(["b"]);
  expect(inspector.matches.length).toBe(2);
  expect(inspector.paused).toBeTrue();
});
