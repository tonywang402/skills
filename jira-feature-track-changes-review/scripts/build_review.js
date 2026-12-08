#!/usr/bin/env node
'use strict';

// Renders Jira snapshots + review items into one offline Word-style Track Changes page.
// The build fails (exit 1) instead of silently dropping any review item.

const fs = require('fs');
const path = require('path');

const USAGE = `Usage: node build_review.js --config <review-config.json> --out <review.html>

  --config  Review config (see references/review-item-schema.md). Snapshot paths are
            resolved relative to the config file.
  --out     Output HTML path.`;

const OPS = new Set(['replace', 'insertBefore', 'insertAfter', 'delete', 'comment', 'appendBlock']);
const NEEDS_PROPOSED = new Set(['replace', 'insertBefore', 'insertAfter', 'appendBlock']);
const FIELDS = new Set(['description', 'acceptanceCriteria']);
const SEVERITY_LABELS = {
  conflict: 'Conflict',
  missing: 'Missing',
  premature: 'Premature decision',
  ownership: 'Ownership',
  clarify: 'Needs clarification'
};

function parseArgs(argv) {
  const args = {};
  for (let i = 2; i < argv.length; i++) {
    const key = argv[i];
    if (key === '--config') args.config = argv[++i];
    else if (key === '--out') args.out = argv[++i];
    else if (key === '-h' || key === '--help') args.help = true;
    else throw new Error(`Unknown argument: ${key}\n\n${USAGE}`);
  }
  return args;
}

const esc = (value) => String(value)
  .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

// Inline Markdown for one text segment. Code spans and Jira mentions are protected first so
// identifiers such as INVOICE_CORRECTION are never italicised.
function inline(raw) {
  const tokens = [];
  const protect = (html) => `\u0000${tokens.push(html) - 1}\u0000`;
  let text = esc(raw);
  text = text.replace(/`([^`]+)`/g, (_, value) => protect(`<code>${value}</code>`));
  text = text.replace(/&lt;custom\s+data-type=&quot;mention&quot;[\s\S]*?&gt;([\s\S]*?)&lt;\/custom&gt;/g,
    (_, value) => protect(`<span class="mention">${value}</span>`));
  text = text.replace(/\[([^\]]+)\]\(([^)\s]+)\)/g, (_, label, url) => `<a href="${url}">${label}</a>`);
  text = text.replace(/\*\*([^*]+?)\*\*/g, '<strong>$1</strong>');
  text = text.replace(/~~([^~]+?)~~/g, '<span class="jira-strike">$1</span>');
  text = text.replace(/(^|[\s(\[>\u0000])_([^_\n]+?)_(?=$|[\s).,:;!?\]<\u0000])/g, '$1<em>$2</em>');
  text = text.replace(/\n/g, '<br>');
  return text.replace(/\u0000(\d+)\u0000/g, (_, index) => tokens[Number(index)]);
}

// Block parser for Jira Markdown: headings, paragraphs, bullet lists, pipe tables.
// Every block exposes "leaves": the smallest text units a review item can anchor in.
function parseBlocks(markdown) {
  const lines = String(markdown || '').replace(/\r/g, '').split('\n');
  const blocks = [];
  const isHeading = (line) => /^#{1,6}\s/.test(line);
  const isTable = (line) => line.trim().startsWith('|');
  const isList = (line) => /^\s*[*-]\s+/.test(line);
  for (let i = 0; i < lines.length;) {
    const line = lines[i];
    if (!line.trim()) { i++; continue; }
    if (isHeading(line)) {
      blocks.push({ type: 'heading', level: line.match(/^#+/)[0].length, leaves: [line.replace(/^#+\s+/, '')] });
      i++;
      continue;
    }
    if (isTable(line)) {
      const rows = [];
      while (i < lines.length && isTable(lines[i])) {
        const row = lines[i++].trim();
        if (/^\|[\s|:-]+\|$/.test(row)) continue;
        rows.push(row.replace(/^\|/, '').replace(/\|$/, '').split('|').map((cell) => cell.trim()));
      }
      blocks.push({ type: 'table', rows, leaves: rows.flat() });
      continue;
    }
    if (isList(line)) {
      const items = [];
      while (i < lines.length && (isList(lines[i]) || (/^\s{2,}\S/.test(lines[i]) && items.length))) {
        if (isList(lines[i])) items.push(lines[i].replace(/^\s*[*-]\s+/, ''));
        else items[items.length - 1] += `\n${lines[i].trim()}`;
        i++;
      }
      blocks.push({ type: 'list', leaves: items });
      continue;
    }
    const paragraph = [line];
    i++;
    while (i < lines.length && lines[i].trim() && !isHeading(lines[i]) && !isTable(lines[i]) && !isList(lines[i])) {
      paragraph.push(lines[i++]);
    }
    blocks.push({ type: 'paragraph', leaves: [paragraph.join('\n')] });
  }
  return blocks;
}

const stripMarkers = (value) => value.replace(/\*\*|~~|`|(^|\s)_|_(\s|$)/g, '$1$2');
const countOf = (value, token) => value.split(token).length - 1;

