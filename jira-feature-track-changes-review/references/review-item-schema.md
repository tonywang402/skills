# Review config and Review Item schema

`build_review.js` reads one JSON config. Paths inside it are relative to the config file.

## Contents
- [Config](#config)
- [Snapshot](#snapshot)
- [Review item](#review-item)
- [Operations](#operations)
- [Writing `match`](#writing-match)
- [Severity and evidence](#severity-and-evidence)
- [Example](#example)

## Config

| Field | Required | Meaning |
|---|---|---|
| `title` | yes | Page title and export heading. |
| `storageKey` | yes | localStorage key for decisions. Change it when the item set changes, so old decisions do not attach to new ids. |
| `features` | yes | `[{ "key": "PROJ-1", "snapshot": "jira-snapshots/PROJ-1.json" }]`, in tab order. |
| `items` | yes | Review items (below). |
| `sources` | recommended | `[{ "id": "CAP", "label": "Capability PROJ-9", "url": "…", "notes": "…" }]`. Referenced by `evidence`. |
| `openDecisions` | recommended | Array of structured decision objects `{ id, code, title, scope, owner, context, options: [{ id, label, detail, recommended }], recommendation }` (plain strings also supported). Rendered in an interactive **Open Decisions** tab, mirrored in the Review Pane, and exported with reviewer choices/notes in Copy Review Result. |
| `reviewer` | no | `{ "name": "Copilot Review", "initials": "AI" }`. |
| `reviewedAt` | no | Display date on every balloon. |
| `lang` | no | HTML `lang`, default `en`. |

## Snapshot

Produced by `scripts/snapshot_from_jira_json.js`. Keep it in the work directory, never only in a temp tool-output file.

```json
{
  "key": "PROJ-1",
  "url": "https://site.atlassian.net/browse/PROJ-1",
  "summary": "…",
  "status": "Screening",
  "description": "<Jira Markdown, verbatim>",
  "acceptanceCriteriaField": "customfield_11038",
  "acceptanceCriteria": "<Jira Markdown, verbatim>"
}
```

## Review item

| Field | Required | Meaning |
|---|---|---|
| `id` | yes | Stable kebab-case id, unique across the config, e.g. `ord-status-lifecycle`. |
| `feature` | yes | Feature key the item belongs to. |
| `field` | no | `description` (default) or `acceptanceCriteria`. |
| `op` | yes | See [Operations](#operations). |
| `match` | yes | Exact source substring the change anchors to. |
| `occurrence` | no | 1-based hit to use when `match` appears more than once. Prefer a longer `match`. |
| `proposed` | for most ops | New text, Jira Markdown. |
| `title` | yes | One-line finding, shown bold in the balloon. |
| `rationale` | yes | Why: prefer a structured object `{ "source": "…", "gap": "…", "action": "…" }` (each field takes a Markdown string or string array for bullets) so balloons render scannable Source / Gap / Action rows with inline `code` and **bold**. Plain Markdown strings are also accepted. |
| `severity` | recommended | `conflict`, `missing`, `premature`, `ownership`, `clarify`. |
| `evidence` | recommended | `[{ "source": "CAP", "confidence": "confirmed" }]`. |

One item = one finding = one anchor = one balloon. Never bundle several findings in one item: the user accepts or rejects them independently, and the export must carry each decision separately.

## Operations

| `op` | Renders | Accept | Reject |
|---|---|---|---|
| `replace` | ~~match~~ <u>proposed</u> | proposed stays as plain text | match stays |
| `insertBefore` | <u>proposed</u> match | proposed kept | proposed removed |
| `insertAfter` | match <u>proposed</u> | proposed kept | proposed removed |
| `delete` | ~~match~~ | match removed | match kept |
| `comment` | match (dotted underline) | — | — (use for "split this section" or "confirm X" remarks without wording) |
| `appendBlock` | match anchored; `proposed` appended after the containing block | appended content kept | appended content removed |

`appendBlock` details:
- If the anchor is inside a table and every `proposed` line starts with `|`, the lines become inserted table rows (use this for new dependencies, risks, open questions).
- Otherwise `proposed` is parsed as Markdown blocks (paragraphs, `* ` lists, headings) and inserted as a new block after the anchor block.

## Writing `match`

The build fails rather than drop an item, so get these right:

1. **Copy from the snapshot, not from the rendered Jira page.** Jira Markdown keeps `**bold**`, `` `code` ``, `~~strike~~`, `_italic_` and `<custom data-type="mention">` tags. `**The result is approved via MOC/PULSE**.` does not match `The result is approved via MOC/PULSE.`
2. **Never split a Markdown pair.** Include both `**` (or both backticks) or neither. The build rejects odd counts.
3. **Stay inside one leaf.** A leaf is one paragraph, one list item, one table cell or one heading. A match cannot cross from one list item into the next.
4. **Be unique.** If the text appears twice (e.g. `In Scope` also matches `Not In Scope`), extend the match or set `occurrence`.
5. **Matches in the same leaf must not overlap.**
6. Check what the author already changed. Text that is already struck through (`~~…~~`) in Jira is already deleted by the author; anchor the finding on the places where the same claim still survives.

When the build reports `match not found`, it prints the source text around the closest Markdown-stripped hit: copy it exactly.

## Severity and evidence

| Severity | Use when |
|---|---|
| `conflict` | The card states the opposite of the source of truth. |
| `missing` | The source requires a step, role, state, dependency or rule the card omits. |
| `premature` | The card fixes a decision the source still marks TBD/open. Propose moving it to Open Questions instead of deciding. |
| `ownership` | The right behavior is assigned to the wrong system/team/card. |
| `clarify` | Ambiguous or contradictory sources; propose a question, not an answer. |

| Confidence | Meaning |
|---|---|
| `confirmed` | The source states it explicitly. |
| `inferred` | Derived from related material or a partial source (e.g. a whiteboard only readable through its search excerpt). |
| `open` | The source itself lists it as an open question. |

## Example

```json
{
  "id": "ord-status-lifecycle",
  "feature": "ROTF2ORD-374",
  "field": "description",
  "op": "replace",
  "severity": "missing",
  "match": "Deal status `INVOICE_CORRECTION` while the case is open, and return to `INVOICE_GENERATED` after approval.",
  "proposed": "Deal status `INVOICE_CORRECTION` while editing, `INVOICE_CORRECTION_SUBMITTED` after submission, and return to `INVOICE_GENERATED` only after the Invoice Creation Event is consumed.",
  "title": "Status lifecycle incomplete",
  "rationale": "The Mock-up shows INVOICE_CORRECTION_SUBMITTED; returning on approval is too early because no new invoice exists yet.",
  "evidence": [{ "source": "MOCK", "confidence": "confirmed" }]
}
```
