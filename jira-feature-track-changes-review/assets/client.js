(() => {
  'use strict';

  const meta = JSON.parse(document.getElementById('review-meta').textContent);
  const itemsById = Object.fromEntries(meta.items.map((item) => [item.id, item]));
  const sourcesById = Object.fromEntries((meta.sources || []).map((source) => [source.id, source]));
  const featureByKey = Object.fromEntries(meta.features.map((feature) => [feature.key, feature]));
  const STATUS_LABEL = { accepted: 'ACCEPTED', rejected: 'REJECTED' };

  const load = () => {
    try { return JSON.parse(localStorage.getItem(meta.storageKey) || '{}'); } catch { return {}; }
  };
  const save = (data) => localStorage.setItem(meta.storageKey, JSON.stringify(data));
  const decisionStore = (data) => (data._decisions && typeof data._decisions === 'object' ? data._decisions : {});
  const decisionById = Object.fromEntries((meta.openDecisions || []).map((d) => [d.id, d]));
  const DECISION_STATUS_LABEL = { decided: 'DECIDED', deferred: 'DEFERRED' };
  const sel = (id) => `[data-change-id="${CSS.escape(id)}"]`;
  const unique = (values) => values.filter((value, index) => values.indexOf(value) === index);

  let activeIndex = -1;
  let activeId = null;
  let hoveredId = null;
  let layoutFrame = 0;
  const GAP = 10;
  const MIN_TOP = 4;
  const scheduleLayout = () => {
    cancelAnimationFrame(layoutFrame);
    layoutFrame = requestAnimationFrame(layoutComments);
  };

  const activeStage = () => document.querySelector('.tab-panel.active .review-stage');
  const cardIds = (stage) => [...stage.querySelectorAll('.comment-card')].map((card) => card.dataset.commentId);

  // Accepted/rejected changes hide some of their nodes, so a connector must always use a visible one.
  function anchorFor(id, stage) {
    const candidates = [...stage.querySelectorAll(
      `.tracked-insert${sel(id)},.tracked-context${sel(id)},.tracked-delete${sel(id)}`)];
    return candidates.find((node) => getComputedStyle(node).display !== 'none' && node.getClientRects().length > 0)
      || candidates[0];
  }

  function updateConnectorHighlight(stage) {
    if (!stage) return;
    const svg = stage.querySelector('.connectors');
    svg.querySelectorAll('[data-connector-id]').forEach((el) => {
      const id = el.dataset.connectorId;
      el.classList.toggle('is-active', id === activeId);
      el.classList.toggle('is-hover', id === hoveredId);
    });
    // Bring active/hovered connectors to the top of the SVG stacking order.
    [hoveredId, activeId].filter(Boolean).forEach((id) => {
      svg.querySelectorAll(`[data-connector-id="${CSS.escape(id)}"]`).forEach((el) => svg.appendChild(el));
    });
  }

  function setActive(id, { scroll = false } = {}) {
    const stage = activeStage();
    if (!stage) return;
    activeId = id || null;
    const ids = cardIds(stage);
    activeIndex = id ? ids.indexOf(id) : -1;
    stage.querySelectorAll('.comment-card.active').forEach((card) => card.classList.remove('active'));
    stage.querySelectorAll('.anchor-active').forEach((node) => node.classList.remove('anchor-active'));
    if (id) {
      stage.querySelector(`.comment-card[data-comment-id="${CSS.escape(id)}"]`)?.classList.add('active');
      stage.querySelectorAll(sel(id)).forEach((node) => node.classList.add('anchor-active'));
      if (scroll) {
        anchorFor(id, stage)?.scrollIntoView({ behavior: 'smooth', block: 'center' });
      }
    }
    layoutComments();
  }

  function layoutComments() {
    document.querySelectorAll('.review-stage').forEach((stage) => {
      if (stage.offsetParent === null) return;
      const rail = stage.querySelector('.comment-rail');
      const svg = stage.querySelector('.connectors');
      const page = stage.querySelector('.word-page');
      const stageRect = stage.getBoundingClientRect();
      const cards = [...stage.querySelectorAll('.comment-card')].filter(
        (card) => getComputedStyle(card).position === 'absolute');
      svg.innerHTML = '';
      if (!cards.length) return;

      const entries = cards.map((card) => {
        const id = card.dataset.commentId;
        const anchor = anchorFor(id, stage);
        const rects = anchor ? anchor.getClientRects() : [];
        const anchorRect = anchor ? (rects.length ? rects[rects.length - 1] : anchor.getBoundingClientRect()) : null;
        const desiredTop = anchor ? Math.max(MIN_TOP, anchor.getBoundingClientRect().top - stageRect.top - 10) : MIN_TOP;
        return { card, id, anchor, anchorRect, desiredTop, height: card.offsetHeight, top: desiredTop };
      });

      // Anchor-centered layout: keep the active card aligned with its text anchor and push neighbors cleanly.
      const focusIdx = entries.findIndex((entry) => entry.id === activeId);
      if (focusIdx >= 0) {
        entries[focusIdx].top = entries[focusIdx].desiredTop;
        for (let i = focusIdx - 1; i >= 0; i--) {
          const maxTop = entries[i + 1].top - entries[i].height - GAP;
          entries[i].top = Math.min(entries[i].desiredTop, maxTop);
        }
        if (entries[0].top < MIN_TOP) {
          const shift = MIN_TOP - entries[0].top;
          for (let i = 0; i <= focusIdx; i++) entries[i].top += shift;
        }
        for (let i = focusIdx + 1; i < entries.length; i++) {
          const minTop = entries[i - 1].top + entries[i - 1].height + GAP;
          entries[i].top = Math.max(entries[i].desiredTop, minTop);
        }
      } else {
        let nextTop = MIN_TOP;
        for (const entry of entries) {
          entry.top = Math.max(entry.desiredTop, nextTop);
          nextTop = entry.top + entry.height + GAP;
        }
      }

      // Word-style routing: dotted horizontally to the page margin, then solid to the balloon.
      const marginX = page.getBoundingClientRect().right - stageRect.left + 6;
      let maxBottom = 0;
      const activeSvgParts = [];
      for (const entry of entries) {
        entry.card.style.top = `${entry.top}px`;
        maxBottom = Math.max(maxBottom, entry.top + entry.height + GAP);
        if (!entry.anchorRect) continue;
        const cardRect = entry.card.getBoundingClientRect();
        const x1 = entry.anchorRect.right - stageRect.left;
        const y1 = entry.anchorRect.bottom - stageRect.top;
        const x2 = cardRect.left - stageRect.left;
        const y2 = cardRect.top - stageRect.top + Math.min(20, entry.height / 2);
        const cls = entry.id === activeId ? ' is-active' : (entry.id === hoveredId ? ' is-hover' : '');
        const attr = `data-connector-id="${escapeHtml(entry.id)}"`;
        const markup =
          `<path ${attr} class="connector guide${cls}" d="M ${x1} ${y1} L ${marginX} ${y1}"/>` +
          `<path ${attr} class="connector${cls}" d="M ${marginX} ${y1} L ${x2 - 10} ${y2} L ${x2} ${y2}"/>` +
          `<circle ${attr} class="connector-dot${cls}" cx="${x1}" cy="${y1}" r="2.5"/>`;
        if (cls) activeSvgParts.push(markup);
        else svg.insertAdjacentHTML('beforeend', markup);
      }
      if (activeSvgParts.length) svg.insertAdjacentHTML('beforeend', activeSvgParts.join(''));
      rail.style.minHeight = `${Math.max(page.offsetHeight, maxBottom)}px`;
    });
  }

  function escapeHtml(value) {
    return String(value).replace(/[&<>]/g, (char) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' }[char]));
  }

  function applyState() {
    const data = load();
    document.querySelectorAll('.review-stage').forEach((stage) => {
      cardIds(stage).forEach((id) => {
        const state = data[id] || {};
        stage.querySelectorAll(sel(id)).forEach((node) => {
          node.classList.toggle('change-accepted', state.status === 'accepted');
          node.classList.toggle('change-rejected', state.status === 'rejected');
        });
        const card = stage.querySelector(`.comment-card[data-comment-id="${CSS.escape(id)}"]`);
        card.classList.toggle('resolved', !!state.resolved);
        card.classList.toggle('decided', !!state.status);
        card.classList.toggle('status-accepted', state.status === 'accepted');
        card.classList.toggle('status-rejected', state.status === 'rejected');
        const pill = card.querySelector('.status-pill');
        if (pill) pill.textContent = state.status === 'accepted' ? 'Accepted' : (state.status === 'rejected' ? 'Rejected' : '');
        const hint = card.querySelector('.card-hint');
        if (hint) {
          const replies = state.replies?.length || 0;
          hint.textContent = replies ? `${replies} repl${replies === 1 ? 'y' : 'ies'} · Details` : 'Details';
        }
        card.querySelector('.resolve').textContent = state.resolved ? 'Reopen' : 'Resolve';
        card.querySelector('.accept').classList.toggle('selected', state.status === 'accepted');
        card.querySelector('.reject').classList.toggle('selected', state.status === 'rejected');
        card.querySelector('.thread').innerHTML = (state.replies || [])
          .map((reply) => `<div class="reply"><b>You</b>${escapeHtml(reply)}</div>`).join('');
      });
      stage.querySelectorAll('.doc-block.has-change').forEach((block) => {
        const ids = unique([...block.querySelectorAll('[data-change-id]')].map((node) => node.dataset.changeId));
        block.classList.toggle('changes-complete', ids.length > 0 && ids.every((id) => data[id]?.status));
      });
    });
    const decided = meta.items.filter((item) => data[item.id]?.status).length;
    const decisions = meta.openDecisions || [];
    const dStore = decisionStore(data);
    const decidedDecisions = decisions.filter((d) => dStore[d.id]?.status === 'decided' || dStore[d.id]?.choice).length;
    document.getElementById('review-progress').textContent = decisions.length
      ? `${decided}/${meta.items.length} changes · ${decidedDecisions}/${decisions.length} decisions`
      : `${decided}/${meta.items.length} decided`;
    const badge = document.getElementById('od-tab-badge');
    if (badge) badge.textContent = `${decidedDecisions}/${decisions.length}`;
    applyDecisionState(dStore);
    // Synchronous: frame callbacks are deferred while the page is in the background.
    layoutComments();
    renderPane(data);
  }

  function applyDecisionState(dStore) {
    document.querySelectorAll('.od-card').forEach((card) => {
      const id = card.dataset.decisionId;
      const state = dStore[id] || {};
      const status = state.status || (state.choice ? 'decided' : 'open');
      card.classList.toggle('is-decided', status === 'decided');
      card.classList.toggle('is-deferred', status === 'deferred');
      const pill = card.querySelector('[data-od-status]');
      if (pill) pill.textContent = DECISION_STATUS_LABEL[status] || 'OPEN';
      card.querySelector('.od-decide')?.classList.toggle('selected', status === 'decided');
      card.querySelector('.od-defer')?.classList.toggle('selected', status === 'deferred');
      card.querySelectorAll('.od-option').forEach((opt) => {
        const input = opt.querySelector('input[type="radio"]');
        const checked = input.value === state.choice;
        input.checked = checked;
        opt.classList.toggle('selected', checked);
      });
      const note = card.querySelector('.od-note');
      if (note && document.activeElement !== note && note.value !== (state.note || '')) {
        note.value = state.note || '';
      }
    });
  }

  function updateDecision(id, patch) {
    const data = load();
    const dStore = { ...decisionStore(data) };
    const next = patch(dStore[id] || {});
    if (next === null) delete dStore[id];
    else dStore[id] = { ...(dStore[id] || {}), ...next };
    data._decisions = dStore;
    save(data);
    applyState();
  }

  function update(id, patch) {
    const data = load();
    data[id] = { ...(data[id] || {}), ...patch(data[id] || {}) };
    save(data);
    applyState();
  }

  function navigate(step) {
    const stage = activeStage();
    const ids = cardIds(stage);
    if (!ids.length) return;
    activeIndex = (activeIndex + step + ids.length) % ids.length;
    setActive(ids[activeIndex], { scroll: true });
  }

  function textOf(stage, selector, id) {
    return [...stage.querySelectorAll(`${selector}${sel(id)}`)].map((node) => node.textContent.trim()).filter(Boolean);
  }

  function renderPane(data) {
    const paneDecisions = document.getElementById('pane-decisions');
    if (paneDecisions && meta.openDecisions?.length) {
      const dStore = decisionStore(data);
      paneDecisions.innerHTML = meta.openDecisions.map((d) => {
        const state = dStore[d.id] || {};
        const status = state.status || (state.choice ? 'decided' : 'open');
        const chosen = d.options?.find((o) => o.id === state.choice);
        const tag = DECISION_STATUS_LABEL[status] || 'OPEN';
        return `<li><strong>[${tag}] ${escapeHtml(d.code)}:</strong> ${escapeHtml(d.title)}` +
          `${chosen ? `<br><em>Option: ${escapeHtml(chosen.label)}</em>` : ''}` +
          `${state.note ? `<br>Note: ${escapeHtml(state.note)}` : ''}</li>`;
      }).join('');
    }
    const lines = meta.items.filter((item) => {
      const state = data[item.id];
      return state && (state.status || state.resolved || state.replies?.length);
    }).map((item) => {
      const state = data[item.id];
      return `[${item.feature}] ${item.title}\n  ${STATUS_LABEL[state.status] || 'PENDING'}` +
        `${state.resolved ? ' · resolved' : ''}${state.replies?.length ? `\n  Replies: ${state.replies.join(' | ')}` : ''}`;
    });
    document.getElementById('review-summary').textContent = lines.join('\n\n') || 'No reviewed changes yet.';
  }

  function formatRationaleText(rationale) {
    if (rationale && typeof rationale === 'object' && !Array.isArray(rationale)) {
      return [['source', 'Source'], ['gap', 'Gap'], ['action', 'Action']]
        .filter(([key]) => rationale[key])
        .map(([key, label]) => `${label}: ${Array.isArray(rationale[key]) ? rationale[key].join('; ') : rationale[key]}`)
        .join(' | ');
    }
    return String(rationale || '');
  }

  // Agent-facing export: decisions first, then each item with exact original / proposed text.
  function buildReviewResult() {
    const data = load();
    const count = (status) => meta.items.filter((item) => (data[item.id]?.status || 'pending') === status).length;
    const out = [
      `# ${meta.title} — Reviewed Jira Update Instructions`, '',
      `Generated: ${new Date().toISOString()}`,
      `Summary: ${meta.items.length} review items · ${count('accepted')} accepted · ${count('rejected')} rejected · ${count('pending')} pending`, '',
      '## How to apply', '',
      '1. Apply ACCEPTED items only, using the exact "Proposed" text at the "Original"/"Anchor" location.',
      '2. Leave REJECTED items exactly as the original Jira text.',
      '3. Do not apply PENDING items; list them back to the user for a decision.',
      '4. Reviewer replies override or refine the proposed text when they conflict.',
      '5. Description items go to the Description field; Acceptance Criteria items go to the named AC field.',
      '6. Preserve all other Jira content, Markdown, tables, links and mentions.',
      '7. After updating, re-read each issue and report the exact changes applied per item id.', ''
    ];
    meta.features.forEach((feature) => {
      const stage = document.querySelector(`.review-stage[data-feature="${CSS.escape(feature.key)}"]`);
      out.push(`## ${feature.key} — ${feature.summary}`, feature.url || '', '');
      cardIds(stage).forEach((id, index) => {
        const item = itemsById[id];
        const state = data[id] || {};
        const field = item.field === 'acceptanceCriteria'
          ? `Acceptance Criteria (${feature.acceptanceCriteriaField})` : 'Description';
        const original = textOf(stage, '.tracked-delete', id);
        const anchor = textOf(stage, '.tracked-context', id);
        const proposed = unique(textOf(stage, '.tracked-insert', id));
        const evidence = (item.evidence || []).map((entry) =>
          `${sourcesById[entry.source]?.label || entry.source} (${entry.confidence || 'unrated'})`).join('; ');
        out.push(`### ${index + 1}. [${STATUS_LABEL[state.status] || 'PENDING'}] ${item.title}`, '',
          `- Item id: ${id}`, `- Field: ${field}`, `- Operation: ${item.op}`);
        if (item.severity) out.push(`- Severity: ${item.severity}`);
        if (original.length) out.push(`- Original: ${original.join(' ')}`);
        if (anchor.length) out.push(`- Anchor: ${anchor.join(' ')}`);
        if (proposed.length) out.push(`- Proposed: ${proposed.join(item.op === 'appendBlock' ? ' | ' : ' ')}`);
        out.push(`- Rationale: ${formatRationaleText(item.rationale)}`);
        if (evidence) out.push(`- Evidence: ${evidence}`);
        out.push(`- Resolved: ${state.resolved ? 'yes' : 'no'}`);
        if (state.replies?.length) out.push(`- Reviewer replies: ${state.replies.join(' | ')}`);
        out.push('');
      });
    });
    if (meta.openDecisions?.length) {
      const dStore = decisionStore(data);
      const decidedCount = meta.openDecisions.filter((d) => (dStore[d.id]?.status === 'decided' || dStore[d.id]?.choice)).length;
      out.push(`## Open decisions (${decidedCount}/${meta.openDecisions.length} decided)`, '');
      meta.openDecisions.forEach((d) => {
        const entry = typeof d === 'string' ? { id: '', code: '', title: d, options: [] } : d;
        const state = dStore[entry.id] || {};
        const status = state.status || (state.choice ? 'decided' : 'open');
        const tag = DECISION_STATUS_LABEL[status] || 'OPEN';
        const chosen = (entry.options || []).find((o) => o.id === state.choice);
        out.push(`#### ${entry.code ? `${entry.code}. ` : ''}[${tag}] ${entry.title}`, '');
        if (entry.scope?.length) out.push(`- Scope: ${entry.scope.join(', ')}`);
        if (entry.owner) out.push(`- Owner: ${entry.owner}`);
        if (entry.context) {
          out.push(`- Context: ${Array.isArray(entry.context) ? entry.context.join('; ') : entry.context}`);
        }
        if (chosen) out.push(`- Selected option: ${chosen.label}${chosen.detail ? ` — ${chosen.detail}` : ''}`);
        if (state.note?.trim()) out.push(`- Reviewer decision / note: ${state.note.trim()}`);
        if (!chosen && !state.note?.trim()) out.push('- Reviewer decision / note: (none yet)');
        out.push('');
      });
    }
    return out.join('\n');
  }

  async function copyText(text) {
    try {
      await navigator.clipboard.writeText(text);
    } catch {
      // file:// pages may not get clipboard permission; fall back to a hidden textarea.
      const area = document.createElement('textarea');
      area.value = text;
      area.style.position = 'fixed';
      area.style.opacity = '0';
      document.body.appendChild(area);
      area.select();
      const ok = document.execCommand('copy');
      area.remove();
      if (!ok) throw new Error('copy failed');
    }
  }

  function activate(key) {
    const isDecisions = key === 'open-decisions';
    document.querySelectorAll('.tabs button').forEach((tab) => {
      const match = isDecisions ? tab.dataset.tab === 'open-decisions' : tab.dataset.feature === key;
      tab.classList.toggle('active', match);
    });
    document.querySelectorAll('.tab-panel').forEach((panel) =>
      panel.classList.toggle('active', !isDecisions && panel.dataset.feature === key));
    document.querySelectorAll('.decisions-panel').forEach((panel) =>
      panel.classList.toggle('active', isDecisions));
    activeIndex = -1;
    activeId = null;
    hoveredId = null;
    document.querySelectorAll('.comment-card.active').forEach((card) => card.classList.remove('active'));
    document.querySelectorAll('.anchor-active').forEach((node) => node.classList.remove('anchor-active'));
    window.scrollTo({ top: 0 });
    if (!isDecisions) layoutComments();
  }

  function bind() {
    const resizeObserver = new ResizeObserver(scheduleLayout);
    document.querySelectorAll('.comment-card').forEach((card) => {
      const id = card.dataset.commentId;
      resizeObserver.observe(card);
      card.addEventListener('click', (event) => {
        if (event.target.closest('button, a, textarea, summary, details')) return;
        setActive(activeId === id ? null : id);
      });
      card.addEventListener('mouseenter', () => {
        hoveredId = id;
        updateConnectorHighlight(activeStage());
      });
      card.addEventListener('mouseleave', () => {
        if (hoveredId === id) hoveredId = null;
        updateConnectorHighlight(activeStage());
      });
      card.querySelector('details').addEventListener('toggle', (event) => {
        if (event.target.open && activeId !== id) setActive(id);
        else layoutComments();
      });
      card.querySelector('.accept').addEventListener('click', (event) => {
        event.stopPropagation();
        update(id, (state) => ({ status: state.status === 'accepted' ? undefined : 'accepted' }));
      });
      card.querySelector('.reject').addEventListener('click', (event) => {
        event.stopPropagation();
        update(id, (state) => ({ status: state.status === 'rejected' ? undefined : 'rejected' }));
      });
      card.querySelector('.resolve').addEventListener('click', (event) => {
        event.stopPropagation();
        update(id, (state) => ({ resolved: !state.resolved }));
      });
      card.querySelector('.add-reply').addEventListener('click', (event) => {
        event.stopPropagation();
        const area = card.querySelector('textarea');
        const reply = area.value.trim();
        if (!reply) return;
        area.value = '';
        update(id, (state) => ({ replies: [...(state.replies || []), reply] }));
      });
    });
    document.querySelectorAll('.word-page [data-change-id]').forEach((node) => {
      const id = node.dataset.changeId;
      node.addEventListener('click', (event) => {
        if (event.target.closest('a')) return;
        event.stopPropagation();
        setActive(id);
      });
      node.addEventListener('mouseenter', () => {
        hoveredId = id;
        updateConnectorHighlight(activeStage());
      });
      node.addEventListener('mouseleave', () => {
        if (hoveredId === id) hoveredId = null;
        updateConnectorHighlight(activeStage());
      });
    });
    document.querySelectorAll('.tabs button').forEach((tab) => tab.addEventListener('click', () =>
      activate(tab.dataset.tab === 'open-decisions' ? 'open-decisions' : tab.dataset.feature)));
    document.querySelectorAll('.od-card').forEach((card) => {
      const id = card.dataset.decisionId;
      card.querySelectorAll('input[type="radio"]').forEach((input) => {
        input.addEventListener('change', () => updateDecision(id, () => ({ choice: input.value, status: 'decided' })));
      });
      card.querySelector('.od-decide')?.addEventListener('click', () =>
        updateDecision(id, (state) => ({ status: state.status === 'decided' ? 'open' : 'decided' })));
      card.querySelector('.od-defer')?.addEventListener('click', () =>
        updateDecision(id, (state) => ({ status: state.status === 'deferred' ? 'open' : 'deferred' })));
      card.querySelector('.od-clear')?.addEventListener('click', () => updateDecision(id, () => null));
      card.querySelector('.od-note')?.addEventListener('input', (event) => {
        const value = event.target.value;
        updateDecision(id, (state) => ({ note: value, status: state.status || (value.trim() ? 'decided' : 'open') }));
      });
    });
    document.getElementById('markup-mode').addEventListener('change', (event) => {
      document.body.classList.toggle('mode-original', event.target.value === 'original');
      document.body.classList.toggle('mode-no-markup', event.target.value === 'none');
      layoutComments();
    });
    const expandBtn = document.getElementById('toggle-expand-all');
    if (expandBtn) {
      expandBtn.addEventListener('click', () => {
        const expanded = document.body.classList.toggle('rail-expanded');
        expandBtn.setAttribute('aria-pressed', String(expanded));
        expandBtn.textContent = expanded ? 'Compact' : 'Expand All';
        layoutComments();
      });
    }
    document.getElementById('next-change').addEventListener('click', () => navigate(1));
    document.getElementById('prev-change').addEventListener('click', () => navigate(-1));
    document.getElementById('copy-review-result').addEventListener('click', async () => {
      const state = document.getElementById('copy-review-state');
      try {
        await copyText(buildReviewResult());
        state.textContent = 'Copied';
      } catch {
        state.textContent = 'Copy failed';
      }
      setTimeout(() => { state.textContent = ''; }, 2500);
    });
    const pane = document.getElementById('review-pane');
    document.getElementById('review-pane-toggle').addEventListener('click', () => pane.classList.toggle('open'));
    document.getElementById('close-pane').addEventListener('click', () => pane.classList.remove('open'));
    window.addEventListener('resize', scheduleLayout);
  }

  window.trackChangesReview = { buildReviewResult, applyState, layoutComments, featureByKey };
  bind();
  activate(meta.features[0].key);
  applyState();
})();
