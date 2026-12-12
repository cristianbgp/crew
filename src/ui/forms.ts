import { basename, dirname, resolve } from "node:path";
import { statSync } from "node:fs";
import { truncate, wrap, type Key } from "tui";
import { discoverScripts } from "../setup/discover";
import {
  ConfigConflictError,
  createConfig,
  loadConfig,
  type ConfigDocument,
} from "../config/store";
import type { ServiceDefinition } from "../config/types";
import type { ProcessManager } from "../process/manager";
import { applyServiceChange } from "./edit-service";
import { Field, control, step } from "./fields";
import type { Palette, Hit } from "./chrome";
import { text, type Frame } from "./host";

// A save may complete after a quit request. The host waits for the transaction
// before disposing a demo workspace. Actions are locked while it is in flight.
export class Forms {
  readonly base: string;
  readonly name: Field;
  readonly draft: ServiceDefinition[] = [];
  mode: "setup" | "editor" | "remove" | "reload" = "setup";
  fields: Field[] = [];
  initial?: ServiceDefinition;
  autostart = true;
  focus = 0;
  error = "";
  conflict = false;
  pending?: Promise<void>;
  scripts: Awaited<ReturnType<typeof discoverScripts>> = [];
  constructor(
    readonly path: string,
    readonly document: ConfigDocument | null,
    readonly manager: ProcessManager,
    readonly finish: (
      doc: ConfigDocument | null,
      message?: string,
      select?: string,
    ) => void,
    readonly redraw: () => void,
  ) {
    this.base = dirname(path);
    this.name = new Field(basename(this.base));
  }
  open(service?: ServiceDefinition, remove = false) {
    this.initial = service;
    this.fields = [
      new Field(service?.id),
      new Field(service?.repo ?? basename(this.base)),
      new Field(service?.cwd ?? this.base),
      new Field(service?.command),
    ];
    this.autostart = service?.autostart ?? true;
    this.focus = 0;
    if (remove) this.fields = [];
    this.mode = remove ? "remove" : "editor";
    this.error = "";
    this.conflict = false;
    this.scripts = [];
  }
  targets() {
    switch (this.mode) {
      case "setup":
        return [
          "name",
          ...this.draft.map((_, i) => "drop:" + i),
          "add",
          "create",
          "cancel",
        ];
      case "editor":
        return [
          ...(this.initial ? [] : ["field:0"]),
          "field:1",
          "field:2",
          "field:3",
          "auto",
          "find",
          ...this.scripts.map((_, i) => "script:" + i),
          "save",
          "cancel",
          ...(this.conflict ? ["reload"] : []),
        ];
      case "remove":
        return ["cancel", "remove", ...(this.conflict ? ["reload"] : [])];
      case "reload":
        return ["keep", "discard"];
    }
  }
  current() {
    return this.targets()[this.focus];
  }
  key(k: Key) {
    if (this.pending) return;
    const id = this.current();
    if (k.name === "escape")
      return this.activate(this.mode === "reload" ? "keep" : "cancel");
    if (
      k.ctrl &&
      (k.name === "enter" || k.name === "newline") &&
      this.mode === "editor"
    )
      return this.activate("save");
    if (k.name === "tab" || k.name === "up" || k.name === "down") {
      this.focus = step(this.focus, this.targets().length, k);
      return;
    }
    const field =
      id === "name"
        ? this.name
        : id.startsWith("field:")
          ? this.fields[Number(id.slice(6))]
          : null;
    if (field) {
      if (k.name === "enter") {
        this.focus =
          id === "name" ? this.targets().indexOf("add") : this.focus + 1;
        return;
      }
      if (field.key(k)) {
        this.error = "";
        if (id === "field:2") this.scripts = [];
      }
    } else if (k.name === "enter" || k.text === " ") this.activate(id);
    else if (k.name === "left" || k.name === "right")
      this.focus = step(this.focus, this.targets().length, k);
  }
  activate(id: string) {
    if (this.pending) return;
    const index = this.targets().indexOf(id);
    if (index < 0) return;
    this.focus = index;
    if (id === "cancel") {
      if (!this.document && this.mode === "editor") {
        this.mode = "setup";
        this.focus = this.targets().indexOf("add");
        this.error = "";
      } else this.finish(this.document);
    } else if (id === "add") this.open();
    else if (id.startsWith("drop:")) {
      this.draft.splice(Number(id.slice(5)), 1);
      this.error = "";
    } else if (id === "auto") this.autostart = !this.autostart;
    else if (id === "reload") {
      this.mode = "reload";
      this.focus = 0;
      this.error = "";
    } else if (id === "keep") {
      this.mode = this.fields.length ? "editor" : "remove";
      this.focus = this.targets().indexOf("reload");
      this.error = "";
    } else if (id.startsWith("script:")) {
      const script = this.scripts[Number(id.slice(7))];
      this.fields[3].reset(script.command);
      if (!this.fields[0].value) this.fields[0].reset(script.name);
      this.scripts = [];
      this.focus = this.targets().indexOf("field:3");
      this.error = "";
    } else if (["create", "save", "remove", "discard", "find"].includes(id)) {
      this.error = "";
      this.pending = this.commit(id)
        .catch((e) => {
          if (e instanceof ConfigConflictError) this.conflict = true;
          this.error = e instanceof Error ? e.message : String(e);
        })
        .finally(() => {
          this.pending = undefined;
          this.redraw();
        });
    }
  }
  async commit(id: string) {
    if (id === "find") {
      this.scripts = await discoverScripts(
        resolve(this.base, this.fields[2].value),
      );
      if (!this.scripts.length)
        throw Error("No scripts found. Enter a command manually.");
      this.focus = this.targets().indexOf("script:0");
      return;
    }
    if (id === "create") {
      const name = this.name.value.trim();
      // oxlint-disable-next-line no-control-regex -- terminal control bytes
      if (!name || /[\x00-\x1f\x7f]/.test(name)) {
        this.focus = 0;
        throw Error("Choose a single-line workspace name.");
      }
      const next = await createConfig(this.path, {
        name,
        services: this.draft,
      });
      this.manager.updateDefinitions(next.config.services);
      this.finish(next, "Workspace created");
      for (const s of next.config.services)
        if (s.autostart && !this.manager.isShuttingDown())
          void this.manager.start(s.id).catch(() => this.redraw());
      return;
    }
    if (id === "discard") {
      const next = await loadConfig(this.path);
      if (!next) throw Error("crew.toml no longer exists.");
      const remaining = new Set(next.config.services.map((s) => s.id));
      for (const state of this.manager.getSnapshot())
        if (!remaining.has(state.id)) await this.manager.stop(state.id);
      this.manager.updateDefinitions(next.config.services);
      this.finish(next, "Configuration reloaded");
      return;
    }
    if (id === "remove") {
      const serviceId = this.initial!.id;
      // A stale file or rejected mutation must leave a running service alone.
      const next = await applyServiceChange(
        this.document!,
        {
          type: "remove",
          serviceId,
        },
        this.manager,
      );
      this.finish(next, "Removed " + serviceId);
      return;
    }
    const values = this.fields.map((f) => f.value);
    const fail = (n: number, msg: string): never => {
      this.focus = Math.max(0, this.targets().indexOf("field:" + n));
      throw Error(msg);
    };
    values.forEach((v, i) => {
      if (!v.trim())
        fail(
          i,
          [
            "Enter a service name.",
            "Enter a repo / group.",
            "Enter a directory.",
            "Enter a command.",
          ][i],
        );
      // oxlint-disable-next-line no-control-regex -- terminal control bytes
      if (i < 3 && /[\x00-\x1f\x7f]/.test(v)) fail(i, "Use a single line.");
    });
    const cwd = resolve(this.base, values[2]);
    if (!statSync(cwd, { throwIfNoEntry: false })?.isDirectory())
      fail(2, "Directory does not exist.");
    const service: ServiceDefinition = {
      ...this.initial,
      id: this.initial?.id ?? values[0].trim(),
      repo: values[1].trim(),
      cwd,
      command: values[3],
      autostart: this.autostart,
    };
    if (!this.document) {
      if (this.draft.some((s) => s.id === service.id))
        fail(0, "A service with that name already exists.");
      this.draft.push(service);
      this.mode = "setup";
      this.focus = this.targets().indexOf("create");
      return;
    }
    const next = await applyServiceChange(
      this.document,
      {
        type: this.initial ? "update" : "add",
        serviceId: service.id,
        service,
      },
      this.manager,
    );
    this.finish(
      next,
      this.initial ? "Saved service" : "Service added · press Start when ready",
      service.id,
    );
  }
  draw(f: Frame, p: Palette, hits: Hit[]) {
    const { columns: w, rows: h } = f.rect,
      x = Math.max(2, Math.floor((w - 96) / 2)),
      room = w - 2 * x;
    const current = this.current();
    const put = (y: number, label: string, fg = p.fg) =>
      text(f, x, y, truncate(label, room), { fg, bg: p.bg });
    const button = (
      xx: number,
      y: number,
      label: string,
      id: string,
      danger = false,
    ) => control(f, p, hits, xx, y, label, id, current === id, danger);
    const input = (field: Field, y: number, id: string) => {
      field.draw(f, p, x, y, room, current === id);
      hits.push({ x, y, w: room, action: id });
    };
    if (this.pending) put(h - 3, "Working…", p.mint);
    else if (this.error) {
      const lines = wrap(this.error, room);
      put(h - 4, lines[0], p.red);
      if (lines.length > 1) put(h - 3, lines.slice(1).join(" "), p.red);
    }
    if (this.mode === "reload" || this.mode === "remove") {
      const reload = this.mode === "reload";
      put(
        1,
        reload ? "Reload crew.toml?" : "Remove " + this.initial?.id + "?",
        p.gold,
      );
      put(
        3,
        reload
          ? "Discard unsaved edits and reload?"
          : "Stop this service and remove its entry.",
      );
      let pos = button(
        x,
        h - 2,
        reload ? "Keep editing" : "Cancel",
        reload ? "keep" : "cancel",
      );
      button(
        pos,
        h - 2,
        reload ? "Discard & reload" : "Remove service",
        reload ? "discard" : "remove",
        true,
      );
      if (!reload && this.conflict) button(x, h - 1, "Reload file", "reload");
      return;
    }
    if (this.mode === "setup") {
      put(0, "crew / Create your workspace", p.mint);
      put(2, "Workspace name", p.faint);
      input(this.name, 3, "name");
      const space = Math.max(0, h - 9),
        top = Math.max(
          0,
          this.focus - 1 < this.draft.length
            ? this.focus - space
            : this.draft.length - space,
        );
      this.draft.slice(top, top + space).forEach((s, i) => {
        put(4 + i, truncate(s.id, room - 10));
        button(x + room - 7, 4 + i, "Remove", "drop:" + (top + i));
      });
      button(x, h - 5, "+ Add service", "add");
      let pos = button(
        x,
        h - 2,
        this.draft.length ? "Save & start" : "Create workspace",
        "create",
      );
      button(pos, h - 2, "Cancel", "cancel");
      return;
    }
    put(
      0,
      this.initial ? "Edit service · " + this.initial.id : "Add service",
      p.mint,
    );
    const labels = ["Service name", "Repo / group", "Directory", "Command"];
    const compact = h < 15;
    const contentH = h - (this.error ? 6 : 4);
    const row = (i: number) => (compact ? i : i * 2);
    const options = row(4),
      scriptsY = options + (room >= 39 ? 1 : 2);
    const target = current.startsWith("field:")
      ? row(Number(current.slice(6))) + (compact ? 0 : 1)
      : current.startsWith("script:")
        ? scriptsY + Number(current.slice(7))
        : current === "find"
          ? scriptsY - 1
          : current === "auto"
            ? options
            : 0;
    const offset = Math.max(0, target - contentH + 1);
    const line = (r: number) => r - offset + 1;
    const visible = (r: number) => line(r) >= 1 && line(r) <= contentH;
    labels.forEach((s, i) => {
      const r = row(i),
        id = "field:" + i;
      if (!compact && visible(r))
        put(line(r), s, current === id ? p.mint : p.faint);
      const y = line(r) + (compact ? 0 : 1);
      if (y < 1 || y > contentH) return;
      if (compact) put(y, s, p.faint);
      const left = x + (compact ? 14 : 0),
        width = room - (left - x);
      if (i === 0 && this.initial) {
        text(f, left, y, truncate(this.initial.id, width), {
          fg: p.faint,
          bg: p.bg,
        });
        return;
      }
      this.fields[i].draw(f, p, left, y, width, current === id);
      hits.push({ x: left, y, w: width, action: id });
    });
    if (visible(options))
      button(
        x,
        line(options),
        this.autostart ? "[x] Start automatically" : "[ ] Start automatically",
        "auto",
      );
    if (visible(scriptsY - 1))
      button(
        room >= 39 ? x + 25 : x,
        line(scriptsY - 1),
        "Find scripts",
        "find",
      );
    this.scripts.forEach((s, i) => {
      if (visible(scriptsY + i))
        button(x, line(scriptsY + i), truncate(s.name, room), "script:" + i);
    });
    const pos = button(x, h - 2, "Save service", "save");
    button(pos, h - 2, "Cancel", "cancel");
    if (this.conflict) button(x, h - 1, "Reload file", "reload");
    else put(h - 1, "Tab Move   Ctrl+Enter Save   Esc Back", p.faint);
  }
}
