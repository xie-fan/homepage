import test from 'node:test';
import assert from 'node:assert/strict';
import {
  normalizeURL,
  normalizeServerOrigin,
  searchBookmarks,
  moveBookmark,
  defaultLayout,
  collectPanes,
  splitPane,
  removePane,
  resizeSplitPair,
  equalizeSplitPair,
  equalizeAllSplits,
  swapPanes,
  applyLayoutPreset,
  detectPresetId,
  updatePane,
  cleanLayoutForSave,
  moveBookmarkInRegions,
  upsertBookmarkInRegion,
  materializeBookmarksForLayout,
  canSplitPane,
  MAX_LAYOUT_REGIONS,
  normalizeHexColor,
  backgroundToneForColor,
  resolveEffectiveFit,
  aspectMismatchRatio,
  computeCoverPanPosition,
  backgroundImageCSS,
  type Bookmark,
  type LayoutNode,
} from './logic.ts';

test('search relevance, OR tags, stable order and moves', () => {
  const bookmarks: Bookmark[] = [
    { id: '1', title: '工具集合', url: 'https://example.com/github', icon: '', tags: ['工具'] },
    { id: '2', title: 'GitHub', url: 'https://github.com', icon: '', tags: ['开发', 'AI'] },
    { id: '3', title: 'GitHub 文档', url: 'https://docs.github.com', icon: '', tags: ['开发'] },
    { id: '4', title: '设计工具', url: 'https://figma.com', icon: '', tags: ['设计'] },
  ];
  assert.deepEqual(searchBookmarks(bookmarks, 'GITHUB', []).map(b => b.id), ['2', '3', '1']);
  assert.deepEqual(searchBookmarks(bookmarks, '', ['AI', '设计']).map(b => b.id), ['2', '4']);
  assert.deepEqual(searchBookmarks(bookmarks, 'github', ['开发']).map(b => b.id), ['2', '3']);
  assert.deepEqual(searchBookmarks(bookmarks, 'github 文档', []).map(b => b.id), ['3']);
  assert.deepEqual(searchBookmarks(bookmarks, '不存在', []), []);
  assert.deepEqual(moveBookmark(bookmarks, '1', 3).map(b => b.id), ['2', '3', '4', '1']);
  assert.equal(bookmarks[0].id, '1');
  assert.equal(normalizeURL('example.com/a?q=1#part'), 'https://example.com/a?q=1#part');
  assert.throws(() => normalizeURL('javascript:alert(1)'));
  assert.throws(() => normalizeURL('https://user:password@example.com'));
  assert.equal(normalizeServerOrigin('bookmarks.example.com/foo/bar/'), 'https://bookmarks.example.com');
  assert.equal(normalizeServerOrigin('127.0.0.1:8080/'), 'http://127.0.0.1:8080');
  assert.equal(normalizeServerOrigin('192.168.1.10:8080'), 'http://192.168.1.10:8080');
  assert.equal(normalizeServerOrigin('localhost:18080/api'), 'http://localhost:18080');
  assert.equal(normalizeServerOrigin('https://home.test:8443/'), 'https://home.test:8443');
  assert.throws(() => normalizeServerOrigin(''));
  assert.throws(() => normalizeServerOrigin('ftp://home.test'));
  assert.throws(() => normalizeServerOrigin('https://u:p@home.test'));
});

