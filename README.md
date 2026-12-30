# Codian

[中文](https://github.com/windlandneko/Codian/blob/main/README.zh-CN.md)

Explore your codebase on a local, editable dependency graph. Group files and symbols into cards, trace the impact of a change, and keep architecture rules alongside the diagram in Markdown.

![Codian's own architecture, from source analysis and board layout to the interactive UI](https://raw.githubusercontent.com/windlandneko/Codian/main/docs/overview-map.svg)

[View this board](https://github.com/windlandneko/Codian/blob/main/.codian/Overview.md) · [Board format](https://github.com/windlandneko/Codian/blob/main/skills/codian/references/board-format.en.md) · [Diagnostics](https://github.com/windlandneko/Codian/blob/main/docs/analysis.md) · [Agent skill](https://github.com/windlandneko/Codian/blob/main/skills/codian/SKILL.md)

## Quick start

Install the Codian VSIX with **Extensions: Install from VSIX…** in desktop VS Code. Open a trusted project and select **Codian: Generate Board from Project** or **Codian: New Blank Board** in the Command Palette. To generate a board from the command line, use Node.js 24+ and run:

```sh
npx codian init
```

Both the extension and the CLI use the project root folder’s name by default. Double-click the resulting `.codian/<project-folder>.md` in Explorer. Use **Reopen Editor With…** to switch between Codian and the text editor. Select a file or symbol to inspect it in the Secondary Side Bar. The canvas follows the editor theme and language. Save with `⌘/Ctrl+S`.

Zig, C#, Kotlin, Swift, Lua, Dart, PHP and Ruby work without additional language extensions. [Analysis coverage](https://github.com/windlandneko/Codian/blob/main/docs/analysis.md) varies by language. VS Code language providers add navigation and reference lookup. The CLI also supports `pnpm dlx codian` and `-C <directory>`. Python analysis requires Python 3.10+ (`python3`).

## Trace a change

Which files could a change to `listen` in `ui/api.js` affect? Select the symbol on the canvas to see who uses it, or run this query from the root of the Codian repository:

```sh
npx codian impact 'ui/api.js#listen' --json
```

```json
{
  "ui/App.jsx": 1,
  "ui/inspector/index.js": 1,
  "ui/main.jsx": 1,
  "ui/summary.js": 1,
  "ui/useBoards.js": 1,
  "ui/add.js": 1,
  "vite.config.js": 2,
  "ui/Canvas.jsx": 2
}
```

Six files are one hop away and two are two hops away. Each appears once, at its shortest distance from the symbol.

![Two cards showing the dependency from smells.js to graph.js](https://raw.githubusercontent.com/windlandneko/Codian/main/docs/detail.png)

Here, `smells.js` uses the dependency index in `graph.js`. The number on the left of each file counts files that reference it. The number on the right counts files it references.

## Work with a board

A **card** holds files and symbols. A **module** groups cards. Dragging on the main board saves positions. Click ↗ on a card or module to explore it in a preview with its own layout. Dragging there is temporary. Content edits still update the board. Press `Esc` or click ← in the editor title bar to leave a preview. Use VS Code’s **Go Back** to return to another board.

| Action                    | How                                                                                                               |
| ------------------------- | ----------------------------------------------------------------------------------------------------------------- |
| Add files or folders      | Double-click empty space or press `Shift+A`                                                                       |
| Group                     | Press `⌘/Ctrl+G` to group files or symbols into a card, or cards into a module. `C` also creates a module.        |
| Ungroup                   | Select a module and press `⌘/Ctrl+Shift+G` to keep its cards in place.                                            |
| Move                      | Drag a title. Hold `Alt` to disable snapping. Shift-click to select multiple items and drag the selection border. |
| Resize                    | Select a card and drag either side. For a module, drag any edge or corner. Card height follows its content.       |
| Rename                    | Double-click a card or module title, or select it and press `F2`. Rename files in Explorer                        |
| Collapse or expand a card | Click the chevron to the left of the title                                                                        |
| Show symbols              | Click the file icon or double-click its row                                                                       |
| Read source               | Hold `⌘` or `Ctrl` and click a file or symbol                                                                     |
| Draw a connection         | Drag from a number on either side of a row, or press `A` to draw an arrow                                         |
| Pan                       | Scroll, hold Space and drag, or drag with the middle or right mouse button. Shift-scroll to pan horizontally.     |
| Zoom                      | Pinch or hold `⌘/Ctrl` and scroll. Use `Shift+1` to fit the board or `Shift+2` to fit the selection.              |
| Find files or boards      | Use Quick Open (`⌘/Ctrl+P`). Right-click a source file and select **Reveal in Codian** to locate it on a board.   |
| Find modules or cards     | Run **Codian: Go to Module or Card** from the Command Palette (`⌘/Ctrl+Shift+P`).                                 |
| Undo                      | `⌘/Ctrl+Z`                                                                                                        |

In VS Code settings, change `codian.canvas.mouseWheelAction` from `pan` to `zoom` to zoom with the scroll wheel.

In the dependency matrix, rows reference columns. Red dots below the diagonal mark backward dependencies.

Use **Copy prompt** to copy a short prompt about the current selection or view. **Copy Markdown** copies the entire board.

## Check architecture before and after a refactor

A card's [`rules` block](https://github.com/windlandneko/Codian/blob/main/skills/codian/references/board-format.en.md#architecture-rules) can restrict dependencies, define public interfaces, and specify who may write to state.

```sh
npx codian check Overview
npx codian diff --save
```

Run these commands from the Codian repository to check its English example board and save a baseline. `check` validates one board and fails if source analysis is incomplete. `diff --save` records a baseline across all boards, replacing any previous `.codian/baseline.json`. After editing your code, run:

```sh
npx codian diff
npx codian diff --check
```

For CI, `diff --check` exits with status 1 for new or worsening findings, including architecture violations, or if the comparison fails. Moving a finding to another line alone won't fail the check.

## Export a diagram

Run these examples from the Codian repository using the names on [the example board](https://github.com/windlandneko/Codian/blob/main/.codian/Overview.md). Repeat or combine `--group` and `--module` to export a subset. Codian lays it out separately and leaves the board unchanged.

```sh
npx codian render Overview --group Diagnostics --group Graph --dark -o detail.png
npx codian render Overview --module Canvas -o ui.svg
```

## CLI

Run `npx codian <command>` or `pnpm dlx codian <command>` in your project. The CLI follows the system locale. Use `--lang en` or `--lang zh` to override it, or set `CODIAN_LANG`. For `init`, `check`, and `render`, an omitted board name defaults to the project root folder’s name in any language. Pass the filename without `.md` to use a specific board. Relative output paths start at the directory where you run the command.

For Rust and C/C++, Codian uses local `rust-analyzer` and `clangd` when available. Use `--no-semantic` for faster scans or untrusted projects.

| Command                    | Purpose                                                                                    |
| -------------------------- | ------------------------------------------------------------------------------------------ |
| `scan [paths…]`            | Summarize files, dependencies, and findings. `--json` returns the full graph               |
| `impact file[#symbol]`     | Trace affected files. `--json` returns their distances                                     |
| `init [name]`              | Generate a board from directories and dependencies. `--force` overwrites an existing board |
| `check [name]`             | Check paths, coverage, and architecture rules. Supports `--json`                           |
| `render [name] -o map.png` | Export a board or selection as PNG or SVG. Use `--dark` for a dark background              |
| `diff --save`              | Save or replace the baseline                                                               |
| `diff`                     | Compare dependencies, findings, and rule violations. Supports `--json`                     |
| `diff --check`             | Report new or worsening findings. Supports `--json`                                        |
| `guide`                    | Print the board format reference                                                           |

## Development

- [analysis](https://github.com/windlandneko/Codian/tree/main/analysis) extracts references and diagnostics from source files.
- [board](https://github.com/windlandneko/Codian/tree/main/board) reads and writes Markdown, lays out cards, and routes connections.
- [ui](https://github.com/windlandneko/Codian/tree/main/ui) contains the canvas, matrix, and inspector.

```sh
git clone https://github.com/windlandneko/Codian.git
cd Codian
pnpm install
pnpm vsix
```

Install the platform-specific VSIX from `dist/`. For development, run `pnpm build` and then `code --extensionDevelopmentPath="$PWD" .`.

```sh
pnpm test
pnpm lint
pnpm build
```

## License

Codian is source-available under [MIT + No Capture 1.1](https://github.com/windlandneko/Codian/blob/main/LICENSE) (MITNC-1.1). See [third-party notices](https://github.com/windlandneko/Codian/blob/main/NOTICE).
