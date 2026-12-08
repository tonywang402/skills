#!/usr/bin/env node
'use strict';

// Converts a raw Jira issue JSON (e.g. a saved getJiraIssue result with fields ["*all"] and
// expand "names") into the snapshot format build_review.js reads.

const fs = require('fs');
const path = require('path');

const USAGE = `Usage: node snapshot_from_jira_json.js <raw-issue.json> --out <snapshots-dir> [--site <https://x.atlassian.net>] [--ac-field <customfield_id>]

  The input may contain trailing text after the JSON object (saved tool output).
  The Acceptance Criteria field is detected from the "names" map unless --ac-field is given.`;

function firstJsonObject(text) {
  let depth = 0;
  let inString = false;
  let escaped = false;
  let start = -1;
  for (let i = 0; i < text.length; i++) {
    const char = text[i];
    if (start < 0) {
      if (char === '{') start = i;
      else continue;
    }
    if (inString) {
      if (escaped) escaped = false;
      else if (char === '\\') escaped = true;
      else if (char === '"') inString = false;
    } else if (char === '"') inString = true;
    else if (char === '{') depth++;
    else if (char === '}' && --depth === 0) return JSON.parse(text.slice(start, i + 1));
  }
  throw new Error('No complete JSON object found in input');
}

function detectAcceptanceField(issue) {
  const names = issue.names || {};
  const candidates = Object.entries(names)
    .filter(([, name]) => /acceptance\s*criteria/i.test(name) && !/migrated/i.test(name))
    .map(([id, name]) => ({ id, name, value: issue.fields[id] }));
  const withValue = candidates.find((candidate) => candidate.value !== null && candidate.value !== undefined);
  return (withValue || candidates[0] || {}).id || null;
}

function asText(value) {
  if (value === null || value === undefined) return '';
  if (typeof value === 'string') return value;
  throw new Error('Field is not Markdown text. Re-fetch the issue with responseContentFormat "markdown".');
}

function main() {
  const args = process.argv.slice(2);
  if (!args.length || args.includes('-h') || args.includes('--help')) {
    console.log(USAGE);
    process.exit(args.length ? 0 : 2);
  }
  const input = args[0];
  const option = (flag) => { const index = args.indexOf(flag); return index > 0 ? args[index + 1] : undefined; };
  const outDir = option('--out');
  if (!outDir) throw new Error(`--out is required\n\n${USAGE}`);

  const issue = firstJsonObject(fs.readFileSync(input, 'utf8'));
  const fields = issue.fields || {};
  const acField = option('--ac-field') || detectAcceptanceField(issue);
  if (!acField) console.warn('snapshot: no Acceptance Criteria field detected; acceptanceCriteria will be empty');

  const site = option('--site') || (issue.self && issue.self.includes('atlassian.net')
    ? issue.self.replace(/\/rest\/.*$/, '') : '');
  const snapshot = {
    key: issue.key,
    url: site ? `${site.replace(/\/$/, '')}/browse/${issue.key}` : '',
    summary: fields.summary || '',
    status: fields.status?.name || '',
    issueType: fields.issuetype?.name || '',
    project: fields.project?.name || '',
    parent: fields.parent?.key || null,
    descriptionFormat: 'markdown',
    description: asText(fields.description),
    acceptanceCriteriaField: acField,
    acceptanceCriteria: acField ? asText(fields[acField]) : '',
    snapshotAt: new Date().toISOString()
  };

  fs.mkdirSync(outDir, { recursive: true });
  const outFile = path.join(outDir, `${issue.key}.json`);
  fs.writeFileSync(outFile, `${JSON.stringify(snapshot, null, 2)}\n`);
  console.log(`Wrote ${outFile} — description ${snapshot.description.length} chars, AC field ${acField || '(none)'}: ` +
    `${JSON.stringify(snapshot.acceptanceCriteria.slice(0, 60))}`);
}

try {
  main();
} catch (error) {
  console.error(`snapshot: ${error.message}`);
  process.exit(1);
}