test('split tree operations: split, flatten, remove, resize, equalize, swap and limits', () => {
  let seq = 0;
  const makeId = () => `n${++seq}`;

  const root = defaultLayout();
  assert.equal(detectPresetId(root), 'single');

  const s1 = splitPane(root, 'main', 'horizontal', makeId);
  assert.equal(s1.layout.type, 'split');
  assert.equal(collectPanes(s1.layout).length, 2);
  assert.equal(detectPresetId(s1.layout), 'cols-2');

  // Same-direction split inserts as direct sibling instead of nesting.
  const s2 = splitPane(s1.layout, s1.createdId!, 'horizontal', makeId);
  assert.equal(s2.layout.type, 'split');
  assert.equal(s2.layout.children.length, 3);
  assert.deepEqual(s2.layout.sizes, [50, 25, 25]);

  // Equalize all splits to 3 columns.
  const eq = equalizeAllSplits(s2.layout);
  assert.equal(detectPresetId(eq), 'cols-3');

  // Resize pair clamps and snaps.
  const resized = resizeSplitPair(s1.layout, s1.layout.id, 0, 34, true);
  assert.equal(resized.type, 'split');
  assert.deepEqual(resized.sizes, [33.33, 66.67]);
  const clamped = resizeSplitPair(s1.layout, s1.layout.id, 0, 2, false);
  assert.equal(clamped.type, 'split');
  assert.deepEqual(clamped.sizes, [12, 88]);
  const reEq = equalizeSplitPair(clamped, clamped.id, 0);
  assert.equal(reEq.type, 'split');
  assert.deepEqual(reEq.sizes, [50, 50]);

  // Swap preserves IDs/titles while exchanging positions.
  const titled = updatePane(updatePane(s1.layout, 'main', { title: ' 工作 ' }), s1.createdId!, {
    title: '娱乐',
    columns: 4,
    rows: 5,
  });
  const swapped = swapPanes(titled, 'main', s1.createdId!);
  assert.deepEqual(collectPanes(swapped).map(p => p.id), [s1.createdId!, 'main']);
  const cleaned = cleanLayoutForSave(swapped);
  assert.equal(collectPanes(cleaned)[1].title, '工作');
  assert.equal(collectPanes(cleaned)[0].columns, 4);
  assert.equal(collectPanes(cleaned)[0].rows, 5);

  // Removing returns adjacent fallback and collapses single-child split.
  const removed = removePane(s2.layout, s1.createdId!);
  assert.ok(removed);
  assert.equal(removed.fallbackId, 'main');
  assert.equal(collectPanes(removed.layout).length, 2);
  const removedLast = removePane(removed.layout, s2.createdId!);
  assert.ok(removedLast);
  assert.equal(removedLast.layout.type, 'pane');
  assert.equal(removePane(removedLast.layout, 'main'), null);

  // Max region limit.
  let big: LayoutNode = defaultLayout();
  for (let i = 1; i < MAX_LAYOUT_REGIONS; i++) {
    const panes = collectPanes(big);
    big = splitPane(big, panes[panes.length - 1].id, 'horizontal', makeId).layout;
  }
  assert.equal(collectPanes(big).length, MAX_LAYOUT_REGIONS);
  assert.equal(canSplitPane(big, 'main', 'horizontal'), false);
});

test('presets preserve existing panes and region bookmark moves stay independent', () => {
  let seq = 0;
  const makeId = () => `p${++seq}`;

  const twoCols = applyLayoutPreset('cols-2', defaultLayout(), [], makeId);
  const twoPanes = collectPanes(twoCols);
  const named = updatePane(updatePane(twoCols, twoPanes[0].id, { title: '左侧' }), twoPanes[1].id, { title: '右侧' });

  const left1Right2 = applyLayoutPreset('left-1-right-2', named, [], makeId);
  assert.equal(detectPresetId(left1Right2), 'left-1-right-2');
  const threePanes = collectPanes(left1Right2);
  assert.equal(threePanes[0].title, '左侧');
  assert.equal(threePanes[1].title, '右侧');

  // Switching to single then back with preserved pool remembers original pane IDs.
  const single = applyLayoutPreset('single', left1Right2, threePanes, makeId);
  assert.equal(detectPresetId(single), 'single');
  const restored = applyLayoutPreset('cols-3', single, threePanes, makeId);
  assert.deepEqual(collectPanes(restored).map(p => p.id), threePanes.map(p => p.id));

  // Cross-region & intra-region moves.
  const r1 = twoPanes[0].id;
  const r2 = twoPanes[1].id;
  const bookmarks: Bookmark[] = [
    { id: 'b1', title: 'A', url: 'https://a.test', icon: '', tags: [], regionId: r1 },
    { id: 'b2', title: 'B', url: 'https://b.test', icon: '', tags: [], regionId: r1 },
    { id: 'b3', title: 'C', url: 'https://c.test', icon: '', tags: [], regionId: r2 },
  ];
  const reordered = moveBookmarkInRegions(bookmarks, 'b1', r1, 'b2', twoPanes);
  assert.deepEqual(reordered.map(b => `${b.regionId}:${b.id}`), [`${r1}:b2`, `${r1}:b1`, `${r2}:b3`]);

  const crossed = moveBookmarkInRegions(reordered, 'b2', r2, 'b3', twoPanes);
  assert.deepEqual(crossed.map(b => `${b.regionId}:${b.id}`), [`${r1}:b1`, `${r2}:b2`, `${r2}:b3`]);

  const inserted = upsertBookmarkInRegion(
    crossed,
    { id: 'b4', title: 'D', url: 'https://d.test', icon: '', tags: [] },
    r2,
    1,
    twoPanes,
  );
  assert.deepEqual(inserted.map(b => `${b.regionId}:${b.id}`), [`${r1}:b1`, `${r2}:b2`, `${r2}:b4`, `${r2}:b3`]);

  // Materializing onto single pane moves displaced bookmarks safely and restores via overrides.
  const overrides = new Map(inserted.map(b => [b.id, b.regionId!]));
  const collapsed = materializeBookmarksForLayout(inserted, single, overrides);
  assert.equal(collapsed.movedCount, 3);
  assert.ok(collapsed.bookmarks.every(b => b.regionId === r1));
  const reopened = materializeBookmarksForLayout(collapsed.bookmarks, twoCols, overrides);
  assert.equal(reopened.bookmarks.filter(b => b.regionId === r2).length, 3);
});

