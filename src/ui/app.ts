import { resolve } from "node:path";
import { truncate, type Key } from "tui";
import { createProcessManager } from "../process/manager";
import { loadConfig, type ConfigDocument } from "../config/store";
import { createDemoWorkspace } from "../demo/workspace";
import { loadWorkspaceState, saveWorkspaceState } from "../state/workspace";
import {
  describeServiceSections,
  exportLogs,
  openUrl,
} from "../process/diagnostics";
import { serviceStatus } from "./service-status";
import { chrome, layout, dark, light, Navigation, type Hit } from "./chrome";
import { startHost, paint, text, title, type Frame } from "./host";
import { WorkspaceSearch } from "./workspace-search";
import { pane } from "./pane";
import { control } from "./fields";
import { copy } from "./bridge";
import { Logs, decode } from "./logs";
import { Forms } from "./forms";
import { Menu, Details, guide, type Choice } from "./panels";

type ServiceAction = "start" | "stop" | "restart";
type Panel = Menu | Details | Forms | Logs;
const describe = (e: unknown) => (e instanceof Error ? e.message : String(e));

export async function runWorkspace(
  isDemo: boolean,
  file: string,
  runtime = { startHost, createProcessManager, title, copy, openUrl },
) {
  let demo: Awaited<ReturnType<typeof createDemoWorkspace>> | undefined;
  let closing = false,
    error: unknown;
  let host: ReturnType<typeof startHost> | undefined;
  let resolveQuit!: () => void;
  const done = new Promise<void>((res) => (resolveQuit = res));
  function quit(failure?: unknown) {
    if (failure) error = failure;
    if (closing) return;
    closing = true;
    host?.redraw();
    resolveQuit();
  }
  const signal = () => quit();
  const signals = ["SIGINT", "SIGTERM", "SIGHUP", "SIGQUIT"] as const;
  for (const sig of signals) process.on(sig, signal);
  try {
    if (isDemo) demo = await createDemoWorkspace();
    const path = demo?.path ?? resolve(file);
    if (closing) return;
    let doc = await loadConfig(path);
    const preferences = await loadWorkspaceState(path);
    if (closing) return;
    let services = doc?.config.services ?? [];
    const manager = runtime.createProcessManager(services);
    const nav = new Navigation();
    nav.collapsed = new Set(preferences.collapsed);
    nav.sidebarWidth = preferences.sidebarWidth ?? 24;
    let search: WorkspaceSearch | undefined;
    const recent: string[] = [];
    let selected =
      services.find((s) => s.id === preferences.selected)?.id ??
      services[0]?.id ??
      null;
    let panel: Panel | undefined, help: Menu | undefined;
    let p = process.env.CREW_THEME === "light" ? light : dark;
    const auto = (process.env.CREW_THEME ?? "auto") === "auto";
    const panes = new Map<string, ReturnType<typeof pane>>();
    const current = () => services.find((s) => s.id === selected);
    const terminal = () => (selected ? panes.get(selected) : undefined);
    const snapshot = () => manager.getSnapshot().find((s) => s.id === selected);
    const read = () => (selected ? decode(manager.history(selected)) : []);
    let hits: Hit[] = [],
      message = "",
      interactiveUntil = 0,
      groupProgress = "",
      groupBusy = false;
    let timer: ReturnType<typeof setTimeout> | undefined,
      noticeTimer: ReturnType<typeof setTimeout> | undefined,
      saveTimer: ReturnType<typeof setTimeout> | undefined;
    let writes = Promise.resolve();
    function persist() {
      if (!doc || isDemo) return;
      const state = {
        selected,
        collapsed: [...nav.collapsed],
        ...(nav.sidebarWidth === 24 ? {} : { sidebarWidth: nav.sidebarWidth }),
      };
      writes = writes
        .then(async () => {
          await saveWorkspaceState(path, state);
        })
        .catch(() => {
          notify("Could not save workspace preferences");
        });
    }
    function remember() {
      clearTimeout(saveTimer);
      saveTimer = setTimeout(persist, 250);
    }
    function redraw() {
      host?.redraw();
    }
    function schedule(ms = 16) {
      if (!timer)
        timer = setTimeout(() => {
          timer = undefined;
          redraw();
        }, ms);
    }
    function notify(value: string) {
      if (closing) return;
      message = value;
      redraw();
      clearTimeout(noticeTimer);
      noticeTimer = setTimeout(() => {
        message = "";
        redraw();
      }, 4000);
    }
    function reconcile() {
      const ids = new Set(services.map((s) => s.id));
      for (const [id, item] of panes)
        if (!ids.has(id)) {
          item.dispose();
          panes.delete(id);
        }
      nav.collapsed = new Set(
        [...nav.collapsed].filter((repo) =>
          services.some((s) => s.repo === repo),
        ),
      );
      for (const { id } of services) {
        if (panes.has(id)) continue;
        panes.set(
          id,
          pane(id, manager, () => {
            if (id !== selected || closing) return;
            if (panel instanceof Logs) {
              if (!panel.pending) {
                panel.pending = true;
                schedule(panel.paused ? 16 : 150);
              }
            } else if (!panel && !help) {
              if (performance.now() < interactiveUntil) {
                clearTimeout(timer);
                timer = undefined;
                redraw();
              } else schedule();
            }
          }),
        );
      }
      if (!selected || !ids.has(selected)) selected = services[0]?.id ?? null;
      if (!selected) nav.fullscreen = false;
      nav.reveal();
    }
    function select(id: string) {
      const service = services.find((s) => s.id === id);
      if (!service) return;
      terminal()?.bridge.clear();
      selected = id;
      nav.collapsed.delete(service.repo);
      nav.reveal();
      panel = undefined;
      message = "";
      remember();
    }
    function finished(next: ConfigDocument | null, msg?: string, id?: string) {
      if (!next) {
        quit();
        return;
      }
      panel = undefined;
      if (doc !== next) {
        doc = next;
        services = doc.config.services;
        reconcile();
        runtime.title(doc.config.name);
        if (id) select(id);
        remember();
      }
      if (msg) notify(msg);
      redraw();
    }
    const forms = () => new Forms(path, doc, manager, finished, redraw);
    const repoList = () => [...new Set(services.map((s) => s.repo))];
    const operations = new Map<string, ServiceAction>();
    async function operate(id: string, kind: ServiceAction) {
      if (
        groupBusy ||
        (operations.has(id) &&
          !(kind === "stop" && operations.get(id) !== "stop"))
      )
        return;
      operations.set(id, kind);
      try {
        await manager[kind](id);
      } finally {
        if (operations.get(id) === kind) operations.delete(id);
        redraw();
      }
    }
    async function group(repo: string, kind: ServiceAction) {
      if (groupBusy || operations.size)
        return notify("Wait for current service actions");
      groupBusy = true;
      try {
        const results = await manager.group(kind, repo, (i, n) => {
          groupProgress = repo + " · " + kind + " " + i + "/" + n;
          redraw();
        });
        const failures = results.filter((r) => r.error);
        const summary =
          repo +
          " · " +
          (results.length - failures.length) +
          "/" +
          results.length +
          " succeeded";
        if (failures.length && !panel)
          panel = new Details(
            summary,
            results.map((r) => r.id + " · " + (r.error ?? "OK")),
          );
        notify(summary);
      } finally {
        groupBusy = false;
        groupProgress = "";
        redraw();
      }
    }
    function serviceChoices(commands = false): Choice[] {
      const states = new Map(
        manager.getSnapshot().map((state) => [state.id, state]),
      );
      return services.map((s) => {
        const status = serviceStatus(states.get(s.id));
        return {
          label: commands ? "Switch to " + s.id : s.id,
          action: "select:" + s.id,
          detail:
            (s.id === selected ? "Current · " : "") +
            s.repo +
            " · " +
            status.mark +
            " " +
            status.label,
          search: s.command,
        };
      });
    }
    const groupChoices = (repo: string) =>
      ["Start", "Stop", "Restart"].map((label) => ({
        label: label + " group",
        detail: repo,
        action: label.toLowerCase() + "-group:" + repo,
      }));
    function commands() {
      const list: Choice[] = [];
      const s = current();
      if (s) {
        const running =
          ["running", "starting"].includes(snapshot()?.state ?? "") ||
          snapshot()?.waitingFor;
        for (const [label, action] of [
          [
            running ? "Stop service" : "Start service",
            running ? "stop" : "start",
          ],
          ["Restart service", "restart"],
          ["Search logs", "logs"],
          ["Search all service logs · F8", "all-logs"],
          [
            nav.fullscreen
              ? "Exit fullscreen · F7"
              : "Fullscreen terminal · F7",
            "fullscreen",
          ],
          ["Diagnostics", "diagnostics"],
          ["Export logs", "export"],
          ["Edit service", "edit"],
          ["Copy output", "copy"],
          ["Service actions", "more"],
        ]) {
          list.push({ label, action, detail: s.repo + " · " + s.id });
        }
        for (const url of terminal()?.links.urls ?? []) {
          list.push(
            { label: "Open URL", detail: url, action: "open:" + url },
            { label: "Copy URL", detail: url, action: "url:" + url },
          );
        }
      }
      list.push(
        { label: "Switch service", action: "switch" },
        { label: "Keyboard shortcuts", action: "help" },
        { label: "Add service", action: "add" },
        ...serviceChoices(true),
        ...repoList().flatMap(groupChoices),
        { label: "Quit crew", action: "quit" },
      );
      // Keep the primary service action stable. Move recent navigation
      // actions just below it, without duplicating rows or retaining queries.
      const pinned = recent.flatMap((id) =>
        list.filter((row) => row.action === id),
      );
      for (const item of pinned) list.splice(list.indexOf(item), 1);
      list.splice(
        s ? 1 : 0,
        0,
        ...pinned.map((item) => ({
          ...item,
          detail: "Recent · " + (item.detail ?? ""),
        })),
      );
      return new Menu(
        "Commands · " + (selected ?? "crew"),
        "Search services or actions…",
        list,
        "commands",
      );
    }
    function feedback() {
      const state = snapshot(),
        s = current();
      if (message || groupProgress || state?.error)
        return state?.error || groupProgress || message || "";
      if (
        s &&
        state?.state === "running" &&
        (s.command !== state.runningCommand ||
          s.cwd !== state.runningCwd ||
          JSON.stringify(s.ready) !== JSON.stringify(state.runningReady) ||
          JSON.stringify(s.dependsOn ?? []) !==
            JSON.stringify(state.runningDependsOn ?? []))
      )
        return "Changes saved · restart to apply";
      if (state?.waitingFor) return "Waiting for " + state.waitingFor;
      return "";
    }
    const report = (e: unknown) => notify(describe(e));
    function action(id: string) {
      if (closing) return;
      if (id === "quit") return quit();
      if (id === "clear-query") {
        const activeMenu = help ?? panel;
        if (activeMenu instanceof Menu) activeMenu.clear();
        return;
      }
      if (help) {
        if (id === "close" || id === "help") help = undefined;
        return;
      }
      if (
        panel instanceof Menu &&
        panel.kind === "commands" &&
        ([
          "logs",
          "all-logs",
          "diagnostics",
          "switch",
          "fullscreen",
          "more",
          "help",
        ].includes(id) ||
          id.startsWith("select:"))
      ) {
        const prev = recent.indexOf(id);
        if (prev >= 0) recent.splice(prev, 1);
        recent.unshift(id);
        recent.length = Math.min(4, recent.length);
      }
      if (id === "help") {
        if (panel instanceof Menu && panel.kind === "commands")
          panel = undefined;
        help = guide();
        return;
      }
      if (panel instanceof Forms) {
        panel.activate(id);
        return;
      }
      if (id === "close") {
        panel = panel instanceof Logs ? search : undefined;
        search = undefined;
        nav.focus = "";
        return;
      }
      if (
        panel instanceof Logs &&
        [
          "field",
          "matches",
          "all",
          "view",
          "latest",
          "context",
          "next",
          "prev",
          "pause",
          "refresh",
          "copy-match",
        ].includes(id)
      ) {
        const log = panel;
        if (id === "copy-match")
          void runtime.copy(log.contextText()).then((v) => {
            log.notice = v;
            redraw();
          }, report);
        else log.action(id, read);
        return;
      }
      if (panel instanceof WorkspaceSearch && id.startsWith("inspect:")) {
        const target = id.slice(8);
        search = panel;
        select(target);
        panel = search.inspect(target);
        return;
      }
      search = undefined;
      const service = current(),
        activePane = terminal(),
        state = snapshot();
      if (id === "export" && service) {
        if (!(panel instanceof Details)) action("diagnostics");
        const details = panel instanceof Details ? panel : undefined;
        void exportLogs(service, state, manager.history(service.id)).then(
          (file) => {
            if (details) {
              details.notice = "Saved " + file;
              details.lines.push("", "Saved " + file);
              details.offset = Infinity;
              redraw();
            } else notify("Saved " + file);
          },
          (e) => {
            if (details) {
              details.notice = describe(e);
              redraw();
            } else report(e);
          },
        );
        return;
      }
      if (id === "copy" && activePane) {
        const value =
          activePane.bridge.selection() || activePane.bridge.visible();
        panel = undefined;
        nav.focus = "";
        activePane.bridge.clear();
        void runtime.copy(value).then(notify, report);
        return;
      }
      panel = undefined;
      nav.focus = "";
      if (id.startsWith("select:")) return select(id.slice(7));
      if (id.startsWith("collapse:")) {
        const repo = id.slice(9);
        if (nav.collapsed.has(repo)) nav.collapsed.delete(repo);
        else nav.collapsed.add(repo);
        nav.reveal();
        remember();
        return;
      }
      if (id.startsWith("group:")) {
        panel = new Menu(
          "Group · " + id.slice(6),
          "",
          groupChoices(id.slice(6)),
        );
        return;
      }
      const g = /^(start|stop|restart)-group:(.*)$/.exec(id);
      if (g) {
        void group(g[2], g[1] as ServiceAction).catch(report);
        return;
      }
      if (id === "drawer" || id === "switch") {
        const drawer = id === "drawer";
        const choices = serviceChoices();
        if (drawer)
          choices.push(
            { label: "+ Add service", action: "add" },
            { label: "Commands", action: "commands" },
          );
        const menu = new Menu(
          drawer ? "Services" : "Switch service",
          "Search name, group or command…",
          choices,
          drawer ? "drawer" : "switch",
        );
        menu.index = Math.max(
          0,
          services.findIndex((s) => s.id === selected),
        );
        panel = menu;
        return;
      }
      if (id === "commands") {
        panel = commands();
        return;
      }
      if (id === "feedback") {
        panel = new Details("Details", [feedback()]);
        return;
      }
      if (id === "add" || id === "edit" || id === "remove") {
        if (groupBusy || operations.size)
          return notify("Wait for current service actions");
        const form = forms();
        form.open(id === "add" ? undefined : service, id === "remove");
        panel = form;
        return;
      }
      if (!service || !activePane) return;
      if (id === "fullscreen") {
        nav.fullscreen = !nav.fullscreen;
        nav.resizing = false;
        return;
      }
      if (id === "all-logs") {
        panel = new WorkspaceSearch(
          () =>
            new Map(services.map((s) => [s.id, decode(manager.history(s.id))])),
        );
        return;
      }
      if (id === "toggle")
        id =
          operations.has(service.id) ||
          state?.state === "running" ||
          state?.state === "starting" ||
          state?.waitingFor
            ? "stop"
            : "start";
      if (id === "start" || id === "stop" || id === "restart") {
        void operate(service.id, id).catch(report);
        return;
      }
      if (id === "logs") {
        const l = new Logs();
        l.update(read(), "");
        panel = l;
        return;
      }
      if (id === "more") {
        const choices = [
          ["Restart service", "restart"],
          ["Edit service", "edit"],
          ["Diagnostics", "diagnostics"],
          ["Commands Ctrl+K", "commands"],
          ["+ Add service", "add"],
          ["Command & directory", "details"],
          ["Remove service…", "remove"],
        ];
        panel = new Menu(
          "Service actions · " + service.id,
          "",
          choices.map(([label, action]) => ({ label, action })),
        );
        return;
      }
      if (id === "details") {
        panel = new Details(service.id, [
          "Group · " + service.repo,
          "Command",
          service.command,
          "Directory",
          service.cwd,
        ]);
        return;
      }
      if (id === "diagnostics") {
        panel = new Details(
          "Diagnostics",
          describeServiceSections(service, state).flatMap((s) => [
            s.title,
            ...s.lines,
            "",
          ]),
          true,
        );
        return;
      }
      if (id === "open" || id.startsWith("open:")) {
        const url = id === "open" ? activePane.links.primary() : id.slice(5);
        if (url && activePane.links.urls.includes(url))
          void runtime.openUrl(url).then(() => notify("Opened " + url), report);
      }
      if (id.startsWith("url:"))
        void runtime.copy(id.slice(4)).then(notify, report);
    }
    function view(f: Frame) {
      const { columns: w, rows: h } = f.rect;
      hits = [];
      paint(f, f.rect, { bg: p.bg });
      if (closing) {
        const remaining = manager
          .getSnapshot()
          .filter((s) => s.state !== "stopped");
        text(f, 1, 1, "Stopping services…", { fg: p.mint, bg: p.bg });
        text(f, 1, 2, remaining.length + " remaining · up to 5 seconds", {
          fg: p.faint,
          bg: p.bg,
        });
        remaining
          .slice(0, h - 4)
          .forEach((s, i) =>
            text(f, 1, i + 4, s.id + " · " + s.state, { fg: p.gold, bg: p.bg }),
          );
        return;
      }
      if (w < 36 || h < 10) {
        text(f, 0, 0, "Resize to 36×10 · ^Q Quit", { fg: p.fg, bg: p.bg });
        return;
      }
      const b = layout(w, h, nav);
      if (nav.height !== h || nav.width !== w) {
        nav.height = h;
        nav.width = w;
        nav.reveal();
      }
      for (const item of panes.values()) item.resize(b);
      if (help) return help.draw(f, p, hits);
      if (panel instanceof Logs) {
        if (panel.pending && !panel.paused) panel.update(read(), panel.query);
        panel.draw(f, p, selected!, hits);
        return;
      }
      if (panel instanceof Menu && (panel.kind === "switch" || panel.drawer)) {
        const live = serviceChoices();
        panel.choices = panel.drawer
          ? [
              ...live,
              ...panel.choices.filter(
                (row) => !row.action.startsWith("select:"),
              ),
            ]
          : live;
      }
      if (panel) return panel.draw(f, p, hits);
      const snapshots = new Map(manager.getSnapshot().map((s) => [s.id, s]));
      const items = services.map((s) => {
        const snap = snapshots.get(s.id),
          status = serviceStatus(snap);
        return {
          id: s.id,
          repo: s.repo,
          status: status.label,
          mark: status.mark,
          running: snap?.state === "running",
        };
      });
      const active = services.findIndex((s) => s.id === selected);
      const current = selected ? snapshots.get(selected) : undefined;
      const pane = terminal();
      const info = feedback();
      if (nav.fullscreen && pane) {
        paint(f, b, { bg: p.panel });
        pane.draw(f, b, p, current?.state === "running");
        if (current?.state !== "running")
          text(
            f,
            0,
            h - 1,
            truncate((current?.error ?? "Service stopped") + " · F7 Back", w),
            { fg: p.gold, bg: p.bg },
          );
        return;
      }
      chrome(
        f,
        p,
        doc?.config.name ?? "crew",
        items,
        active,
        hits,
        nav,
        info,
        !!pane?.links.primary(),
        info === "Changes saved · restart to apply",
        selected ? operations.get(selected) : undefined,
      );
      if (!pane) return;
      pane.draw(f, b, p, !nav.focus && current?.state === "running");
      if (
        !current?.generation ||
        (current.state === "stopped" && !manager.historyLength(current.id))
      ) {
        text(
          f,
          b.x + 1,
          b.y + 1,
          truncate(current?.error ?? "No output yet.", b.columns - 2),
          { fg: current?.error ? p.red : p.faint, bg: p.panel },
        );
        if (!current?.error && !current?.waitingFor)
          control(f, p, hits, b.x + 1, b.y + 3, " Start service ", "start");
      }
    }
    let pointer: Hit | undefined, pressed: Hit | undefined;
    let release: ReturnType<typeof setTimeout> | undefined;
    function highlight(f: Frame) {
      const hover = pressed ?? pointer;
      if (!hover) return;
      const hit = hits.find(
        (h) => h.action === hover.action && h.y === hover.y && h.x === hover.x,
      );
      if (
        !hit ||
        hit.action.startsWith("field:") ||
        hit.action === "field" ||
        hit.action === "name"
      )
        return;
      const style = f.styles.style(
        pressed
          ? { fg: p.bg, bg: p.mint, bold: true }
          : { fg: p.fg, bg: p.line, underline: true },
      );
      f.cells.styles.fill(
        style,
        hit.y * f.rect.columns + hit.x,
        hit.y * f.rect.columns + hit.x + hit.w,
      );
    }
    function key(k: Key) {
      const ctrl = (s: string) => k.ctrl && k.base === s;
      if (closing) return;
      if (ctrl("q")) return quit();
      if (!k.mouse) {
        pointer = undefined;
        nav.resizing = false;
      }
      if (k.name === "f1") return action("help");
      const frame = host?.frame;
      if (!frame) return;
      const { columns: w, rows: h } = frame.rect;
      if (w < 36 || h < 10) return;
      const b = layout(w, h, nav);
      const menu = help ?? panel;
      if (k.mouse) {
        const { x, y, action: what } = k.mouse;
        const pane = terminal();
        if (
          !menu &&
          b.side &&
          what === "press" &&
          k.mouse.button === "left" &&
          x === b.side - 1 &&
          y < h - 1
        ) {
          nav.resizing = true;
          return;
        }
        if (nav.resizing) {
          if (what === "drag" && b.side) nav.resizeSidebar(x + 1);
          if (what === "release") {
            nav.resizing = false;
            remember();
          }
          return;
        }
        const hit = hits.find((a) => a.y === y && x >= a.x && x < a.x + a.w);
        if (what === "move" && hit?.action !== pointer?.action) {
          pointer = hit;
          redraw();
        }
        if (what === "press" && k.mouse.button === "left" && hit) {
          pressed = hit;
          clearTimeout(release);
          release = setTimeout(() => {
            pressed = undefined;
            redraw();
          }, 110);
          return action(hit.action);
        }
        if (
          !menu &&
          pane &&
          (pane.bridge.dragging ||
            (x >= b.x && y >= b.y && x < b.x + b.columns && y < b.y + b.rows))
        ) {
          if (what === "press") nav.focus = "";
          pane.bridge.mouse(k, b);
          return;
        }
        if (what === "scroll-up" || what === "scroll-down") {
          const n = what === "scroll-up" ? -3 : 3;
          if (menu instanceof Menu) menu.scroll(n);
          else if (menu instanceof Logs) {
            menu.scroll += n;
            menu.paused = true;
          } else if (menu instanceof Details) menu.offset += n;
          else if (!menu && x < b.side) nav.wheel(n, h);
        }
        return;
      }
      if (help) {
        if (k.name === "escape") help = undefined;
        else help.key(k, action);
        return;
      }
      if (panel instanceof Forms) {
        panel.key(k);
        return;
      }
      if (k.name === "escape" && (panel || nav.focus)) {
        action("close");
        return;
      }
      if (k.name === "f7" && selected) return action("fullscreen");
      if (k.name === "f8" && selected)
        return action(panel instanceof WorkspaceSearch ? "close" : "all-logs");
      if (k.name === "f2") {
        action(
          panel instanceof Menu && panel.kind === "switch" ? "close" : "switch",
        );
        return;
      }
      if (ctrl("k") || (ctrl("p") && k.shift)) {
        action(
          panel instanceof Menu && panel.kind === "commands"
            ? "close"
            : "commands",
        );
        return;
      }
      if (k.name === "f4" || (ctrl("f") && !(panel instanceof Logs))) {
        action(panel instanceof Logs ? "close" : "logs");
        return;
      }
      if (panel instanceof Logs) {
        panel.key(k, h - 6, action, read);
        return;
      }
      if (panel instanceof Details) {
        panel.key(k, h, action);
        return;
      }
      if (panel instanceof Menu) {
        panel.key(k, action);
        return;
      }
      if (k.name === "f6") {
        nav.move(hits, b.side, k.shift ? -1 : 1, true);
        return;
      }
      if (nav.focus) {
        if (
          k.ctrl &&
          b.side &&
          (k.name === "left" || k.name === "right") &&
          hits.some((hit) => hit.action === nav.focus && hit.x < b.side)
        ) {
          nav.resizeSidebar(b.side + (k.name === "right" ? 2 : -2));
          remember();
          return;
        }
        if (["left", "right", "tab", "up", "down"].includes(k.name))
          nav.move(
            hits,
            b.side,
            k.shift || k.name === "left" || k.name === "up" ? -1 : 1,
            false,
          );
        if (k.name === "enter" || k.text === " ") action(nav.focus);
        return;
      }
      const pane = terminal();
      if (!pane) return;
      if (ctrl("c") && (k.shift || pane.bridge.selection()))
        return action("copy");
      if (k.name !== "blur" && k.name !== "focus")
        interactiveUntil = performance.now() + 75;
      pane.key(k);
    }
    const unsubscribe = manager.subscribe(schedule);
    try {
      reconcile();
      if (!doc) panel = forms();
      host = runtime.startHost(
        (frame) => {
          view(frame);
          highlight(frame);
        },
        key,
        (lightMode) => {
          if (auto) p = lightMode ? light : dark;
        },
        quit,
      );
      runtime.title(doc?.config.name ?? null);
      if (!closing)
        for (const s of services)
          if (s.autostart) void manager.start(s.id).catch(report);
      await done;
    } finally {
      if (panel instanceof Forms) await panel.pending;
      try {
        await manager.shutdown();
      } finally {
        unsubscribe();
        clearTimeout(timer);
        clearTimeout(noticeTimer);
        clearTimeout(release);
        clearTimeout(saveTimer);
        for (const item of panes.values()) item.dispose();
        host?.stop();
        persist();
        await writes;
      }
    }
    if (error) throw error;
  } finally {
    try {
      await demo?.dispose();
    } finally {
      for (const sig of signals) process.off(sig, signal);
    }
  }
}
