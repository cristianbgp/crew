# crew terminal integration

Each configured service owns a Bun PTY. Its xterm.js headless terminal interprets output, tracks cursor state and retains up to 10,000 scrollback lines while the service is hidden. The selected pane paints the visible cells into TUI SDK. The process manager keeps a separate, bounded 1 MiB circular history for search and export. Search decodes the last 5,000 plain-text lines per service.

crew uses the SDK’s cell renderer and key decoder directly. The host handles raw input, resize, native appearance reports, terminal restoration and signals. This lets the process manager retain its five-second shutdown window. Keep the SDK version pinned and rerun the terminal checks when changing these experimental APIs.

The optional [browser preview](../CONTRIBUTING.md#browser-terminal-preview) uses a browser xterm instance as the outer terminal around the actual CLI. The preview tests cover loopback access, WebSocket input and output, resizing, normal exit and cleanup on disconnect.

## Checks

- `bun run check` runs the source suite, including the TUI SDK views, real PTYs, OSC 52 capture, configuration recovery and raw keyboard and mouse protocol checks.
- `bun run test:terminal` drives the CLI in a kernel PTY with a separate xterm observer. It checks interactive input under load, dialogs, appearance, small layouts, service cleanup and terminal restoration.
- `bun run test:soak` measures 12 streaming services for a minute by default. `bun run test:rollover` keeps a result paused while live output replaces the entire retained history.
- The [release checks](verification.md) test a standalone executable and install the staged npm packages in isolated directories.

The automated clipboard checks leave the real clipboard alone. Test native copy and paste, forwarded shortcuts, remote sessions, alternate-screen programs and explicit URL opening in your target terminal. Cross-compilation alone cannot verify platform behavior.
