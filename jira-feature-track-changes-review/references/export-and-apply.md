# Export format and applying a review

## What "Copy Review Result" produces

Markdown built from the live page state (decisions are in localStorage, texts come from the DOM):

```markdown
# <title> — Reviewed Jira Update Instructions

Generated: <ISO time>
Summary: 29 review items · 16 accepted · 1 rejected · 12 pending

## How to apply
1. Apply ACCEPTED items only, using the exact "Proposed" text at the "Original"/"Anchor" location.
2. Leave REJECTED items exactly as the original Jira text.
3. Do not apply PENDING items; list them back to the user for a decision.
4. Reviewer replies override or refine the proposed text when they conflict.
5. Description items go to the Description field; Acceptance Criteria items go to the named AC field.
6. Preserve all other Jira content, Markdown, tables, links and mentions.
7. After updating, re-read each issue and report the exact changes applied per item id.

## PROJ-1 — <summary>
<url>

### 1. [ACCEPTED] <title>

- Item id: ord-status-lifecycle
- Field: Description | Acceptance Criteria (customfield_11038)
- Operation: replace | insertBefore | insertAfter | delete | comment | appendBlock
- Severity: missing
- Original: <deleted text, if any>
- Anchor: <context text, if any>
- Proposed: <inserted text; table rows joined with " | ">
- Rationale: …
- Evidence: Capability PROJ-9 (confirmed); Whiteboard … (inferred)
- Resolved: yes | no
- Reviewer replies: … | …

## Open decisions raised by the review
1. …
```

The export always lists every item, including PENDING ones, so nothing silently disappears between review and update.

## Applying an export to Jira (when the user asks for it)

Only after the user has reviewed the page and explicitly asks to update the cards:

1. Re-fetch each issue (`getJiraIssue`, `responseContentFormat: "markdown"`). If the description changed since the snapshot, stop and tell the user which items no longer match; do not merge blindly.
2. Build the new Description by applying ACCEPTED items in source order:
   - `replace`: substitute `Original` with `Proposed`.
   - `insertBefore` / `insertAfter`: insert `Proposed` next to `Anchor`.
   - `delete`: remove `Original`.
   - `appendBlock`: add the proposed rows to the anchor's table, or the proposed block after the anchor's block.
   - `comment`: no text change; act on the rationale only if a reviewer reply says how.
3. Apply reviewer replies when they refine or contradict the proposed text.
4. Build the AC field the same way from `acceptanceCriteria` items.
5. Show the user the final Description/AC diff per issue and get a go-ahead before writing.
6. Write with `editJiraIssue`: `fields: { "description": "<markdown>", "<acField>": "<markdown>" }`, `contentFormat: "markdown"`.
7. Re-read each issue and report, per item id, what was applied, what was skipped (REJECTED) and what still waits (PENDING + open decisions).