test('background color contrast, aspect mismatch, and cover crop panning math', () => {
  assert.equal(normalizeHexColor('#ABC'), '#aabbcc');
  assert.equal(normalizeHexColor('1E293B'), '#1e293b');
  assert.equal(normalizeHexColor('#12345'), null);
  assert.equal(normalizeHexColor('rgb(0,0,0)'), null);

  assert.equal(backgroundToneForColor('#f7f8fa'), 'light');
  assert.equal(backgroundToneForColor('#14181f'), 'dark');
  assert.equal(backgroundToneForColor('#285fde'), 'dark');
  assert.equal(backgroundToneForColor('#ffe066'), 'light');

  assert.equal(resolveEffectiveFit({ fit: '' }, { mode: 'image', fit: 'contain' }), 'contain');
  assert.equal(resolveEffectiveFit({ fit: 'cover' }, { mode: 'image', fit: 'contain' }), 'cover');
  assert.equal(resolveEffectiveFit({ fit: '' }, undefined), 'cover');

  assert.equal(aspectMismatchRatio(1920, 1080, 1440, 810), 1);
  assert.ok(aspectMismatchRatio(1080, 1920, 1920, 1080) > 3.1);

  // Portrait image (100x200) inside 200x200 square box at zoom=1 -> scaled to 200x400 -> overflowY = 200.
  // Dragging upward by 50px moves posY from 50% to 75%, while posX stays locked at 50%.
  const panned = computeCoverPanPosition({
    naturalW: 100,
    naturalH: 200,
    boxW: 200,
    boxH: 200,
    zoom: 1,
    startPosX: 50,
    startPosY: 50,
    deltaX: 30,
    deltaY: -50,
  });
  assert.deepEqual(panned, { posX: 50, posY: 75 });

  // Zooming to 2x on same image creates horizontal overflow too (400 - 200 = 200).
  const zoomedPan = computeCoverPanPosition({
    naturalW: 100,
    naturalH: 200,
    boxW: 200,
    boxH: 200,
    zoom: 2,
    startPosX: 50,
    startPosY: 50,
    deltaX: 100,
    deltaY: 0,
  });
  assert.deepEqual(zoomedPan, { posX: 0, posY: 50 });

  assert.deepEqual(backgroundImageCSS({ fit: 'contain', posX: 10, posY: 20, zoom: 1.8 }), {
    objectFit: 'contain',
    objectPosition: '50% 50%',
  });
  assert.deepEqual(backgroundImageCSS({ fit: 'cover', posX: 25, posY: 75, zoom: 1.5 }), {
    objectFit: 'cover',
    objectPosition: '25% 75%',
    transform: 'scale(1.5)',
    transformOrigin: '25% 75%',
  });
});
