# Keel Language Support for VS Code, Cursor & Open VSX Editors

TextMate syntax highlighting, bracket/comment configuration, built-in Language Server (`keel lsp`), and platform-aware native debugger integration for [Keel](https://github.com/keellang/keel) (`.keel`).

## Install

- **Open VSX Registry (Cursor, Windsurf, VSCodium, etc.):** search for **Keel Language** (`keellang.keel-lang`)
- **VS Code / local `.vsix`:** download the `.vsix` from [GitHub Releases](https://github.com/keellang/keel-vscode/releases) or package locally:

```sh
npm ci
npm run package
code --install-extension keel-lang-1.2.0.vsix
# or for Cursor:
cursor --install-extension keel-lang-1.2.0.vsix
```

## Language Server (`keel lsp`)

This extension automatically launches `keel lsp` over stdio when you open a `.keel` file or a workspace containing `keel.toml`.

Supported LSP capabilities:
- Full document sync (`didOpen`, `didChange`, `didSave`, `didClose`)
- Live `publishDiagnostics` with primary spans and multi-span `relatedInformation`
- `textDocument/hover` (inferred expression types and declaration signatures)
- `textDocument/definition` (top-level declarations, methods, fields, enum cases, parameters, local functions, `let` bindings, and workspace dependencies)
- `textDocument/documentSymbol` (hierarchical symbol outline)
- `textDocument/completion` (in-scope bindings, dot-triggered members, prelude types/functions, and keywords)

If `keel` is not yet installed on your `PATH`, syntax highlighting remains active and the extension prompts you to configure `keel.lsp.path` or download Keel from [GitHub Releases](https://github.com/keellang/keel/releases).

### Settings & Commands

- `keel.compiler.path` (default `""`): Path to the `keel` compiler executable used for native debug builds and bundled `keel lsp` fallback (supports `${workspaceFolder}`).
- `keel.lsp.enabled` (default `true`): Enable or disable the Keel Language Server.
- `keel.lsp.mode` (default `"auto"`): Launch mode — `"auto"` prefers standalone `keel-lsp` (or infers from `keel.lsp.path`) and falls back to `keel lsp`; `"standalone"` runs `keel-lsp` directly without a `lsp` subcommand; `"keel-cli"` runs `<keel> lsp`.
- `keel.lsp.path` (default `""`): Path to the Language Server executable (`keel-lsp` or `keel`; leave empty for auto-detection, supports `${workspaceFolder}`).
- `keel.lsp.args` (default `[]`): Optional extra arguments passed to standalone `keel-lsp` (leave empty for bundled `keel lsp`).
- `keel.lsp.trace.server` (default `"off"`): Trace LSP JSON-RPC messages (`"off"`, `"messages"`, `"verbose"`).
- **Command Palette:** `Keel: Restart Language Server` (`keel.restartLsp`).

## Native Debugging

Phase 1 provides native debugging for `keel.toml` projects (`keel build -g`) and standalone `.keel` files (`keel --emit-native ... -g --file ...`). WASM debugging is tracked separately.

Set breakpoints in `.keel` files and press **F5**, or add a `launch.json` configuration:

```json
{
  "type": "keel",
  "request": "launch",
  "name": "Debug Keel",
  "target": "auto",
  "program": "${file}",
  "args": [],
  "cwd": "${workspaceFolder}",
  "env": {},
  "backend": "auto",
  "stopOnEntry": false
}
```

- `target`: `"auto"` (detect enclosing `keel.toml`, otherwise build standalone `.keel` file), `"project"` (require `keel.toml`), or `"file"` (force standalone `.keel` file).
- `backend`: `"auto"`, `"codelldb"`, `"lldb-dap"`, `"gdb"`, `"cppdbg"`, or `"cppvsdbg"`.
- Settings: `keel.debug.backend`, `keel.debug.keelPath` (falls back to `keel.lsp.path`), `keel.debug.lldbDapPath`, `keel.debug.gdbPath`, `keel.debug.buildOutputDir`, and `keel.debug.stopOnEntry`.

### Platform Setup

- **macOS (`arm64` / `x86_64`):** `keel ... -g` runs `dsymutil` to produce a sibling `.dSYM` bundle automatically. Install [CodeLLDB](https://open-vsx.org/extension/vadimcn/vscode-lldb) (`vadimcn.vscode-lldb`) or ensure `lldb-dap` is available via Xcode Command Line Tools (`xcrun -f lldb-dap`) or Homebrew LLVM (`brew install llvm`).
- **Linux (`x86_64` / `arm64`):** `keel ... -g` produces ELF binaries with DWARF 4 debug info. Install CodeLLDB, `lldb-dap` (LLVM), GDB 14+ (`gdb -i=dap`), or Microsoft C/C++ (`ms-vscode.cpptools`) with GDB (`cppdbg`).
- **Windows (`x86_64`):** Outputs `.exe` automatically. Because `keel -g` emits DWARF 4 debug metadata, prefer CodeLLDB, LLVM `lldb-dap.exe`, or GDB (`gdb` DAP / `cppdbg`). `cppvsdbg` expects PDB/CodeView symbols and will show a warning if used.

## Development & Publishing

```sh
npm ci
npm run typecheck
npm test
npm run build
KEEL_BIN=/path/to/keel npm run test:lsp
# or for standalone keel-lsp:
KEEL_LSP_BIN=/path/to/keel-lsp npm run test:lsp
npm run package
```

To publish manually to Open VSX (requires `OVSX_PAT` and the `keellang` namespace):

```sh
npx ovsx publish keel-lang-1.2.0.vsix -p "$OVSX_PAT"
```

Merging a commit to `main` with a new `package.json` `version` (or pushing a matching `v*` tag / running `workflow_dispatch`) runs `.github/workflows/ci-publish.yml`, which verifies the extension, checks Open VSX for that version, publishes the `.vsix` to Open VSX when `OVSX_PAT` is configured, and creates the matching `v<version>` GitHub Release. Pushes to `main` whose version is already published on Open VSX skip publishing cleanly.

## License

MIT — see [LICENSE](LICENSE).
