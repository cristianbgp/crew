# crew

**Your services, one workspace.**

Run your frontend, API, workers, and other development services in one terminal workspace. Keep their output and interactive terminals together, whether they live in a monorepo or across several local repositories.

<div align="center">
  <img src="docs/images/screenshot.png" alt="crew terminal workspace" />
</div>

- **One command to start.** Run `crew` to launch configured services. No configuration? A setup form helps you create one.
- **A terminal for each service.** Switch from the sidebar without losing output, respond to prompts, and use your existing commands.
- **Controls you can see.** Start, stop, restart, edit, search logs, and open local URLs from the interface.
- **One place to close.** Quit crew to stop the services it started.

## Install and try

Version **0.3.0** includes self-contained executables for macOS and Linux (glibc) on ARM64 and x64. The npm commands below require a published 0.3.0 release. To try the TUI SDK migration from this checkout, run `bun install --frozen-lockfile` and `bun run demo`.

Install crew globally and try the bundled demo.

```sh
npm install -g @cristianbgp/crew@0.3.0
crew demo
```

Or try it without a global install:

```sh
npx --package @cristianbgp/crew@0.3.0 crew demo
```

The npm launcher needs **Node.js 22 or later**. It selects a matching native executable; Bun and mprocs are not required. Bun can also install the same package. Keep optional dependencies enabled: they contain the executable.

For a project dependency, run `npm install --save-dev @cristianbgp/crew@0.3.0` and add a script:

```json
{ "scripts": { "dev:all": "crew" } }
```

Then run `npm run dev:all`. Your services still need their own dependencies and runtimes installed.

Direct executables need neither Node nor Bun. See [Distribution](docs/distribution.md) for target selection, checksums, and installation. Windows and Alpine Linux are not supported by this release.

The demo starts two small servers on random loopback ports; its worker and failure example can be started manually. Demo edits apply to the current session. Its temporary configuration is removed after the services stop.

For development from a source checkout, see [Contributing](CONTRIBUTING.md).

## Use it in a project

From your project directory:

```sh
crew
```

crew reads `crew.toml` from the current directory and starts services marked for automatic startup. If the file is missing, the setup form lets you choose package scripts or enter commands, then save and start. It does not search parent directories.

To open a workspace elsewhere:

```sh
crew --config /path/to/workspace/crew.toml
```

There is no activation step or background daemon. Each invocation owns its workspace and keeps running until you quit.

## Configure your services

Create `crew.toml` beside your project:

```toml
name = "my-workspace"

[services.web]
repo = "product"
cwd = "./apps/web"
command = "bun run dev"

[services.api]
repo = "product"
cwd = "./apps/api"
command = "bun run dev"

[services.worker]
repo = "background"
cwd = "../another-repository"
command = "bun run dev"
autostart = false
```

Paths are relative to `crew.toml`, so the same file can bring together several repositories. `repo` is a sidebar group, not a Git operation. Automatic startup defaults to `true`.

Run each service normally once to install dependencies and complete any initial setup. crew runs your commands; it does not install dependencies or replace your build tool.

For dependencies, readiness checks, environment setup, group actions, diagnostics, and configuration editing, see [Configuration and usage](docs/configuration.md).

**Using an AI coding assistant?** The optional [crew skill](https://github.com/cristianbgp/agent-skills/tree/main/skills/crew) helps your agent configure `crew.toml`, set up startup dependencies and troubleshoot services.

## Find your way around

| Action                                      | Shortcut               |
| ------------------------------------------- | ---------------------- |
| Search services and commands                | Ctrl+K or Ctrl+Shift+P |
| Switch service                              | F2                     |
| Search captured output                      | Ctrl+F / F4            |
| Move between terminal, sidebar, and toolbar | F6 / Shift+F6          |
| Toggle fullscreen for the selected terminal | F7                     |
| Search logs across all services             | F8                     |
| Search all keyboard shortcuts               | F1                     |
| Quit and stop services                      | Ctrl+Q                 |

Press **F8** to find a request ID across services. Choose a service and press Enter to inspect the matching lines. **Ctrl+L** changes the context size. **Ctrl+Shift+C** copies the selected line and its context. Esc returns to the list.

Drag the sidebar’s right edge to resize it. crew remembers the width for each workspace. **F7** switches between the workspace and a fullscreen terminal without restarting the service.

Type directly into the selected service’s terminal. Tab and arrow keys stay with the service while its terminal has focus. Use F6 to reach crew’s controls. Some Mac keyboards require Fn for function keys.

**Copy:** drag to select, then use Copy or Ctrl+Shift+C. Ctrl+C copies selected text; without a selection, it interrupts the selected service. In Warp, Shift+drag and Cmd+C use Warp’s own selection.

crew follows your terminal’s light/dark appearance when reported. Override it with `CREW_THEME=light crew` or `CREW_THEME=dark crew`.

## Status and limits

crew is an early local-development tool. It has interactive terminals, startup dependencies and readiness checks, bounded history, editable configuration, and orderly process-group shutdown. It does not have detached sessions, persistent background services, or global repository profiles.

Commands in a workspace run with your user permissions and inherited environment. Review a shared `crew.toml` before launching it. Closing crew allows five seconds for graceful shutdown before forcing remaining owned processes to exit. Deliberately detached processes and forcibly killing crew itself can prevent normal cleanup.

Version 0.3.0 provides standalone executables and an npm launcher requiring Node.js 22+. Earlier 0.1.x previews require Bun. Homebrew remains future work. See [Distribution](docs/distribution.md).

## Contribute

Built with TypeScript, Bun, [TUI SDK](https://tui-sdk.dev/docs) and [xterm.js](https://xtermjs.org/). See [Contributing](CONTRIBUTING.md) for setup and checks, and [Verification](docs/verification.md) for coverage and platform limits.

From a source checkout, `bun run --no-env-file preview` starts a local xterm.js development preview at the URL printed in your terminal. See [Browser terminal preview](CONTRIBUTING.md#browser-terminal-preview) for usage.

## License

[MIT](LICENSE).
