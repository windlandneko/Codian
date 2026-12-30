# Codian

Open a Markdown board in `.codian/` to explore a project as a graph or a dependency matrix. Choose **Codian: Generate Board from Project** to group files by folder or **Codian: New Blank Board** to add files manually. Both commands default to the project root folder’s name in any language.

![Codian in VS Code showing the project graph and diagnostics](https://raw.githubusercontent.com/windlandneko/Codian/main/docs/vscode.png)

- Scroll to pan. Pinch or hold Ctrl or Cmd and scroll to zoom. Change `codian.canvas.mouseWheelAction` to `zoom` to reverse the default.
- Drag a title to move a card or module. Select it and drag an edge to resize.
- Press Ctrl+G or Cmd+G to group files into a card or cards into a module. Add Shift to ungroup a module.
- Right-click a source file and choose **Reveal in Codian** to locate it on a board.
- Use **Codian: Go to Module or Card** in the Command Palette to open a preview.
- Select a file, symbol or connection to inspect it in the Secondary Side Bar.
- Ctrl-click or Cmd-click a file or symbol to open its source beside the board.
- Use **Reopen Editor With… → Text Editor** to edit the Markdown directly.
- Save and undo changes with the usual editor shortcuts.

Analysis runs locally in trusted workspaces. Python analysis requires Python 3.10 or later. Built-in analysis covers Zig, C#, Kotlin, Swift, Lua, Dart, PHP and Ruby. [Coverage varies by language](https://github.com/windlandneko/Codian/blob/main/docs/analysis.md). Installed language extensions can provide definitions, references and call hierarchy.

[Board format](https://github.com/windlandneko/Codian/blob/main/skills/codian/references/board-format.en.md) · [中文](https://github.com/windlandneko/Codian/blob/main/README.zh-CN.md)
