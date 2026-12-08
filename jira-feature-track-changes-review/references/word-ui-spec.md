# Word Track Changes UI: spec and known pitfalls

Read this only when changing `assets/client.js` or `assets/styles.css`. The build inlines both files; keep them as standalone files (never generate client JS inside a JS template string — escape sequences such as `\n` get expanded into real newlines and break the script).

## Visual spec

| Element | Spec |
|---|---|
| Canvas | Grey desk, white page 816 px wide with 76 px side margins and a soft shadow; balloon rail 330 px to the right. |
| Ribbon | Sticky: title bar, one tab per Feature, Previous/Next, Display for Review (All Markup / Original / No Markup), progress, Copy Review Result, Review Pane. |
| Insertion | Author colour, underline, **no background**. |
| Deletion | Author colour, strikethrough, **no background**. Author's own Jira strikethrough (`~~`) stays black. |
| Anchor-only (`comment`, `appendBlock`) | Dotted underline in author colour. |
| Change bar | 2 px author-coloured bar in the left page margin next to each changed block; hidden once every change in the block is decided. |
| Balloon | White card, author-coloured left border. **Compact by default** (2-line title, severity tag, Accept/Reject, Details hint) to prevent vertical drift; clicking the card or its text anchor expands full header, rationale, compact clickable evidence chips (hover for full label), thread and Reply. Toolbar `Expand All` toggles all cards open. |
| Connector | Dotted line along the anchor's last line to the page margin, then a solid line to the balloon. Inactive connectors are dimmed (`opacity: .22`) and the active/hovered connector highlights on top. |
| Anchor alignment | When a balloon is active, layout centers it at its text anchor and pushes earlier balloons up / later balloons down so the active comment stays next to its text. |
| Inserted table rows | Real `<tr>` rows in the original table, every cell an insertion. |

## Behaviour spec

- Accept/Reject change the text immediately, per change id (never per block); clicking again undoes the decision.
- Original hides all insertions and balloons; No Markup shows the result of accepting everything.
- Previous/Next walk balloons in document order, scroll the anchor to the centre and highlight the balloon.
- Review Pane: open decisions + a log of decided/resolved/replied items. It is a side panel, not a tab.
- Everything persists in localStorage under `storageKey`.

## Pitfalls already hit (and their root causes)

| Symptom | Root cause | Rule |
|---|---|---|
| Review items silently missing | Only paragraphs were rendered as anchors; list/table/heading matches and Markdown-mismatched matches were skipped. | Anchor at leaf level (paragraph, list item, cell, heading); fail the build on any unmatched/ambiguous item; assert cards == items. |
| `&amp;lt;ins&gt;` visible | Generated `<ins>/<del>` were escaped a second time. | Escape source text once; render Markdown per segment between anchors. |
| `INVOICE<em>CORRECTION</em>` | Naive `_…_` italic regex hit identifiers. | Protect code spans and mentions first; italic only at word boundaries. |
| Raw `<custom data-type="mention">` | Jira mention markup not handled. | Render mentions as a chip. |
| Several findings in one balloon | Comments grouped per paragraph. | One item = one anchor = one balloon. |
| Paragraph split into rows to align balloons | Grid layout used for alignment. | Keep the text flow intact; position balloons absolutely and re-flow them. |
| Accept on one change affected another | Status class put on the paragraph block. | Put status classes on the nodes with that `data-change-id`. |
| Balloons jump to the top after Accept | Connector anchored to a now-hidden `<del>` (zero rect). | Anchor to the first visible node with client rects. |
| Reply box hidden under next balloon | Height change of a balloon did not re-flow the rail; later, re-flow ran only in animation frames that the browser defers for background pages. | Re-flow synchronously on toggle/decision/tab/mode; keep ResizeObserver + rAF only for passive resizes. |
| Connectors crossing the text diagonally | Line drawn from mid-paragraph straight to the balloon. | Dotted horizontal guide to the page margin, diagonal only in the gutter. |
| Copy fails on `file://` | Clipboard API permission. | Fall back to a hidden textarea + `execCommand('copy')`. |
| Source data lost between turns | Jira JSON lived only in a temp tool-output file. | Persist snapshots in the work directory. |
