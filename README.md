# Keel Language Support for VS Code & Cursor

TextMate syntax highlighting, bracket/comment configuration, and built-in Language Server (`keel lsp` / `keel --lsp`) integration for [Keel](https://github.com/phillui-37/keel-lang) (`.keel`).

## Local Install

### VS Code

```sh
ln -s "$(pwd)" "$HOME/.vscode/extensions/keel-lang"
```

### Cursor

```sh
ln -s "$(pwd)" "$HOME/.cursor/extensions/keel-lang"
```

Reload the editor window (`Developer: Reload Window`) and open any `.keel` file.

## Language Server (`keel lsp`)

Keel ships a built-in JSON-RPC 2.0 Language Server backed by incremental two-tier signature caching. Start it over stdio with:

```sh
keel lsp
# or legacy flag:
keel --lsp
```

Supported LSP capabilities:
- Full document sync (`didOpen`, `didChange`, `didSave`, `didClose`)
- Live `publishDiagnostics` with primary spans and multi-span `relatedInformation`
- `textDocument/hover` (inferred expression types and declaration signatures)
- `textDocument/definition` (top-level declarations, methods, fields, enum cases, parameters, local functions, `let` bindings, and workspace dependencies)
- `textDocument/documentSymbol` (hierarchical symbol outline)
- `textDocument/completion` (in-scope bindings, dot-triggered members, prelude types/functions, and keywords)

### Configuration

- `keel.lsp.path` (default `"keel"`): Path to the `keel` executable launched with `--lsp`.

## Compiler Inspection

```sh
keel --dump-ir --file path/to/file.keel
keel --dump-llvm --file path/to/file.keel
```

## License

MIT — see [LICENSE](LICENSE).
