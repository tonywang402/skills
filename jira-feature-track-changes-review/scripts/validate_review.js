#!/usr/bin/env node
'use strict';

// Static checks for a generated Track Changes page. Exit 1 when any check fails.
// Browser-level checks (layout, overlap, accept/reject) live in references/browser-checks.md.

const fs = require('fs');
const vm = require('vm');

const file = process.argv[2];
if (!file || file === '-h' || file === '--help') {
  console.log('Usage: node validate_review.js <review.html>');
  process.exit(file ? 0 : 2);
}

const html = fs.readFileSync(file, 'utf8');
const failures = [];
const check = (ok, message) => { if (!ok) failures.push(message); };
const countOf = (value, token) => value.split(token).length - 1;

const metaMatch = html.match(/<script id="review-meta" type="application\/json">([\s\S]*?)<\/script>/);
check(metaMatch, 'review-meta JSON block is missing');
let meta = { items: [], features: [] };
if (metaMatch) {
  try { meta = JSON.parse(metaMatch[1]); } catch (error) { failures.push(`review-meta is not valid JSON: ${error.message}`); }
}

const scripts = [...html.matchAll(/<script>([\s\S]*?)<\/script>/g)].map((match) => match[1]);
check(scripts.length === 1, `expected 1 inline client script, found ${scripts.length}`);
scripts.forEach((source, index) => {
  try { new vm.Script(source, { filename: `client-${index}.js` }); } catch (error) {
    failures.push(`client script has a syntax error: ${error.message}`);
  }
});

const missing = [];
for (const item of meta.items) {
  const cards = countOf(html, `data-comment-id="${item.id}"`);
  const anchors = countOf(html, `data-change-id="${item.id}"`);
  if (cards !== 1 || anchors < 1) missing.push(`${item.id} (${cards} card, ${anchors} anchor)`);
}
check(!missing.length, `coverage: items without exactly one card and an anchor: ${missing.join(', ')}`);
check(countOf(html, 'class="comment-card"') === meta.items.length,
  `coverage: ${countOf(html, 'class="comment-card"')} comment cards for ${meta.items.length} review items`);
check(countOf(html, 'class="tab-panel"') === meta.features.length,
  `expected ${meta.features.length} feature panels, found ${countOf(html, 'class="tab-panel"')}`);

const body = html.replace(/<script[\s\S]*?<\/script>/g, '');
for (const leak of ['&amp;lt;', '&lt;ins', '&lt;del', '&lt;custom', '&lt;span', '&lt;strong', '&lt;code']) {
  check(!body.includes(leak), `escaped markup leaked into visible text: "${leak}"`);
}
check(!/<code>[^<]*<em>/.test(body), 'italic markup inside <code> (identifier underscores parsed as emphasis)');
check(!/<del[^>]*>(?:(?!<\/del>)[\s\S])*<del/.test(body), 'nested <del> elements');
check(!/<ins[^>]*>(?:(?!<\/ins>)[\s\S])*<ins/.test(body), 'nested <ins> elements');
check(!/(^|[^`])\*\*[^*<]+\*\*/.test(body.replace(/<[^>]+>/g, ' ')), 'unrendered **bold** Markdown in visible text');

if (failures.length) {
  console.error(`validate_review: ${failures.length} problem(s)\n- ${failures.join('\n- ')}`);
  process.exit(1);
}
console.log(`validate_review: OK — ${meta.features.length} feature(s), ${meta.items.length} review items, all anchored`);
