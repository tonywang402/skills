---
name: jira-feature-track-changes-review
description: >-
  Compare Jira Feature/Story cards with a source of truth (Confluence whiteboard or page, parent
  Capability/Epic, mock-ups, decision comments), find where the description or Acceptance Criteria
  conflict, miss things or decide too early, and present it as an offline Microsoft Word "Track
  Changes" HTML page: the full original Jira text with inline insertions/deletions, change bars and
  anchored comment balloons with Accept/Reject, Reply, Resolve, display modes and a "Copy Review
  Result" export an Agent can use to update the cards. Use it whenever the user wants Jira cards
  checked against a board, page, PRD or Capability, wants gaps in feature content or AC listed or
  shown as redlines/修订/校对视图, or says e.g. '检查 jira card 和 board 的差异', '对比 feature 描述和 AC
  有哪些遗漏', '用 Word 修订模式展示 Jira 改动', 'redline this story against the spec'. Also use it to
  apply an exported review back to Jira. Not for git code review, writing new tickets from scratch,
  or plain Jira searches.
compatibility: >-
  Requires Node.js 18+ (standard library only) and an Atlassian MCP server (Jira + Confluence read;
  Jira edit only when applying a review). A browser tool or Playwright is needed for the browser checks.
metadata:
  version: "1.0"
---

# Jira Feature Track Changes Review

Turn "does this Jira card match the source of truth?" into a page the user can review like a Word document, then hand the decisions to an Agent to update the cards.

Scripts do the mechanical work; you do the analysis:

| Step | Owner |
|---|---|
| Read sources, decide what differs and why, write proposed wording | you |
| Jira JSON → snapshot (finds the AC custom field) | `scripts/snapshot_from_jira_json.js` |
| Snapshot + review config → Word-style HTML, coverage assertion | `scripts/build_review.js` |
| Static validation (script syntax, coverage, escaping, nesting) | `scripts/validate_review.js` |

Run each script with `--help` for options. Do not edit `assets/client.js` or `assets/styles.css` unless the user asks for UI changes; if you do, read `references/word-ui-spec.md` first.

## Principles (and why)

1. **Show the original card in full, then redline it.** Reviewers judge a change in context; a summary hides what was left unchanged and makes omissions invisible.
2. **Evidence over memory.** Every finding cites a source and a confidence (`confirmed` / `inferred` / `open`). Whiteboards expose only a search excerpt through the API, so facts taken only from them are `inferred`; look for a page, Capability or comment that states them explicitly. Capability comments often carry the latest decisions.
3. **TBD stays TBD.** When the source leaves a point open, propose moving it to Open Questions rather than writing a decision into the card.
4. **One finding = one anchor = one balloon = one decision.** Bundled findings cannot be accepted or rejected independently, and the export would lose them.
5. **No silent drops.** The build fails on any unmatched, ambiguous or Markdown-splitting `match`, and asserts one balloon per item. Fix the config; never weaken the check.
6. **Nothing is written to Jira during the review.** The page collects decisions; updating Jira is a separate, explicit step.

## Workflow

Copy this checklist and tick it off:

```
- [ ] 1. Collect sources and snapshots
- [ ] 2. Analyse differences
- [ ] 3. Write review-config.json
- [ ] 4. Build + validate
- [ ] 5. Browser checks
- [ ] 6. Deliver
- [ ] 7. (On request) Apply the exported review to Jira
```

Work in a scratch directory outside any repository (e.g. the session files folder): `jira-snapshots/`, `review-config.json`, the HTML.

### 1. Collect sources and snapshots

- Source of truth: follow the table in `references/diff-analysis.md` (whiteboard via CQL `id = <id>`, pages via `getConfluencePage` markdown, parent Capability incl. comments, linked mock-ups).
- Each Jira card: `getJiraIssue` with `fields: ["*all"]`, `expand: "names"`, `responseContentFormat: "markdown"`. Large results are saved to a temp file; convert it right away, because temp files do not survive:

```bash
node <skill>/scripts/snapshot_from_jira_json.js <saved-issue.json> --out jira-snapshots --site https://<site>.atlassian.net
```

Check the reported AC field and value. Pass `--ac-field customfield_x` if detection picked the wrong field.

### 2. Analyse differences

Read `references/diff-analysis.md` and walk its 12 dimensions over every section of each card, including the AC field. If several cards are in scope, diff their descriptions against each other: copied text usually means unclear ownership. Collect blocking questions as `openDecisions`.

### 3. Write the review config

Start from `assets/review-config.template.json`; the full schema, operations and `match` rules are in `references/review-item-schema.md`. The two rules that cause most build failures:

- copy `match` from the snapshot's Markdown (keep `**`, backticks, `~~`, mention tags), within one paragraph / list item / table cell / heading;
- make it unique, or set `occurrence`.

Use `appendBlock` with `|`-lines to add rows to an existing table (dependencies, risks, open questions). Give the AC field its own item(s) with concrete Given/When/Then proposals.

### 4. Build and validate

```bash
node <skill>/scripts/build_review.js --config review-config.json --out <name>-track-changes.html
node <skill>/scripts/validate_review.js <name>-track-changes.html
```

`build_review` prints `Coverage OK — N/N`. On failure it lists every bad item with the source text to copy; fix and rebuild.

### 5. Browser checks

Open the HTML in the integrated browser and run the snippets in `references/browser-checks.md`: anchors/overlap per tab, bulk Accept/Reject, Reply re-flow, display modes and export item count. Look at one screenshot of a changed paragraph and of a table with inserted rows.

### 6. Deliver

Open the page for the user and register it as an artifact. In your reply, keep it short:
- what was compared (sources, cards) and counts per severity;
- the open decisions that block an update;
- how to use the page: Accept/Reject per balloon, Reply/Resolve, Original/No Markup, **Copy Review Result** to hand the decisions to an Agent.

When the user asks for UI changes or reports a bug in the page, find the root cause before patching, and verify in the browser.

### 7. Apply an exported review (only when asked)

Follow `references/export-and-apply.md`: re-fetch, stop on drift, apply ACCEPTED items only, honour replies, leave REJECTED text, report PENDING items and open decisions back, show the final diff before `editJiraIssue`, then re-read and report per item id.
