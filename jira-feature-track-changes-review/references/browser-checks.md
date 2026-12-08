# Browser checks

`validate_review.js` covers static problems. These checks cover layout and interaction, which only a real browser can verify. Run them after every build with the integrated browser (`openBrowserPage` + `runPlaywrightCode`) or Playwright.

Replace `STORAGE_KEY` with the config's `storageKey`. Each snippet is the body of a Playwright `page` function and returns a result object.

## 1. Coverage, anchors and overlap (each tab)

```js
const STORAGE_KEY = 'your-storage-key';
await page.evaluate((key) => localStorage.removeItem(key), STORAGE_KEY);
await page.reload();
const tabs = await page.locator('.tabs button').allTextContents();
const results = {};
for (const key of tabs) {
  await page.locator(`.tabs button[data-feature="${key}"]`).click();
  results[key] = await page.evaluate(() => {
    const stage = document.querySelector('.tab-panel.active .review-stage');
    const cards = [...stage.querySelectorAll('.comment-card')];
    const boxes = cards.map((card) => card.getBoundingClientRect());
    const pageRight = stage.querySelector('.word-page').getBoundingClientRect().right;
    const hosts = {};
    cards.forEach((card) => {
      const anchor = stage.querySelector(`[data-change-id="${card.dataset.commentId}"]`);
      const host = anchor.closest('li,td,th,h1,h2,h3,h4,p')?.tagName || '?';
      hosts[host] = (hosts[host] || 0) + 1;
    });
    return {
      cards: cards.length,
      connectors: stage.querySelectorAll('.connector:not(.guide)').length,
      overlaps: boxes.slice(1).filter((box, i) => box.top < boxes[i].bottom - 0.5).length,
      cardsAtTop: cards.filter((card) => parseFloat(card.style.top || '0') === 0).length,
      diagonalsInsideText: [...stage.querySelectorAll('.connector:not(.guide)')].filter((path) =>
        parseFloat(path.getAttribute('d').split(' ')[1]) + stage.getBoundingClientRect().left < pageRight).length,
      anchorHosts: hosts
    };
  });
}
return results;
```

Expect per tab: `cards === connectors`, `overlaps === 0`, `cardsAtTop === 0`, `diagonalsInsideText === 0`, and `anchorHosts` covering every kind of block that has findings (P, LI, TD, H*).

## 2. Accept / Reject change the text, layout stays clean

```js
const STORAGE_KEY = 'your-storage-key';
await page.evaluate((key) => localStorage.removeItem(key), STORAGE_KEY);
await page.reload();
const cards = page.locator('.tab-panel.active .comment-card');
const count = await cards.count();
for (let i = 0; i < count; i++) {
  // Reject the last one to exercise both paths.
  await cards.nth(i).locator(i === count - 1 ? '.reject' : '.accept').evaluate((button) => button.click());
}
const state = await page.evaluate(() => {
  const stage = document.querySelector('.tab-panel.active .review-stage');
  const cards = [...stage.querySelectorAll('.comment-card')];
  const boxes = cards.map((card) => card.getBoundingClientRect());
  const visible = (id) => [...stage.querySelectorAll(`[data-change-id="${id}"]`)]
    .some((node) => getComputedStyle(node).display !== 'none' && node.getClientRects().length);
  return {
    overlaps: boxes.slice(1).filter((box, i) => box.top < boxes[i].bottom - 0.5).length,
    everyAnchorVisible: cards.every((card) => visible(card.dataset.commentId)),
    visibleAcceptedDeletes: [...stage.querySelectorAll('.tracked-delete.change-accepted')]
      .filter((node) => getComputedStyle(node).display !== 'none').length,
    visibleRejectedInserts: [...stage.querySelectorAll('.tracked-insert.change-rejected, .tracked-insert-row.change-rejected')]
      .filter((node) => getComputedStyle(node).display !== 'none').length,
    openChangeBars: stage.querySelectorAll('.doc-block.has-change:not(.changes-complete)').length
  };
});
await page.evaluate((key) => localStorage.removeItem(key), STORAGE_KEY);
return state;
```

Expect `overlaps 0`, `everyAnchorVisible true`, both `visible…` counts `0`, `openChangeBars 0`.

## 3. Reply expansion re-flows balloons immediately

Measure without waiting for frames: layout must be synchronous on interaction.

```js
const first = page.locator('.tab-panel.active .comment-card').first();
await first.locator('summary').evaluate((summary) => summary.click());
return page.evaluate(() => {
  const [a, b] = [...document.querySelectorAll('.tab-panel.active .comment-card')].slice(0, 2)
    .map((card) => card.getBoundingClientRect());
  return { gapBetweenFirstTwo: Math.round(b.top - a.bottom) };
});
```

Expect `gapBetweenFirstTwo >= 10`. Repeat after switching tabs back and forth.

## 4. Display modes and export

```js
await page.selectOption('#markup-mode', 'original');
const original = await page.evaluate(() => [...document.querySelectorAll('.tab-panel.active .tracked-insert, .tab-panel.active .tracked-insert-row')]
  .filter((node) => getComputedStyle(node).display !== 'none').length);
await page.selectOption('#markup-mode', 'all');
const text = await page.evaluate(() => window.trackChangesReview.buildReviewResult());
return {
  insertsVisibleInOriginal: original,
  exportedItems: (text.match(/^### /gm) || []).length,
  hasRules: text.includes('## How to apply')
};
```

Expect `insertsVisibleInOriginal 0` and `exportedItems` equal to the number of review items.

## Visual check

Take one screenshot of the first changed paragraph and one of a table with inserted rows. Confirm by eye: author-coloured underline/strikethrough with no background fill, a change bar in the left margin, dotted guide lines running to the page margin, white balloons in the right rail.
