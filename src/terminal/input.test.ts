import { test, expect } from "bun:test";
import { createKeyReader } from "tui";
import { hostInput } from "./input";
import { themeReply } from "../ui/host";

test("fragmented and batched host replies never leak into child input", () => {
  const modes: boolean[] = [];
  const input = hostInput((light) => modes.push(light));
  const value = "a\x1b[107;9ub\x1b[?997;1n\x1b[99;9u\x1b[?997;2n\x1b[B";
  for (let i = 0; i <= value.length; i++) {
    modes.length = 0;
    expect(input.read(value.slice(0, i)) + input.read(value.slice(i))).toBe(
      "a\x0bb\x1b[99;6u\x1b[B",
    );
    expect(modes).toEqual([true, false]);
  }
});
test("paste keeps embedded shortcuts and appearance codes byte-for-byte", () => {
  const modes: boolean[] = [];
  const input = hostInput((light) => modes.push(light));
  const content = "\x1b[107;9u\x1b[99;9u\x1b[?997;2nhello\n\x11";
  const reader = createKeyReader();
  const keys = Array.from("\x1b[200~" + content + "\x1b[201~").flatMap((c) =>
    reader.read(input.read(c)),
  );
  expect(keys).toHaveLength(1);
  expect(keys[0].name).toBe("paste");
  expect(keys[0].text).toBe(content);
  expect(modes).toBeEmpty();
  expect(input.read("\x1b")).toBe("");
  expect(input.flush()).toBe("\x1b");
});
test("appearance uses background replies, ignoring unrelated controls", () => {
  expect(themeReply("11;rgb:ffff/ffff/ffff")).toBe("light");
  expect(themeReply("11;#121212")).toBe("dark");
  expect(themeReply("10;#ffffff")).toBeUndefined();
});
