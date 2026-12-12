/** Literal queries preserve offsets in the original line, including Unicode. */
export function literal(query: string) {
  return new RegExp(query.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), "gi");
}

// Store only offsets. A single-character query can find a million occurrences
// in retained output. Do not allocate a match object and a UI node for each.
export class LogIndex {
  length = 0;
  readonly byLine = new Map<number, { first: number; starts: number[] }>();
  constructor(
    lines: string[] = [],
    readonly query = "",
  ) {
    if (!query) return;
    const pattern = literal(query);
    lines.forEach((line, index) => {
      let match = pattern.exec(line);
      if (!match) return;
      const starts: number[] = [];
      this.byLine.set(index, { first: this.length, starts });
      do {
        starts.push(match.index);
        this.length++;
        match = pattern.exec(line);
      } while (match);
    });
  }
  at(index: number) {
    if (index < 0 || index >= this.length) return;
    for (const [line, { first, starts }] of this.byLine) {
      if (index < first + starts.length) {
        const start = starts[index - first];
        return { line, start, end: start + this.query.length };
      }
    }
  }
  // Negative entries describe the number of hidden lines between groups.
  rows(count: number, radius: number) {
    const rows: number[] = [];
    let last = -1;
    for (const i of this.byLine.keys()) {
      const start = Math.max(0, i - radius);
      if (last !== -1 && start > last + 1) rows.push(-(start - last - 1));
      for (
        let j = Math.max(start, last + 1);
        j <= Math.min(count - 1, i + radius);
        j++
      ) {
        rows.push(j);
        last = j;
      }
    }
    return rows;
  }
}