function validateConfig(config, errors) {
  const required = ['title', 'storageKey', 'features', 'items'];
  required.forEach((key) => { if (!config[key]) errors.push(`config.${key} is required`); });
  const featureKeys = new Set((config.features || []).map((feature) => feature.key));
  const ids = new Set();
  (config.items || []).forEach((item, index) => {
    const where = `items[${index}]${item.id ? ` (${item.id})` : ''}`;
    if (!item.id) errors.push(`${where}: id is required`);
    if (ids.has(item.id)) errors.push(`${where}: duplicate id`);
    ids.add(item.id);
    if (!featureKeys.has(item.feature)) errors.push(`${where}: unknown feature "${item.feature}"`);
    if (!FIELDS.has(item.field || 'description')) errors.push(`${where}: field must be description or acceptanceCriteria`);
    if (!OPS.has(item.op)) errors.push(`${where}: op must be one of ${[...OPS].join(', ')}`);
    if (NEEDS_PROPOSED.has(item.op) && !item.proposed) errors.push(`${where}: op "${item.op}" needs "proposed"`);
    if (!item.match) errors.push(`${where}: match is required`);
    if (!item.title || !item.rationale) errors.push(`${where}: title and rationale are required`);
    if (item.severity && !SEVERITY_LABELS[item.severity]) errors.push(`${where}: unknown severity "${item.severity}"`);
    if (item.match) {
      for (const marker of ['**', '~~', '`']) {
        if (countOf(item.match, marker) % 2) {
          errors.push(`${where}: match splits a Markdown "${marker}" pair; include both markers from the Jira source`);
        }
      }
    }
  });
}

// Finds the unique leaf position of every review item. Unmatched or ambiguous items are errors.
function locateItems(feature, fields, items, errors) {
  for (const item of items) {
    const fieldName = item.field || 'description';
    const leaves = fields[fieldName].leaves;
    const hits = [];
    leaves.forEach((leaf) => {
      for (let pos = leaf.raw.indexOf(item.match); pos >= 0; pos = leaf.raw.indexOf(item.match, pos + 1)) {
        hits.push({ leaf, pos });
      }
    });
    if (!hits.length) {
      const needle = stripMarkers(item.match).trim();
      const near = leaves.find((leaf) => stripMarkers(leaf.raw).includes(needle));
      let excerpt = '';
      if (near) {
        const lead = needle.split(/\s+/).slice(0, 3).join(' ');
        const start = Math.max(0, near.raw.indexOf(lead) - 4);
        excerpt = near.raw.slice(start, start + item.match.length + 12);
      }
      errors.push(`${item.id}: match not found in ${feature.key}.${fieldName}` +
        (near ? `\n    Found only after stripping Markdown markers. Copy the exact source text around:\n    ${excerpt}` : ''));
      continue;
    }
    if (hits.length > 1 && !item.occurrence) {
      errors.push(`${item.id}: match is ambiguous (${hits.length} hits in ${feature.key}.${fieldName}); extend it or set "occurrence"`);
      continue;
    }
    const hit = hits[(item.occurrence || 1) - 1];
    if (!hit) {
      errors.push(`${item.id}: occurrence ${item.occurrence} does not exist (${hits.length} hits)`);
      continue;
    }
    hit.leaf.items.push({ item, pos: hit.pos });
  }
  Object.values(fields).forEach(({ leaves }) => leaves.forEach((leaf) => {
    leaf.items.sort((a, b) => a.pos - b.pos);
    for (let i = 1; i < leaf.items.length; i++) {
      const previous = leaf.items[i - 1];
      if (leaf.items[i].pos < previous.pos + previous.item.match.length) {
        errors.push(`${previous.item.id} and ${leaf.items[i].item.id}: matches overlap in the same text`);
      }
    }
  }));
}

