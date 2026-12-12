import { type Key } from "tui";
import { Menu, type Choice } from "./panels";
import { literal } from "./log-search";
import { Logs } from "./logs";

// A snapshot is shared with the drill-down view. Switching services cannot
// move a result under the cursor, even while the retained history rolls over.
export class WorkspaceSearch extends Menu {
  private snapshots = new Map<string, string[]>();
  private previous?: string;
  constructor(private readonly capture: () => Map<string, string[]>) {
    super("All service logs", "Search all output…", [], "search");
    this.hint = "Enter Inspect   ^R Refresh";
    this.refresh();
  }
  refresh() {
    this.snapshots = this.capture();
    this.previous = undefined;
    this.index = 0;
  }
  override filtered() {
    const query = this.input.value;
    if (query === this.previous) return this.choices;
    this.previous = query;
    const rows: Choice[] = [];
    const pattern = query ? literal(query) : null;
    for (const [id, lines] of this.snapshots) {
      let hits = 0,
        preview: Choice["preview"];
      if (pattern) {
        for (const line of lines) {
          pattern.lastIndex = 0;
          const first = pattern.exec(line);
          if (!first) continue;
          if (!hits) {
            const prefix = line.slice(0, first.index);
            preview = {
              before:
                prefix.length > 24
                  ? "…" + Array.from(prefix.slice(-24)).slice(-16).join("")
                  : prefix,
              hit: first[0],
              after: line.slice(pattern.lastIndex, pattern.lastIndex + 96),
            };
          }
          hits++;
          while (pattern.exec(line)) hits++;
        }
        if (!hits) continue;
      }
      rows.push({
        label: id,
        action: "inspect:" + id,
        preview,
        detail: pattern
          ? hits + (hits === 1 ? " hit" : " hits")
          : (lines.findLast((l) => l.trim().length > 0) ?? "No output yet"),
      });
    }
    this.choices = rows;
    return rows;
  }
  override key(k: Key, act: (action: string) => void) {
    if (k.ctrl && k.base === "r") return this.refresh();
    super.key(k, act);
  }
  inspect(id: string) {
    const logs = new Logs();
    logs.input.reset(this.input.value);
    logs.update(this.snapshots.get(id) ?? [], this.input.value);
    logs.paused = true;
    return logs;
  }
}
