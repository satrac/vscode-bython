# vscode-bython

VS Code extension for Bython brace-syntax Python `.by` files:

- Registers the `Bython` language for `*.by`.
- Provides syntax highlighting (TextMate grammar adapted from the built-in
  Python grammar) and brace-aware language configuration.
- Runs an LSP client for the **Bython LSP proxy** in
  `~/shared/dev/bython-lsp/bython_lsp.py`, which drives
  `basedpyright-langserver` so diagnostics, completion, hover, definitions,
  references, symbols, rename, semantic tokens, etc. work in `.by` files and
  across mixed `.by`/`.py` projects.
- Contributes a `bython` debug type backed by debugpy for `.by` files:
  breakpoints, stepping, stack traces, variables, watch, and evaluate work
  against `.by` line numbers. The generic runner and debug adapter wrapper live
  in `~/shared/dev/bython-lsp`.

## Settings

| Setting | Default | Purpose |
| --- | --- | --- |
| `bython.lsp.enabled` | `true` | Enable/disable the basedpyright LSP proxy |
| `bython.lsp.pythonPath` | `python3` | Python used for LSP proxy/debug adapter |
| `bython.lsp.serverScript` | `~/shared/dev/bython-lsp/bython_lsp.py` | Proxy entry script |
| `bython.lsp.basedpyrightPath` | `""` (auto-detect) | Path to `basedpyright-langserver` |
| `bython.lsp.includePython` | `false` | Also serve ordinary `.py` files through the proxy (disable Pylance for the workspace) |

`bython_run.py` and `bython_debug_adapter.py` are resolved next to
`serverScript`, so moving the LSP project only requires updating that setting.

## Diagnostics and type-checking mode

The extension supplies basedpyright defaults for `.by` files:

- `diagnosticMode: "openFilesOnly"`
- `typeCheckingMode: "standard"`
- `disableTaggedHints: true`

These are important because basedpyright's own default is
`typeCheckingMode: "recommended"`, which is noticeably stricter than Pylance's
default and can flood lightly typed code with `reportUnknown*`, missing
annotation, and `reportImplicitOverride` warnings.

Standard VS Code settings override the proxy defaults, for example in
`settings.json`:

```json
{
  "basedpyright.analysis.typeCheckingMode": "basic"
}
```

Project config files (`pyrightconfig.json` or `pyproject.toml`) also apply as
usual. Use **Bython: Restart Language Server** or reload the window after
changing settings.

If you prefer `recommended` or `strict` mode, the sample
`samples/shapes/geometry.by` shows the two patterns that keep it quiet:

- Type containers explicitly instead of mixing value shapes, e.g.
  `DEFAULTS: dict[str, tuple[float, ...]] = {"circle": (2.0,), "rect": (3.0, 4.0)}`
  rather than `{"circle": 2.0, "rect": (3.0, 4.0)}`; otherwise basedpyright
  infers `float | tuple[float, float]` and cannot narrow by dictionary key
  when unpacking `width, height = value`.
- Annotate parameters/return types and mark overridden subclass methods with
  `@override` (`typing.override`, Python 3.12+) to silence
  `reportImplicitOverride`; `geometry.by` already does this.

## Commands

- **Bython: Restart Language Server**
- **Bython: Debug Current File**
- Debug launch config type **Bython (debugpy)** (`"type": "bython"`); a default
  `Debug Bython File` launch configuration is provided through
  `contributes.debuggers`. You can also set `"program": "${file}"` in
  `launch.json`.

For debugging, install debugpy in the selected Python or have the VS Code
`ms-python.debugpy` extension installed; `bython_debug_adapter.py` falls back
to its bundled debugpy.

## Install locally

From the extension source directory:

```bash
cd ~/shared/dev/vscode-bython
npm install
mkdir -p ~/.vscode/extensions/justaperlhacker.bython-0.2.0
cp -a package.json package-lock.json extension.js language-configuration.json \
  syntaxes node_modules README.md THIRD_PARTY_NOTICES.md \
  ~/.vscode/extensions/justaperlhacker.bython-0.2.0/
```

Then reload VS Code (`Developer: Reload Window`). Open a `.by` file and check
the status bar language mode shows `Bython`. The LSP proxy requires
`basedpyright-langserver`; install basedpyright in Python/uv or point
`bython.lsp.basedpyrightPath` at it.

The extension does not require Pylance for `.by` files. By default ordinary
`.py` files continue to use whatever Python language server you configure. To
use the proxy/basedpyright for both `.py` and `.by` in a workspace — so mixed
projects resolve `.by` imports without hand-written `.pyi` stubs — set:

```json
{
  "bython.lsp.includePython": true,
  "python.languageServer": "None"
}
```

Disabling Pylance (or disabling the Pylance extension for that workspace)
avoids duplicate Python diagnostics while the proxy serves both languages.

## Files

- `package.json` — manifest, language/grammar/config/debug/command contributions
- `extension.js` — language client + debug adapter/config provider
- `language-configuration.json` — comments, brackets, indentation, folding
- `syntaxes/bython.tmLanguage.json` — Bython TextMate grammar
- `THIRD_PARTY_NOTICES.md` — attribution for the adapted grammar