function renderLeaf(leaf, ordered) {
  let html = '';
  let cursor = 0;
  for (const { item, pos } of leaf.items) {
    ordered.push(item);
    html += inline(leaf.raw.slice(cursor, pos));
    const id = esc(item.id);
    const context = `<span class="tracked-context" data-change-id="${id}">${inline(item.match)}</span>`;
    const deleted = `<del class="tracked-delete" data-change-id="${id}">${inline(item.match)}</del>`;
    const inserted = `<ins class="tracked-insert" data-change-id="${id}">${inline(item.proposed || '')}</ins>`;
    if (item.op === 'replace') html += `${deleted} ${inserted}`;
    else if (item.op === 'insertBefore') html += inserted + context;
    else if (item.op === 'insertAfter') html += context + inserted;
    else if (item.op === 'delete') html += deleted;
    else html += context;
    cursor = pos + item.match.length;
  }
  return html + inline(leaf.raw.slice(cursor));
}

function renderAppended(block, item) {
  const id = esc(item.id);
  const lines = item.proposed.split('\n').filter((line) => line.trim());
  if (block.type === 'table' && lines.every((line) => line.trim().startsWith('|'))) {
    return lines.map((line) => {
      const cells = line.trim().replace(/^\|/, '').replace(/\|$/, '').split('|').map((cell) => cell.trim());
      return `<tr class="tracked-insert-row" data-change-id="${id}">${cells
        .map((cell) => `<td><ins class="tracked-insert" data-change-id="${id}">${inline(cell)}</ins></td>`).join('')}</tr>`;
    }).join('');
  }
  const body = parseBlocks(item.proposed).map((inner) => {
    const leaf = (raw) => `<ins class="tracked-insert" data-change-id="${id}">${inline(raw)}</ins>`;
    if (inner.type === 'list') return `<ul>${inner.leaves.map((raw) => `<li>${leaf(raw)}</li>`).join('')}</ul>`;
    if (inner.type === 'heading') return `<h${inner.level}>${leaf(inner.leaves[0])}</h${inner.level}>`;
    return `<p>${leaf(inner.leaves.join(' '))}</p>`;
  }).join('');
  return `<section class="doc-block has-change inserted-block" data-change-id="${id}">${body}</section>`;
}

function renderBlocks(blocks, ordered) {
  return blocks.map((block) => {
    const leafHtml = block.leafObjects.map((leaf) => renderLeaf(leaf, ordered));
    const appended = block.leafObjects.flatMap((leaf) => leaf.items)
      .filter(({ item }) => item.op === 'appendBlock').map(({ item }) => item);
    const hasChange = block.leafObjects.some((leaf) => leaf.items.length);
    let html;
    if (block.type === 'heading') html = `<h${block.level}>${leafHtml[0]}</h${block.level}>`;
    else if (block.type === 'list') html = `<ul>${leafHtml.map((value) => `<li>${value}</li>`).join('')}</ul>`;
    else if (block.type === 'table') {
      let index = 0;
      const rows = block.rows.map((cells, rowIndex) => `<tr>${cells.map(() => {
        const tag = rowIndex === 0 ? 'th' : 'td';
        return `<${tag}>${leafHtml[index++]}</${tag}>`;
      }).join('')}</tr>`).join('');
      const extraRows = appended.map((item) => renderAppended(block, item)).filter((value) => value.startsWith('<tr'));
      html = `<table>${rows}${extraRows.join('')}</table>`;
    } else html = `<p>${leafHtml[0]}</p>`;
    const extraBlocks = appended.map((item) => renderAppended(block, item)).filter((value) => value.startsWith('<section'));
    return `<section class="doc-block${hasChange ? ' has-change' : ''}">${html}</section>${extraBlocks.join('')}`;
  }).join('');
}

function renderRationale(rationale) {
  if (rationale && typeof rationale === 'object' && !Array.isArray(rationale)) {
    const sections = [
      ['source', 'Source'],
      ['gap', 'Gap'],
      ['action', 'Action']
    ];
    const parts = sections.filter(([key]) => rationale[key]).map(([key, label]) => {
      const value = rationale[key];
      const content = Array.isArray(value)
        ? `<ul class="rationale-list">${value.map((line) => `<li>${inline(line)}</li>`).join('')}</ul>`
        : `<p>${inline(value)}</p>`;
      return `<div class="rationale-row rationale-${key}"><span class="rationale-label">${label}</span><div class="rationale-text">${content}</div></div>`;
    });
    if (parts.length) return parts.join('');
  }
  const blocks = parseBlocks(String(rationale || ''));
  return blocks.map((block) => {
    if (block.type === 'list') {
      return `<ul class="rationale-list">${block.leaves.map((raw) => `<li>${inline(raw)}</li>`).join('')}</ul>`;
    }
    return `<p>${inline(block.leaves.join(' '))}</p>`;
  }).join('');
}

