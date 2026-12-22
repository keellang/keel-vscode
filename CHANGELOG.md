# Changelog

## 1.2.0 — 2026-12-22

- Added platform-aware native debugger support (`type: "keel"` and `keel` breakpoints) for macOS, Linux, and Windows, compiling `keel.toml` projects or standalone `.keel` files with `-g` and launching via CodeLLDB, `lldb-dap`, GDB DAP, `cppdbg`, or `cppvsdbg`.
- Added `keel.debug.*` configuration settings (`backend`, `keelPath`, `lldbDapPath`, `gdbPath`, `buildOutputDir`, `stopOnEntry`) and debugger unit tests (`npm run test:debug`).
- Added standalone `keel-lsp` support (`keel.lsp.mode`, `keel.lsp.args`) with automatic fallback to bundled `keel lsp`, and decoupled compiler discovery (`keel.compiler.path`) so standalone `keel-lsp` paths are never passed to native debugger builds.
- Added automated Open VSX and GitHub Release publishing when new versions are merged to `main`.

## 1.1.0 — 2026-12-20

- Added full VS Code Language Server Protocol (LSP) client (`vscode-languageclient`) launching `keel lsp` over stdio.
- Added `Keel: Restart Language Server` command (`keel.restartLsp`), `keel.lsp.enabled`, and `keel.lsp.trace.server` settings.
- Added graceful missing-binary notification (keeps TextMate syntax highlighting active when `keel` is not on `PATH`).
- Added esbuild bundling, `.vsix` packaging scripts, live `keel lsp` JSON-RPC smoke test, and GitHub Actions CI/marketplace publishing workflow.
- Aligned extension publisher ID to `keellang` (`keellang.keel-lang`) for Open VSX Registry.

## 1.0.0 — 2026-12-20

- Initial public release with Keel v1.0.0 TextMate grammar, language configuration, icon, and `keel.lsp.path` setting metadata.
