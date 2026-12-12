import { resolve } from "node:path";
import { version } from "./version";
import { standalone } from "./runtime/launch";
const rawArgs = process.argv.slice(2);
const args = rawArgs[0] === "--config" ? ["dev", ...rawArgs] : rawArgs;
const command = args[0] ?? "dev";
const help = `crew — your services, one workspace.\n\nUsage:\n  crew                      Start services from ./crew.toml\n  crew dev                  Start services from ./crew.toml\n  crew dev --config <file>  Use another workspace file\n  crew demo                 Try the bundled demo without changing your repos\n  crew --help\n  crew --version\n${standalone ? "" : "\nRun locally with: bun --no-env-file src/entry.ts dev\n"}`;
async function main() {
  if (command === "--help" || command === "-h") {
    console.log(help);
    return;
  }
  if (command === "--version") {
    console.log(version);
    return;
  }
  if (!["dev", "demo"].includes(command))
    throw new Error(`Unknown command: ${command}\n${help}`);
  let path = resolve("crew.toml");
  if (args.length > 1) {
    if (
      command !== "dev" ||
      args[1] !== "--config" ||
      !args[2] ||
      args.length !== 3
    )
      throw new Error(help);
    path = resolve(args[2]);
  }
  const themePreference = process.env.CREW_THEME ?? "auto";
  if (
    themePreference !== "auto" &&
    themePreference !== "light" &&
    themePreference !== "dark"
  )
    throw new Error("CREW_THEME must be auto, light or dark");
  if (!process.stdin.isTTY || !process.stdout.isTTY)
    throw new Error(
      "crew needs an interactive terminal. Run crew dev in your terminal.",
    );
  process.title = "crew";
  const { runWorkspace } = await import("./ui/app");
  await runWorkspace(command === "demo", path);
}
await main();