function cardHtml(item, config) {
  const reviewer = config.reviewer || { name: 'Copilot Review', initials: 'AI' };
  const sources = Object.fromEntries((config.sources || []).map((source) => [source.id, source]));
  const evidence = (item.evidence || []).map((entry) => {
    const source = sources[entry.source];
    const fullLabel = source ? source.label : entry.source;
    const shortId = entry.source || fullLabel;
    const conf = `<span class="confidence">${esc(entry.confidence || 'unrated')}</span>`;
    if (source?.url) {
      return `<a class="ev-chip" href="${esc(source.url)}" target="_blank" rel="noopener" title="${esc(fullLabel)}">${esc(shortId)} ${conf}</a>`;
    }
    return `<span class="ev-chip" title="${esc(fullLabel)}">${esc(shortId)} ${conf}</span>`;
  }).join('');
  const severity = item.severity
    ? `<span class="severity ${esc(item.severity)}">${esc(SEVERITY_LABELS[item.severity])}</span>` : '';
  return `<article class="comment-card" data-comment-id="${esc(item.id)}">` +
    `<header><span class="avatar" aria-hidden="true">${esc(reviewer.initials || 'AI')}</span>` +
    `<span class="who"><strong>${esc(reviewer.name || 'Reviewer')}</strong><time>${esc(config.reviewedAt || '')}</time></span>` +
    `<span class="status-pill" aria-hidden="true"></span>` +
    `<button type="button" class="resolve">Resolve</button></header>` +
    `<p class="comment-title">${esc(item.title)} ${severity}</p>` +
    `<div class="comment-details">` +
    `<div class="comment-body">${renderRationale(item.rationale)}</div>` +
    (evidence ? `<div class="evidence">${evidence}</div>` : '') +
    `</div>` +
    `<div class="card-footer"><div class="change-actions"><button type="button" class="accept">Accept</button>` +
    `<button type="button" class="reject">Reject</button></div>` +
    `<span class="card-hint">Click to expand</span></div>` +
    `<div class="thread"></div>` +
    `<details><summary>Reply</summary><textarea placeholder="Reply to this comment…"></textarea>` +
    `<button type="button" class="add-reply">Post reply</button></details></article>`;
}

function normalizeDecisions(rawList) {
  return (rawList || []).map((entry, index) => {
    const num = index + 1;
    if (typeof entry === 'string') {
      return { id: `od-${num}`, code: `OD${num}`, title: entry, scope: [], owner: '', context: '', options: [], recommendation: '' };
    }
    return {
      id: entry.id || `od-${num}`,
      code: entry.code || `OD${num}`,
      title: entry.title || `Open Decision ${num}`,
      scope: Array.isArray(entry.scope) ? entry.scope : (entry.scope ? [entry.scope] : []),
      owner: entry.owner || '',
      context: entry.context || '',
      options: (entry.options || []).map((opt, optIdx) => (typeof opt === 'string'
        ? { id: `opt-${optIdx + 1}`, label: opt, detail: '' }
        : { id: opt.id || `opt-${optIdx + 1}`, label: opt.label || `Option ${optIdx + 1}`, detail: opt.detail || '', recommended: !!opt.recommended })),
      recommendation: entry.recommendation || ''
    };
  });
}

