// Recognize the appearance replies and forwarded Mac shortcuts the SDK would
// otherwise drop. Only scan outside bracketed paste. Keep partial sequences
// until the next read or the SDK's Escape timeout.
export function hostInput(appearance: (light: boolean) => void) {
  const start = "\x1b[200~",
    end = "\x1b[201~";
  const controls = [
    start,
    "\x1b[107;9u",
    "\x1b[99;9u",
    "\x1b[?997;1n",
    "\x1b[?997;2n",
  ];
  let pasting = false,
    held = "";
  return {
    read(chunk: string) {
      const stream = held + chunk;
      held = "";
      let result = "",
        from = 0;
      for (
        let i = stream.indexOf("\x1b");
        i >= 0;
        i = stream.indexOf("\x1b", from)
      ) {
        result += stream.slice(from, i);
        const candidates = pasting ? [end] : controls;
        const seq = candidates.find((value) => stream.startsWith(value, i));
        if (!seq) {
          if (
            stream.length - i < 12 &&
            candidates.some((value) => value.startsWith(stream.slice(i)))
          ) {
            held = stream.slice(i);
            return result;
          }
          result += "\x1b";
          from = i + 1;
          continue;
        }
        if (seq === start || seq === end) {
          pasting = seq === start;
          result += seq;
        } else if (seq === "\x1b[107;9u") result += "\x0b";
        else if (seq === "\x1b[99;9u") result += "\x1b[99;6u";
        else appearance(seq.endsWith("1n"));
        from = i + seq.length;
      }
      return result + stream.slice(from);
    },
    delay() {
      return pasting || !held ? 0 : held === "\x1b" ? 25 : 250;
    },
    flush() {
      const value = held;
      held = "";
      return value;
    },
  };
}
