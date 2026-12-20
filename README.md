# Keel Language Support for VS Code, Cursor & Open VSX Editors

TextMate syntax highlighting, bracket/comment configuration, and built-in Language Server (`keel lsp`) integration for [Keel](https://github.com/keellang/keel) (`.keel`).

## Install

- **Open VSX Registry (Cursor, Windsurf, VSCodium, etc.):** search for **Keel Language** (`keellang.keel-lang`)
- **VS Code / local `.vsix`:** download the `.vsix` from [GitHub Releases](https://github.com/keellang/keel-vscode/releases) or package locally:

```sh
npm ci
npm run package
code --install-extension keel-lang-1.1.0.vsix
# or for Cursor:
cursor --install-extension keel-lang-1.1.0.vsix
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

- `keel.lsp.enabled` (default `true`): Enable or disable the Keel Language Server.
- `keel.lsp.path` (default `"keel"`): Path to the `keel` executable launched as `keel lsp` (supports `${workspaceFolder}`).
- `keel.lsp.trace.server` (default `"off"`): Trace LSP JSON-RPC messages (`"off"`, `"messages"`, `"verbose"`).
- **Command Palette:** `Keel: Restart Language Server` (`keel.restartLsp`).

## Development & Publishing

```sh
npm ci
npm run typecheck
npm run build
KEEL_BIN=/path/to/keel npm run test:lsp
npm run package
```

To publish manually to Open VSX (requires `OVSX_PAT` and the `keellang` namespace):

```sh
npx ovsx publish keel-lang-1.1.0.vsix -p "$OVSX_PAT"
```

Pushing a `v*` tag (e.g. `v1.1.0`) also runs `.github/workflows/ci-publish.yml`, which builds the `.vsix`, attaches it to a GitHub Release, and publishes to Open VSX when the `OVSX_PAT` repository secret is configured.

## License

MIT — see [LICENSE](LICENSE).