function renderDecisionPanel(decisions) {
  if (!decisions.length) return '';
  const cards = decisions.map((d) => {
    const scopeChips = d.scope.map((s) => `<span class="od-chip">${esc(s)}</span>`).join('');
    const ownerChip = d.owner ? `<span class="od-chip od-owner">Owner: ${esc(d.owner)}</span>` : '';
    const contextHtml = Array.isArray(d.context)
      ? `<ul class="rationale-list">${d.context.map((line) => `<li>${inline(line)}</li>`).join('')}</ul>`
      : (d.context ? `<p>${inline(d.context)}</p>` : '');
    const optionsHtml = d.options.length
      ? `<div class="od-section"><span class="od-label">Options</span><div class="od-options">${d.options.map((opt) =>
        `<label class="od-option" data-option-id="${esc(opt.id)}">` +
        `<input type="radio" name="od-choice-${esc(d.id)}" value="${esc(opt.id)}">` +
        `<span class="od-option-body"><strong>${inline(opt.label)}</strong>` +
        `${opt.recommended ? ' <span class="od-rec">Recommended</span>' : ''}` +
        `${opt.detail ? `<span class="od-option-detail">${inline(opt.detail)}</span>` : ''}</span></label>`
      ).join('')}</div></div>` : '';
    const recHtml = d.recommendation
      ? `<div class="od-section od-rec-row"><span class="od-label">Note</span><div class="od-text"><p>${inline(d.recommendation)}</p></div></div>` : '';
    return `<article class="od-card" data-decision-id="${esc(d.id)}">` +
      `<header class="od-head"><span class="od-code">${esc(d.code)}</span>` +
      `<h3 class="od-title">${esc(d.title)}</h3>` +
      `<span class="od-status" data-od-status>OPEN</span></header>` +
      `${(scopeChips || ownerChip) ? `<div class="od-meta">${scopeChips}${ownerChip}</div>` : ''}` +
      `${contextHtml ? `<div class="od-section od-context"><span class="od-label">Context</span><div class="od-text">${contextHtml}</div></div>` : ''}` +
      `${optionsHtml}${recHtml}` +
      `<div class="od-review"><div class="od-actions">` +
      `<button type="button" class="od-btn od-decide">Mark Decided</button>` +
      `<button type="button" class="od-btn od-defer">Defer / Keep Open</button>` +
      `<button type="button" class="od-btn od-clear">Clear</button></div>` +
      `<textarea class="od-note" placeholder="Record your decision, rationale, or follow-up owner…"></textarea></div></article>`;
  }).join('');
  return `<section class="decisions-panel" data-tab="open-decisions" role="tabpanel">` +
    `<div class="od-page"><header class="doc-head od-page-head"><span>Open Decisions</span>` +
    `<small>Select an option or record your decision below — included automatically in Copy Review Result.</small></header>` +
    `<div class="od-list">${cards}</div></div></section>`;
}

