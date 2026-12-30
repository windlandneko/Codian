# Codian

How the CLI and VS Code share a dependency graph

# Entry points {purple}

## Command line {purple @20,166 w330}

- cli.js
- render.js
- store.js

## Editor extension {purple @20,355 w330}

- extension/{index,inspector,language,webview}.js
- extension/scan.js
- ui/api.js

# Parsing {green}

## Scanners {green @500,166 w330}

- analysis/{index,entries,languages,markup,styles}.js

## Languages {green @500,380 w330}

- analysis/{scripts,ownership,wgsl,syntax,cache,imports,semantic}.js
- analysis/python.py
- analysis/loaders.py

# Code intelligence {orange}

## Diagnostics {orange @980,166 w330}

- analysis/smells.js
- analysis/reachability.js
- analysis/clones.js
- analysis/history.js
- analysis/colors.js

## Graph {orange @980,380 w330}

- board/{graph,baseline}.js
- board/cycles.js
- board/rules.js
- board/claim.js
- board/project.js

# Workspace {blue}

## App {blue @20,745 w330}

- ui/{main,App}.jsx
- ui/{useBoards,useWorkspace}.js

## Inspector {blue @20,960 w330}

- ui/summary.js
- ui/inspector/*.js

# Canvas {cyan}

## Editing {cyan @500,745 w330}

- ui/Canvas.jsx
- ui/{drawing,editing,useCamera,usePointer}.js

## Rendering {cyan @500,960 w330}

- ui/scene/{Scene,Block,Row,Shape,links}.jsx

# Board {yellow}

## Markdown {yellow @980,745 w330}

- board/{format,edit,draft,report}.js

## Layout {yellow @980,960 w330}

- board/{layout,cards,compose,ribbons,routes}.js
