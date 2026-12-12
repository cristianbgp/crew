import {
  createCells,
  createStyles,
  createKeyReader,
  clear,
  createRenderer,
  rowText,
  type Key,
} from "tui";
import {
  createProcessManager,
  type ProcessManager,
} from "../src/process/manager";
import { runWorkspace } from "../src/ui/app";
import type { Frame, startHost } from "../src/ui/host";

// Exercise the same views, key decoder, cell diff and service PTYs without
// taking control of the test runner's stdin, OS clipboard or browser.
export async function renderWorkspace(path: string, width = 110, height = 24) {
  const frame: Frame = {
    rect: { x: 0, y: 0, columns: width, rows: height },
    cells: createCells(width, height),
    styles: createStyles(),
    cursor: null,
  };
  const keys = createKeyReader();
  const renderer = createRenderer(frame.styles, { colors: "truecolor" });
  renderer.resize(width);
  const urls: string[] = [],
    copies: string[] = [];
  let manager!: ProcessManager,
    dispatch!: (k: Key) => void,
    theme!: (light: boolean) => void;
  let render = () => {};
  let ready!: () => void;
  const mounted = new Promise<void>((r) => (ready = r));
  const mount: typeof startHost = (view, key, appearance, quit) => {
    let closed = false,
      queued = false;
    theme = appearance;
    dispatch = key;
    render = () => {
      queued = false;
      if (closed) return;
      try {
        clear(frame.cells);
        frame.cursor = null;
        view(frame);
        renderer.render(frame.cells, frame.cursor);
      } catch (e) {
        quit(e);
      }
    };
    render();
    ready();
    return {
      stop() {
        closed = true;
      },
      frame,
      redraw() {
        if (!closed && !queued) {
          queued = true;
          queueMicrotask(render);
        }
      },
    };
  };
  const done = runWorkspace(false, path, {
    startHost: mount,
    title: () => {},
    createProcessManager(defs) {
      manager = createProcessManager(defs, { stopTimeoutMs: 250 });
      return manager;
    },
    async openUrl(value) {
      urls.push(value);
    },
    async copy(value) {
      copies.push(value);
      return "Copied to clipboard";
    },
  });
  await Promise.race([
    mounted,
    done.then(() => {
      throw Error("UI ended before mount");
    }),
  ]);
  const send = (input: string) => {
    for (const k of [...keys.read(input), ...keys.flush()]) dispatch(k);
    render();
  };
  const lines = () =>
    Array.from({ length: frame.rect.rows }, (_, i) => rowText(frame.cells, i));
  const text = () => lines().join("\n");
  const click = (label: string) => {
    const rows = lines(),
      y = rows.findIndex((s) => s.includes(label));
    if (y < 0) throw Error(label + " missing\n" + text());
    const x = rows[y].indexOf(label) + 1;
    send(
      "\x1b[<0;" + x + ";" + (y + 1) + "M\x1b[<0;" + x + ";" + (y + 1) + "m",
    );
  };
  return {
    manager,
    send,
    click,
    urls,
    copies,
    frame,
    render,
    text,
    theme: (light: boolean) => {
      theme(light);
      render();
    },
    close: async () => {
      send("\x11");
      await done;
    },
  };
}
