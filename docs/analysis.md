# Diagnostics and hotspots

[中文](analysis.zh-CN.md)

The sidebar score is the rounded percentage of non-test files with no diagnostics. Each file counts once. Hover to see the counts. If parsing fails, Codian omits the score. Baselines compare individual findings, and `scan --json` includes the raw metrics and locations.

Language shares use lines of source code. Hover over a segment for file and line counts. Diagnostic bars scale to the largest category. Expand a category and select a finding to locate its files on the board.

## Where to start

- **Cognitive complexity.** Codian scores branches, loops and exception handling by nesting depth. Nested functions have their own scores. A chain of logical ANDs counts once. Simple lookup patterns and branch-free traversals carry less weight. The metric draws on [Sonar's model](https://www.sonarsource.com/docs/CognitiveComplexity.pdf). For non-test functions scoring above 25, inspect the three lines that contribute most. A high score suggests code may be hard to read.
- **Refactoring hotspots.** Codian examines up to 300 recent non-merge commits. It skips commits touching more than 20 paths, additions, deletions, binary files and whitespace-only changes. Non-test files qualify after three edits if a function scores above 15. The sidebar ranks the top five by edit count times peak complexity, breaking ties by co-changes and direct references. Edits count against the whole file. Start reading at the highlighted function. This view requires Git history.
- **Unreachable files.** Codian follows references from known entry points and plausible dynamic targets. Check the root of each unreachable group first. Isolated files appear under unused files. Entry points include package declarations, HTML scripts, main guards and shebangs. Codian reads static [Knip entries](https://knip.dev/guides/configuring-project-files) and [workspace globs](https://knip.dev/features/monorepos-and-workspaces) from `package.json#knip`, `knip.json(c)` and their dotfiles. It skips packages or languages without reliable entry points. Check plugins, external launchers and dynamic imports before deleting code.

In `scan --json`, inspect `hotspots`, `recentCommits`, `files[].changes`, and the function fields `cognitive`, `nested` and `branches`. For reachability, check `entrySource`, `possibleEntry`, `dynamicImport` and `entryWarnings`.

## Coverage and limits

[The language registry](../analysis/languages.js) lists file types and capabilities. Boards can include files, directories and globs.

- **Dependency weights.** Each directed file pair counts distinct referenced declarations, or one for a load alone. Card weights sum file weights. State writes appear in the graph and architecture checks. A write alone does not count toward direct imports, reciprocal dependencies or cycles.
- **Tests.** Graphs, impact analysis and architecture checks include tests. Fan-in, shared-library detection and hotspots count distinct non-test callers. Dependency thresholds use the number of non-test files.
- **JavaScript and TypeScript.** Analysis covers JSX, TSX, Vue and Svelte. For cross-file writes, Codian traces arguments, destructuring, aliases and constructor fields to objects and instances. It follows assignments and explicit fields in standard `Object.assign` calls. Undeclared fields require a read in the owning file. Look for `via` and `readAt` in JSON. Dynamic keys, multiple origins and runtime injection can hide writes.
- **Delegation.** Default diagnostics skip public setters, fresh data initialization, callbacks installed for the owner to invoke, test writes and recognized delegation. Examples include collaborators created and retained by the owner, and synchronous or awaited helpers receiving the owner or a new record. Detached callbacks still get checked. Inspect `writeContext` for context. Board rules check all recorded writes.
- **Python.** Symbol tables distinguish local imports, outer bindings and comprehension variables. Explicit imports resolve namespace packages. Static `__all__` declarations preserve public members. Passing a whole module to other code can hide dynamic usage.
- **HTML and styles.** Codian matches classes and IDs against styles loaded on the same page. It follows HTML and raw markup inserted into the DOM, including via templates. The `asset` field identifies the source. CSS, SCSS and Less are supported. Use Knip entries for externally loaded stylesheets and scripts. Public stylesheets skip unused-selector checks.
- **External components.** Rolldown extracts referenced exports in memory without running package code. Static class names and external styles can explain local overrides. Check `styleSource` in JSON. Missing packages, runtime strings and custom transforms can hide references.
- **WGSL.** wgsl_reflect parses functions, types, globals, constants and overrides. Symbols retain entry stages and explicit resource bindings. Codian resolves references within a shader and across raw fragments explicitly joined in JS or TS through constants, concatenation or templates. Select an edge or inspect `composition` for the assembly site. Fragment references count toward board rules and stay out of import cycles. All conditional branches are retained. Runtime assembly and conflicting names can obscure references. Unused shader symbols are skipped.
- **Rust, C, C++, Java and Go.** Tree-sitter parses declarations and nested branches. Duplicate detection focuses on function bodies. Codian follows Rust file modules and explicit `crate`, `self` and `super` imports, Java type imports, and Go package members in modules declared by `go.mod`. It skips Go sources marked as generated. C and C++ use quoted includes relative to the source and relative `-I` directories from `compile_flags.txt`. Shared `.h` headers use the C++ grammar.
- **Zig and Lua.** A literal `@import` or `require` can link to a local file. Codian resolves direct calls through a top-level binding to a public Zig function or a function on a returned Lua table. Lua uses the project root and relative library paths from `.luarc.json`. Loads inside callbacks stay out of initialization cycles.
- **C#, Kotlin and PHP.** Codian matches explicit Kotlin imports and PHP `use` declarations to qualified symbols. For C#, it checks type positions against the current namespace and explicit `using` directives. Ambiguous targets are skipped.
- **Dart and Ruby.** Dart follows relative imports, exports, parts and local `package:` URIs declared by `pubspec.yaml`. Ruby resolves literal `require_relative` paths.
- **Swift.** Codian lists declarations and imported modules. It cannot resolve calls between files in the same module. Use a Swift language provider in VS Code to navigate those references.
- These relationships describe source dependencies. Macros, build options, wildcard imports and shadowed names can change what actually resolves. Codian skips unused and unreachable checks for these languages. Cargo directories declared in `source.*.directory` in the root Cargo config are excluded.
- **VS Code.** The extension scans saved files in a worker. It uses the editor’s language providers for symbol navigation, references and call hierarchy. These results depend on the workspace configuration and are separate from the project graph. Use `--no-semantic` to compare CLI baselines with the extension.
- **Optional CLI cross-file calls.** Codian uses local `rust-analyzer` (root `Cargo.toml` or `rust-project.json`) and `clangd` when available. It keeps only unique targets matching a scanned function or method. C/C++ calls link to declarations. Files with clangd errors are skipped for calls. Rust build scripts and procedural macros are disabled.
- If a server is missing, fails or exceeds 15 seconds, syntax results remain available. See `semantic` in `scan --json` for status, call counts and skipped files. For untrusted projects or consistent syntax-only baselines, use `--no-semantic` or `CODIAN_SEMANTIC=off`.
- **Other files.** Cython, Shell and Meson support file navigation, line counts and previews. JSON, JSONC, TOML, YAML, SVG and WebAssembly count as resources. References can reach them, but they contribute no source lines, language share, coverage or diagnostic denominator. WebAssembly shows metadata only.
- **Duplicate logic.** Matches need at least five lines on each side, excluding blank lines and standalone comments. Literals may differ. Python and JS/TS imports and tabular data rows are skipped. Simple constructors with literal arguments can look like data and hide logic on the same line.
- **Similar colors.** Comparisons stay within one CSS property, a set of style variables or a script declaration. Check intent before merging colors.
- **Change coupling.** Files that often change together may share an implicit dependency. See [the diagnostic rules](../analysis/smells.js) for Git filters and thresholds.

## Analysis cache

Codian caches Tree-sitter results per file in `.codian/cache/index.sqlite` (up to 32 MiB per project). Each scan resolves dependencies again. Delete `.codian/cache/` to clear it. If the cache is unavailable, analysis still runs.

## Baselines

Commit `.codian/baseline.json` to share a baseline. It groups dependencies and function scores by file and records diagnostics and board rule violations.