function build(configPath, outPath) {
  const configDir = path.dirname(path.resolve(configPath));
  const config = JSON.parse(fs.readFileSync(configPath, 'utf8'));
  const errors = [];
  validateConfig(config, errors);
  if (errors.length) throw new Error(errors.join('\n'));

  const features = config.features.map((feature) => {
    const snapshot = JSON.parse(fs.readFileSync(path.resolve(configDir, feature.snapshot), 'utf8'));
    const fields = {};
    for (const [name, raw] of [['description', snapshot.description], ['acceptanceCriteria', snapshot.acceptanceCriteria]]) {
      const blocks = parseBlocks(raw);
      const leaves = [];
      blocks.forEach((block) => {
        block.leafObjects = block.leaves.map((value) => ({ raw: value, items: [] }));
        leaves.push(...block.leafObjects);
      });
      fields[name] = { blocks, leaves };
    }
    const items = config.items.filter((item) => item.feature === feature.key);
    locateItems({ key: feature.key }, fields, items, errors);
    return { ...feature, snapshot, fields, items };
  });
  if (errors.length) throw new Error(errors.join('\n'));

  const panels = features.map((feature) => {
    const ordered = [];
    const description = renderBlocks(feature.fields.description.blocks, ordered);
    const acceptance = renderBlocks(feature.fields.acceptanceCriteria.blocks, ordered) ||
      '<section class="doc-block"><p class="empty-field">(empty)</p></section>';
    const fieldId = feature.snapshot.acceptanceCriteriaField || 'Acceptance Criteria';
    const cards = ordered.map((item) => cardHtml(item, config)).join('');
    return `<section class="tab-panel" data-feature="${esc(feature.key)}" role="tabpanel">` +
      `<div class="review-stage" data-feature="${esc(feature.key)}"><div class="word-page">` +
      `<header class="doc-head">${esc(feature.snapshot.summary)}</header><main class="word-body">${description}` +
      `<section class="field-break"><h2>Acceptance Criteria <small>${esc(fieldId)}</small></h2></section>${acceptance}` +
      `</main></div><svg class="connectors" aria-hidden="true"></svg><aside class="comment-rail">${cards}</aside></div></section>`;
  }).join('');

  const decisionsList = normalizeDecisions(config.openDecisions);
  const meta = {
    title: config.title,
    storageKey: config.storageKey,
    generatedAt: new Date().toISOString(),
    features: features.map((feature) => ({
      key: feature.key,
      summary: feature.snapshot.summary,
      url: feature.snapshot.url,
      acceptanceCriteriaField: feature.snapshot.acceptanceCriteriaField || 'Acceptance Criteria'
    })),
    sources: config.sources || [],
    openDecisions: decisionsList,
    items: config.items.map(({ id, feature, field, op, title, severity, rationale, evidence }) =>
      ({ id, feature, field: field || 'description', op, title, severity, rationale, evidence: evidence || [] }))
  };

  const assets = path.join(__dirname, '..', 'assets');
  const css = fs.readFileSync(path.join(assets, 'styles.css'), 'utf8');
  const client = fs.readFileSync(path.join(assets, 'client.js'), 'utf8');
  const tabs = features.map((feature) =>
    `<button type="button" role="tab" data-feature="${esc(feature.key)}">${esc(feature.key)}</button>`).join('') +
    (decisionsList.length
      ? `<button type="button" role="tab" class="tab-decisions" data-tab="open-decisions">Open Decisions <span id="od-tab-badge" class="tab-badge">0/${decisionsList.length}</span></button>`
      : '');
  const decisionsPanel = renderDecisionPanel(decisionsList);
  const decisionsPaneList = decisionsList.map((d) => `<li><strong>${esc(d.code)}:</strong> ${esc(d.title)}</li>`).join('');

  const html = `<!doctype html><html lang="${esc(config.lang || 'en')}"><head><meta charset="utf-8">` +
    `<meta name="viewport" content="width=device-width,initial-scale=1"><title>${esc(config.title)} — Track Changes</title>` +
    `<style>${css}</style></head><body><main class="app"><header class="ribbon">` +
    `<div class="titlebar"><span>Review</span><h1>${esc(config.title)}</h1><span>Track Changes</span></div>` +
    `<nav class="tabs" role="tablist">${tabs}</nav><div class="review-tools">` +
    `<button type="button" id="prev-change">← Previous</button><button type="button" id="next-change">Next →</button>` +
    `<span class="separator"></span><label for="markup-mode">Display for Review</label><select id="markup-mode">` +
    `<option value="all">All Markup</option><option value="original">Original</option><option value="none">No Markup</option></select>` +
    `<button type="button" id="toggle-expand-all" aria-pressed="false">Expand All</button>` +
    `<span class="spacer"></span><span id="review-progress"></span>` +
    `<button type="button" id="copy-review-result">Copy Review Result</button><span id="copy-review-state" aria-live="polite"></span>` +
    `<button type="button" id="review-pane-toggle">Review Pane</button></div></header>` +
    `<div class="tab-panels">${panels}${decisionsPanel}</div></main>` +
    `<aside class="review-pane" id="review-pane"><button type="button" id="close-pane" aria-label="Close">×</button>` +
    `<h2>Review Pane</h2>${decisionsPaneList ? `<h3>Open decisions</h3><ol id="pane-decisions">${decisionsPaneList}</ol>` : ''}` +
    `<h3>Reviewed items</h3><pre id="review-summary"></pre></aside>` +
    `<script id="review-meta" type="application/json">${JSON.stringify(meta).replace(/</g, '\\u003c')}</script>` +
    `<script>${client}</script></body></html>`;

  const coverage = [];
  for (const item of config.items) {
    const cards = countOf(html, `data-comment-id="${esc(item.id)}"`);
    const anchors = countOf(html, `data-change-id="${esc(item.id)}"`);
    if (cards !== 1 || anchors < 1) coverage.push(`${item.id}: ${cards} comment card(s), ${anchors} anchor(s)`);
  }
  if (coverage.length) throw new Error(`Coverage assertion failed:\n${coverage.join('\n')}`);

  fs.writeFileSync(outPath, html);
  const perFeature = features.map((feature) => `${feature.key}: ${feature.items.length} item(s)`).join(', ');
  console.log(`Wrote ${outPath} (${Math.round(html.length / 1024)} KB)`);
  console.log(`Coverage OK — ${config.items.length}/${config.items.length} review items rendered (${perFeature})`);
}

try {
  const args = parseArgs(process.argv);
  if (args.help || !args.config || !args.out) {
    console.log(USAGE);
    process.exit(args.help ? 0 : 2);
  }
  build(args.config, args.out);
} catch (error) {
  console.error(`build_review: ${error.message}`);
  process.exit(1);
}
