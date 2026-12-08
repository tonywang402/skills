# Diff analysis: source of truth vs. Jira card

Use this when comparing a Jira Feature/Story against a whiteboard, Confluence page, Capability/Epic or other source of truth.

## 1. Collect evidence before judging

| Source type | How to read it (Atlassian MCP) | Watch out |
|---|---|---|
| Confluence whiteboard | `searchConfluenceUsingCql` with `id = <whiteboardId>`; the `excerpt` is the only text the API exposes. Then search distinctive phrases from the excerpt to find linked pages and issues. | The full board is not readable. Mark facts taken only from it as `inferred` and look for a page/issue that states them explicitly. |
| Confluence page | `getConfluencePage` with `contentFormat: "markdown"`. | Check `version.createdAt`; prefer the newest page when two pages disagree, and say so. |
| Jira Capability/Epic/parent | `getJiraIssue` with fields incl. `description`, `comment`, `issuelinks`, `parent`. | **Comments often hold the latest decisions** (e.g. "consume the CESAR event instead of the SIM event"). |
| Target Jira card | `getJiraIssue` with `fields: ["*all"]`, `expand: "names"`, `responseContentFormat: "markdown"`, then `scripts/snapshot_from_jira_json.js`. | The AC usually lives in a custom field; the placeholder may be an emoji or empty. Check `(migrated)` variants. |

Paste a URL hostname (e.g. `site.atlassian.net`) as `cloudId`. If a URL does not resolve through search, query the id directly with CQL.

Keep a short evidence ledger (source id → label, URL, what it states, confidence). It becomes `sources` and each item's `evidence`.

## 2. Compare along these dimensions

Walk each dimension against every section of the card (Summary, Context, Dependencies, Assumptions, Risks, Scope, NFRs, Open Questions, AC):

1. **Process steps and order** — triggers, manual steps, approvals, completion event.
2. **Control points** — who authorizes what, before or after which step. Merged control points ("approved via A/B") are a classic gap.
3. **System ownership** — which service consumes which event, sets which status, orchestrates which case.
4. **State lifecycle** — every status, the event that enters it and the event that leaves it. Watch for "returns to X after approval" when the real exit is a later event.
5. **Roles and permissions** — named roles, who sees which task, who must not.
6. **Event and data contracts** — producer, consumers, change type, payload fields, identifiers, idempotency, ordering.
7. **Data ownership** — where corrected data is persisted, whether it is written back to master data, downstream sync.
8. **Failure and recovery** — reject paths, retries, cancellation, rollback.
9. **Audit and compliance** — evidence, traceability, legal requirements.
10. **Scope boundaries** — sibling features, other teams/ARTs, out-of-scope markets.
11. **Cross-card duplication** — two cards with near-identical text usually means neither owns its slice; diff them (`diff <(jq -r .description a.json) <(jq -r .description b.json)`).
12. **Acceptance Criteria** — is it present, testable (Given/When/Then), and does it cover each dimension above?

## 3. Classify each difference

Every finding gets exactly one severity: `conflict`, `missing`, `premature`, `ownership`, `clarify` (see `review-item-schema.md`).

Rules that keep the review honest:

- **TBD in the source stays TBD.** If the source marks something open, do not write a decision into the card. Propose moving it to Open Questions (`premature`).
- **Mixed sources → `clarify`.** When two sources disagree (e.g. old whiteboard says SIM, newer Capability comment says CESAR), propose the newer one, cite both, and add an open decision.
- **Respect what the author already changed.** Struck-through text is already deleted; flag only the places where the old claim survives.
- **One finding per item.** Split compound findings; the user decides each one separately.
- **Propose wording, not just criticism.** Every non-`comment` item carries concrete `proposed` text in the card's language and style.

## 4. Open decisions

Collect the questions that block a clean update (typically 3–7) into `openDecisions`. They appear in the Review Pane and at the end of the export so the Agent applying the review does not guess them.
