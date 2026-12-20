# Changelog

## 1.1.0 — 2026-12-20

- Added full VS Code Language Server Protocol (LSP) client (`vscode-languageclient`) launching `keel lsp` over stdio.
- Added `Keel: Restart Language Server` command (`keel.restartLsp`), `keel.lsp.enabled`, and `keel.lsp.trace.server` settings.
- Added graceful missing-binary notification (keeps TextMate syntax highlighting active when `keel` is not on `PATH`).
- Added esbuild bundling, `.vsix` packaging scripts, live `keel lsp` JSON-RPC smoke test, and GitHub Actions CI/marketplace publishing workflow.
- Aligned extension publisher ID to `keellang` (`keellang.keel-lang`) for Visual Studio Marketplace and Open VSX.

## 1.0.0 — 2026-12-20

- Initial public release with Keel v1.0.0 TextMate grammar, language configuration, icon, and `keel.lsp.path` setting metadata.
