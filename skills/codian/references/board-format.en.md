# Board format

Save each board as `.codian/<name>.md` in the project root. Commands use the filename without the extension. If you omit the name, Codian uses the project root folder’s name in any language. The title can differ from the filename.

## Example

This board follows how Codian saves edits.

```md
# Board sync

## Browser {blue}

- ui/api.js
- ui/useBoards.js — Sync and undo
- -> VS Code extension : Editor messages {dashed}

## VS Code extension {green}

- extension/index.js
- store.js

### Related symbols

- analysis/index.js#analyze
```

## Structure

| Syntax            | Meaning                                                                        |
| ----------------- | ------------------------------------------------------------------------------ |
| `# Title`         | The first heading names the board. Each later heading starts a module.         |
| `## Card`         | Start a card. An empty card can represent an external system.                  |
| `### Section`     | Add a section inside a card.                                                   |
| `- path — note`   | Include a file, folder or glob with an optional note.                          |
| `- path#symbol`   | Include one declaration, such as a function, class or style.                   |
| `- !path`         | Exclude matches from this card.                                                |
| `- A -> B : note` | Link cards, paths, symbols or sketch IDs. Omit A to start at the current card. |
| `---`             | Start a new row of cards or modules in document order.                         |

Paragraphs below headings become notes. Plain list items can describe planned features. A manual link in the same direction as an existing dependency adds its note to that dependency.

Cards with the same title can have distinct IDs. For example, `## Entry {id="Entry·2"}` displays “Entry” and accepts links such as `- -> Entry·2`. Codian saves the ID when it differs from the title. List each symbol separately only once.

Paths are relative to the project root. Use `ui`, `ui/`, `ui/*.js`, `ui/**` or `ui/{App,Canvas}.jsx`. Each file belongs to one card. Exact paths take priority over patterns, then more specific patterns win. Removing a file from a card leaves its source untouched. Another card may still include it through a pattern.

## Architecture rules

Add a `rules` block to a card or paste JSON into **Architecture rules** in the right sidebar.

````md
# Routing

## Canvas

```rules
{"depends": ["Layout"], "forbidReach": ["Routes"]}
```

- ui/Canvas.jsx

## Layout

```rules
{
  "public": ["board/compose.js#compose", "board/compose.js#attach"],
  "writers": [{"target": "board/compose.js", "allow": []}]
}
```

- board/compose.js

## Routes

- board/routes.js
````

In Codian, `codian check Routing --json` reports the indirect dependency from Canvas to Routes through Layout.

- `depends` lists allowed direct dependencies by card name. An empty list prohibits all direct references to other cards, including type references and tracked writes.
- `forbidReach` prohibits direct and indirect dependencies. Codian reports a shortest path per card pair. Intermediate files may be outside the board. Imports inside functions and statically resolved lazy imports count. Type references, styles, path strings and writes do not extend a path.
- `public` lists files or `path#symbol` declarations other cards may use. A file includes its declarations and a class includes its members. Explicit JS/TS and Python imports can use re-exports through a public file. An empty list makes the card private.
- `writers` belongs on the card that owns the state. Set `target` to a declaration ID or file path. Optional `property` restricts the rule to one static key. `allow` lists cards allowed to write. Use an empty list to block external writes. All matching rules apply. Write permission does not grant access to a private interface.

Except for `forbidReach` paths, rules apply to cross-card references with both ends on the board. Use unique card names. Renaming or deleting a card updates rule lists. Inspect `refs` in `scan --json` for `to` and `property`.

## Layout and appearance

Codian arranges cards by dependency unless you specify positions. Combine attributes at the end of a heading, as in `## Browser {blue @120,40 w300 fold}`.

- Set a parent board with `# Routing {parent="Overview"}`. Set `board="Routing"` on a module or card to open that board with ↗. Otherwise ↗ opens a preview.
- Choose `gray red orange yellow green cyan blue purple`.
- On modules, `pad=0,40,20,0` adds space above, to the right, below and to the left of the cards, in that order.
- Use `@x,y` for position and `w300` for width.
- Use `fold` to collapse a card, `open` to expand a file, `dashed` for dashed links and `fill` for filled shapes.

## Sketches

Add one shape per line in a final `sketch` block. Supported shapes are `rect ellipse text arrow line pen`. Keep the IDs used by links.

```sketch
rect #canvas 40,320 200x80 red fill "Canvas"
```
