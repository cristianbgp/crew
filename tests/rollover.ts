import { quote } from "./helpers";
import { bin } from "./terminal";
// Keep a snapshot open while the live output completely replaces retained history.
import { Terminal } from "@xterm/headless";
import { strict as assert } from "node:assert";
import { mkdtemp, writeFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
const dir = await mkdtemp(join(tmpdir(), "crew-endurance-"));
await writeFile(
  join(dir, "stream.ts"),
  `
const id=process.env.CREW_SERVICE;
console.log(id+" first-marker");
let count=0;
const timer=setInterval(()=>{
 let output="";
 for(let i=0;i<50;i++)output+=id+" request "+(++count)+" GET /products/1234567890 200 21ms cache hit\\n";
 process.stdout.write(output);
 if(count===60000){clearInterval(timer);console.log(id+" last-marker");}
},50);
process.stdin.on("data",b=>console.log("ACK "+b.toString().trim()));
`,
);
const command = quote(process.execPath) + " --no-env-file stream.ts";
await writeFile(
  join(dir, "crew.toml"),
  ["web", "api", "worker"]
    .map(
      (id) =>
        "[services." + id + ']\ncwd="."\ncommand=' + JSON.stringify(command),
    )
    .join("\n"),
);
const term = new Terminal({ cols: 110, rows: 24, allowProposedApi: true });
const child = Bun.spawn([bin], {
  cwd: dir,
  env: {
    ...process.env,
    TERM: "xterm-256color",
    SHELL: "/bin/sh",
    XDG_STATE_HOME: dir,
    CREW_THEME: "dark",
  },
  terminal: {
    cols: 110,
    rows: 24,
    data(_, bytes) {
      term.write(bytes);
    },
  },
});
const send = (s: string) => child.terminal!.write(s);
const view = () =>
  Array.from({ length: term.rows }, (_, y) =>
    term.buffer.active
      .getLine(y + term.buffer.active.baseY)
      ?.translateToString(true),
  ).join("\n");
async function wait(s: string, timeout = 4000) {
  const deadline = performance.now() + timeout;
  while (
    !view().includes(s) &&
    performance.now() < deadline &&
    child.exitCode === null
  )
    await Bun.sleep(25);
  assert(view().includes(s), s + " missing\n" + view());
}
try {
  await wait("web request");
  send("\x06");
  await wait("Search output");
  send("first-marker");
  await wait("1 of 1");
  await wait("new output");
  for (let i = 0; i < 6; i++) {
    await Bun.sleep(10000);
    assert(view().includes("web first-marker"), view());
    console.log("Snapshot retained at " + (i + 1) * 10 + " s");
  }
  const click = (label: string) => {
    const lines = view().split("\n");
    const y = lines.findIndex((l) => l.includes(label));
    assert(y >= 0, label + " missing\n" + view());
    const position = ";" + (lines[y].indexOf(label) + 2) + ";" + (y + 1);
    send("\x1b[<0" + position + "M\x1b[<0" + position + "m");
  };
  click("Refresh");
  await wait("No matches");
  click("Latest");
  await wait("web last-marker", 15000);
  send("\x1b");
  await wait("3/3 running");
  send("\x1bOQ");
  await wait("Search name, group");
  send("worker");
  await Bun.sleep(140);
  send("\r");
  await wait("worker last-marker");
  send("testing\r");
  await wait("ACK testing");
  console.log(
    "PASS Snapshot, refresh after rollover, hidden service and input after 180,000 lines",
  );
} finally {
  send("\x11");
  const timer = setTimeout(() => child.kill("SIGTERM"), 2500);
  const code = await child.exited;
  clearTimeout(timer);
  console.log("Peak parent RSS (bytes)", child.resourceUsage()?.maxRSS);
  term.dispose();
  child.terminal?.close();
  await rm(dir, { recursive: true, force: true });
  assert.equal(code, 0);
}
