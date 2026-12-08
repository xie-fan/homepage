import { chromium } from '@playwright/test';
import { spawn } from 'node:child_process';
import { mkdtemp, rm, mkdir } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createServer } from 'node:net';
import assert from 'node:assert/strict';

const dir = await mkdtemp(join(tmpdir(), 'homepage-check-'));
const probe = createServer();
await new Promise(resolve => probe.listen(0, '127.0.0.1', resolve));
const port = probe.address().port;
await new Promise(resolve => probe.close(resolve));
const origin = `http://127.0.0.1:${port}`;
const server = spawn('.impeccable/review/homepage.exe', [], {
  env: {
    ...process.env,
    LISTEN_ADDR: `127.0.0.1:${port}`,
    APP_ORIGIN: origin,
    DB_PATH: join(dir, 'test.db'),
    ADMIN_USERNAME: 'admin',
    ADMIN_PASSWORD: 'browser-test-123',
  },
  stdio: ['ignore', 'pipe', 'pipe'],
});
let logs = '';
server.stderr.on('data', chunk => {
  logs += chunk.toString();
});
let browser;
try {
  for (let i = 0; i < 80; i++) {
    try {
      if ((await fetch(origin + '/api/health')).ok) break;
    } catch {}
    await new Promise(r => setTimeout(r, 150));
  }
  browser = await chromium.launch({ headless: true });
  const context = await browser.newContext({ viewport: { width: 1440, height: 960 } });
  const page = await context.newPage();
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.goto(origin);
  await page.getByLabel('用户名', { exact: true }).fill('admin');
  await page.getByLabel('密码', { exact: true }).fill('browser-test-123');
  await page.getByRole('button', { name: '登录', exact: true }).click();
  await page.getByText('给常去的网站，留个位置。').waitFor();
  const emptyOverflow = await page
    .locator('.region-scroll')
    .first()
    .evaluate(el => el.scrollHeight > el.clientHeight + 1);
  assert.equal(emptyOverflow, false, 'empty single region should not trigger scrollbar');
  console.log('PASS login and empty state without bogus scrollbar');

  const seedBookmarks = async (count, layout = undefined, regionFn = undefined) => {
    const base = [
      'iStoreOS',
      'GitHub',
      'Figma',
      'Notion',
      'YouTube',
      '知乎',
      '少数派',
      'MDN',
      'V2EX',
      'Dribbble',
      'Linear',
      '哔哩哔哩',
      'Stack Overflow',
      'React',
      'Go',
      'Docker',
      'TypeScript',
      'Wikipedia',
      'Excalidraw',
      '开发文档',
      '阅读清单',
      '工具箱',
      '设计资源',
      '每日灵感',
      '我的项目',
      'Grafana',
      'Portainer',
      'Immich',
      'Home Assistant',
      'Syncthing',
      'Tailscale',
      'Cloudflare',
      'Vercel',
      'Jellyfin',
      'Navidrome',
      'OpenWrt',
      'Proxmox',
      'Vaultwarden',
      'Paperless',
      'Miniflux',
      'Uptime Kuma',
      'AdGuard',
      'Gitea',
      'Woodpecker',
      'Nginx Proxy',
    ];
    while (base.length < count) base.push(`书签 ${base.length + 1}`);
    const seeded = base.slice(0, count);
    await page.evaluate(
      async ({ names, layoutObj, regions }) => {
        const lib = await (await fetch('/api/library')).json();
        if (layoutObj === null) delete lib.settings.layout;
        else if (layoutObj !== undefined) lib.settings.layout = layoutObj;
        lib.bookmarks = names.map((title, i) => ({
          id: crypto.randomUUID(),
          title,
          url: `https://example.com/${i}`,
          icon: '',
          tags: i % 2 ? ['设计', '工具'] : ['开发', 'AI'],
          ...(regions ? { regionId: regions[i] } : {}),
        }));
        const r = await fetch('/api/library', {
          method: 'PUT',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(lib),
        });
        if (!r.ok) throw Error(await r.text());
      },
      { names: seeded, layoutObj: layout, regions: regionFn ? seeded.map((_, i) => regionFn(i)) : undefined },
    );
    await page.reload();
    await page.getByRole('link', { name: 'iStoreOS', exact: true }).waitFor();
  };

  await mkdir('.impeccable/review', { recursive: true });
  await seedBookmarks(19, null);
  assert.equal(await page.locator('.bookmark').count(), 19);
  assert.equal(await page.locator('.topbar').evaluate(el => getComputedStyle(el).borderBottomWidth), '0px');
  assert.equal((await page.locator('.collection-meta').innerText()).trim(), '');
  assert.equal(await page.locator('.pagination').count(), 0);

  // Verify fallback monogram font size & bold stroke weight.
  const iconStyle = await page
    .locator('.site-icon.is-fallback')
    .first()
    .evaluate(el => {
      const s = getComputedStyle(el);
      return {
        border: s.borderTopWidth,
        width: el.getBoundingClientRect().width,
        fontSize: parseFloat(s.fontSize),
        fontWeight: s.fontWeight,
      };
    });
  assert.equal(iconStyle.border, '0px');
  assert.ok(iconStyle.width >= 52, `icon width ${iconStyle.width}`);
  assert.ok(iconStyle.fontSize >= 29, `monogram fontSize expected >= 29, got ${iconStyle.fontSize}`);
  assert.equal(iconStyle.fontWeight, '700', `monogram fontWeight expected 700, got ${iconStyle.fontWeight}`);
  await page.locator('.bookmark').first().screenshot({ path: '.impeccable/review/icon-istoreos.png' });
  await page.mouse.move(10, 10);
  await page.screenshot({ path: '.impeccable/review/single-page.png' });
  console.log('PASS fallback monogram font size/weight and clean single-region look');

  // Search box collapse/expand & menu popover.
  const collapsedSearch = await page.locator('.searchbox').boundingBox();
  assert.ok(collapsedSearch.width <= 44, `collapsed search width ${collapsedSearch.width}`);
  assert.ok(Math.abs(collapsedSearch.x + collapsedSearch.width / 2 - 720) <= 2);
  await page.locator('.searchbox').click();
  await page.waitForTimeout(260);
  const expandedSearch = await page.locator('.searchbox').boundingBox();
  assert.ok(expandedSearch.width >= 340 && expandedSearch.width <= 400);
  await page.locator('.collection-meta').click();
  await page.waitForTimeout(260);
  assert.ok((await page.locator('.searchbox').boundingBox()).width <= 44);

  const menuTrigger = page.getByRole('button', { name: '菜单', exact: true });
  await menuTrigger.click();
  await page.waitForTimeout(160);
  for (const label of ['添加书签', '标签筛选', '编辑书签', '编辑界面']) {
    await page.getByRole('button', { name: label }).waitFor();
  }
  await page.screenshot({ path: '.impeccable/review/menu.png' });
  await page.keyboard.press('Escape');
  await page.waitForTimeout(180);
  assert.equal(await page.locator('#topbar-menu').isVisible(), false);
  console.log('PASS collapsible search and consolidated popover menu');

  // Single-region scroll with 60 bookmarks (no pagination truncation, page shell stays locked at 100dvh).
  await seedBookmarks(60, null);
  assert.equal(await page.locator('.bookmark').count(), 60);
  const scrollCheck = await page.locator('.region-scroll').first().evaluate(el => {
    el.scrollTop = 220;
    return {
      paneTop: el.scrollTop,
      paneScrollable: el.scrollHeight > el.clientHeight,
      docTop: document.documentElement.scrollTop,
      docOverflow: document.documentElement.scrollHeight > window.innerHeight + 1,
    };
  });
  assert.equal(scrollCheck.paneScrollable, true);
  assert.ok(scrollCheck.paneTop >= 180);
  assert.equal(scrollCheck.docTop, 0);
  assert.equal(scrollCheck.docOverflow, false);
  await page.locator('.region-scroll').first().evaluate(el => {
    el.scrollTop = 0;
  });
  console.log('PASS single-region vertical scroll without document overflow');

  // Type-anywhere search, zero vertical shift, smooth FLIP + shrink-out / bloom-in animations,
  // IME composition, OR tags, Escape layering.
  await page.locator('.collection-meta').click();
  const stageBeforeSearch = await page.locator('.collection').boundingBox();
  const firstTileBeforeSearch = await page.locator('.bookmark').first().boundingBox();
  await page.keyboard.type('GitHub');
  // Immediately after typing, remaining tiles glide forward and non-matching tiles shrink out in .bookmark-exit-layer.
  const midSearchMotion = await page.evaluate(() => ({
    ghosts: document.querySelectorAll('.bookmark-ghost').length,
    tileAnims: [...document.querySelectorAll('.bookmark')].reduce((n, el) => n + el.getAnimations().length, 0),
    ghostAnims: [...document.querySelectorAll('.bookmark-ghost')].reduce((n, el) => n + el.getAnimations().length, 0),
    metaText: document.querySelector('.collection-meta')?.textContent?.trim() || '',
    srStatus: document.querySelector('p.visually-hidden[role="status"]')?.textContent?.trim() || '',
  }));
  assert.ok(midSearchMotion.ghosts > 0, `expected shrink-out ghosts during search, got ${midSearchMotion.ghosts}`);
  assert.ok(midSearchMotion.ghostAnims > 0, 'expected WAAPI animations on exiting ghosts');
  assert.ok(midSearchMotion.tileAnims > 0, 'expected WAAPI FLIP animation on moving matching tile');
  assert.equal(midSearchMotion.metaText, '', 'middle spacer must stay empty during search');
  assert.match(midSearchMotion.srStatus, /找到 1 个收藏/);
  const stageDuringSearch = await page.locator('.collection').boundingBox();
  assert.ok(
    Math.abs(stageDuringSearch.y - stageBeforeSearch.y) <= 0.5,
    `search shifted stage y: ${stageBeforeSearch.y} -> ${stageDuringSearch.y}`,
  );
  await page.waitForTimeout(420);
  assert.equal(await page.locator('.bookmark').count(), 1);
  assert.equal(await page.locator('.bookmark-ghost').count(), 0, 'exiting ghosts must clean up after animation');
  const settledMatchBox = await page.locator('.bookmark').first().boundingBox();
  assert.ok(
    Math.abs(settledMatchBox.y - firstTileBeforeSearch.y) <= 0.5,
    `matched icon shifted vertically: ${firstTileBeforeSearch.y} -> ${settledMatchBox.y}`,
  );

  await page.keyboard.press('Escape');
  const midClearMotion = await page.evaluate(() => ({
    tileAnims: [...document.querySelectorAll('.bookmark')].reduce((n, el) => n + el.getAnimations().length, 0),
  }));
  assert.ok(midClearMotion.tileAnims > 1, `expected smooth restore animations on cancel search, got ${midClearMotion.tileAnims}`);
  await page.waitForTimeout(420);
  assert.equal(await page.locator('.bookmark').count(), 60);
  const stageAfterSearch = await page.locator('.collection').boundingBox();
  assert.ok(
    Math.abs(stageAfterSearch.y - stageBeforeSearch.y) <= 0.5,
    `clear search shifted stage y: ${stageBeforeSearch.y} -> ${stageAfterSearch.y}`,
  );

  // Mid-animation interruption: typing and immediately pressing Escape must cleanly rescue ghosts with zero leftovers.
  await page.keyboard.type('g');
  await page.waitForTimeout(90);
  await page.keyboard.press('Escape');
  await page.waitForTimeout(420);
  assert.equal(await page.locator('.bookmark').count(), 60);
  assert.equal(await page.locator('.bookmark-ghost').count(), 0);

  // Zero-match search overlays Empty without shifting stage and cleanly restores icons on clear.
  await page.locator('.searchbox').click();
  await page.getByLabel('搜索收藏').fill('zzz-no-match-xyz');
  await page.locator('.empty-overlay').waitFor();
  assert.equal(await page.locator('.bookmark').count(), 0);
  await page.waitForTimeout(360);
  assert.equal(await page.locator('.bookmark-ghost').count(), 0);
  await page.keyboard.press('Escape');
  await page.locator('.empty-overlay').waitFor({ state: 'hidden' });
  await page.waitForTimeout(420);
  assert.equal(await page.locator('.bookmark').count(), 60);

  await page.locator('.searchbox').click();
  await page.getByLabel('搜索收藏').dispatchEvent('compositionstart', { data: '' });
  await page.keyboard.insertText('zhihu');
  assert.equal(await page.locator('.bookmark').count(), 60);
  await page.getByLabel('搜索收藏').fill('知乎');
  await page.getByLabel('搜索收藏').dispatchEvent('compositionend', { data: '知乎' });
  assert.equal(await page.locator('.bookmark').count(), 1);
  await page.keyboard.press('Escape');
  await page.waitForTimeout(420);

  await menuTrigger.click();
  await page.getByRole('button', { name: '标签筛选' }).click();
  await page.getByRole('button', { name: '开发', exact: true }).click();
  await page.getByRole('button', { name: '设计', exact: true }).click();
  const stageDuringTags = await page.locator('.collection').boundingBox();
  assert.ok(
    Math.abs(stageDuringTags.y - stageBeforeSearch.y) <= 0.5,
    `tag filter shifted stage y: ${stageBeforeSearch.y} -> ${stageDuringTags.y}`,
  );
  assert.equal(await page.locator('.menu-badge-dot').isVisible(), true);
  assert.equal(await page.locator('.active-tag-chip').count(), 2);
  await page.keyboard.press('Escape');
  await page.locator('#topbar-menu').waitFor({ state: 'hidden' });
  assert.equal(await page.locator('#topbar-menu').isVisible(), false);
  assert.equal(await page.locator('.active-tag-chip').count(), 2);
  await page.getByRole('button', { name: '清空筛选' }).click();
  await page.waitForTimeout(420);

  // Reduced motion disables JS/WAAPI grid animations cleanly.
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.locator('.searchbox').click();
  await page.getByLabel('搜索收藏').fill('GitHub');
  const reducedMotionCheck = await page.evaluate(() => ({
    ghosts: document.querySelectorAll('.bookmark-ghost').length,
    tileAnims: [...document.querySelectorAll('.bookmark')].reduce((n, el) => n + el.getAnimations().length, 0),
  }));
  assert.equal(reducedMotionCheck.ghosts, 0, 'reduced-motion must not spawn exit ghosts');
  assert.equal(reducedMotionCheck.tileAnims, 0, 'reduced-motion must not run WAAPI tile animations');
  await page.keyboard.press('Escape');
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  console.log('PASS smooth search/clear motion, zero vertical shift, IME, OR tag filter, and reduced-motion');

  // Right-click edit mode without vertical layout shift.
  const preEditStage = await page.locator('.collection').boundingBox();
  await page.getByRole('link', { name: 'GitHub', exact: true }).click({ button: 'right' });
  await page.locator('.bookmark-delete').first().waitFor();
  const inEditStage = await page.locator('.collection').boundingBox();
  assert.ok(Math.abs(inEditStage.y - preEditStage.y) <= 0.5, `edit mode shifted stage y: ${preEditStage.y} -> ${inEditStage.y}`);
  await page.getByRole('button', { name: '编辑 GitHub', exact: true }).click();
  await page.getByLabel('标题', { exact: true }).fill('GitHub 项目');
  await page.getByRole('button', { name: '保存修改' }).click();
  await page.getByRole('dialog').waitFor({ state: 'hidden' });
  await page.getByRole('button', { name: '编辑 GitHub 项目', exact: true }).waitFor();
  await page.keyboard.press('Escape');
  await page.getByRole('link', { name: 'GitHub 项目', exact: true }).waitFor();
  console.log('PASS right-click edit mode and inline edit (zero layout shift)');

  // Intra-region drag reorder persisted without vertical layout shift while PUT /api/library is in flight.
  const beforeOrder = await page.evaluate(async () => (await (await fetch('/api/library')).json()).bookmarks.map(b => b.id));
  const stageBeforeDrag = await page.locator('.collection').boundingBox();
  let duringSaveY = stageBeforeDrag.y;
  let duringSaveHeight = stageBeforeDrag.height;
  await page.route('**/api/library', async route => {
    if (route.request().method() === 'PUT') {
      await new Promise(r => setTimeout(r, 220));
    }
    await route.continue();
  });
  const firstTile = await page.locator('.bookmark-link').nth(0).boundingBox();
  const thirdTile = await page.locator('.bookmark-link').nth(2).boundingBox();
  await page.mouse.move(firstTile.x + firstTile.width / 2, firstTile.y + 30);
  await page.mouse.down();
  await page.mouse.move(thirdTile.x + thirdTile.width / 2, thirdTile.y + 30, { steps: 14 });
  await page.waitForTimeout(180);
  await page.mouse.up();
  await page.waitForTimeout(80);
  const stageSaving = await page.locator('.collection').boundingBox();
  duringSaveY = stageSaving.y;
  duringSaveHeight = stageSaving.height;
  await page.waitForTimeout(420);
  await page.unroute('**/api/library');
  assert.ok(Math.abs(duringSaveY - stageBeforeDrag.y) <= 0.5, `drag save shifted stage y: ${stageBeforeDrag.y} -> ${duringSaveY}`);
  assert.ok(Math.abs(duringSaveHeight - stageBeforeDrag.height) <= 0.5, `drag save changed stage height: ${stageBeforeDrag.height} -> ${duringSaveHeight}`);
  const afterOrder = await page.evaluate(async () => (await (await fetch('/api/library')).json()).bookmarks.map(b => b.id));
  assert.equal(afterOrder[2], beforeOrder[0]);
  console.log('PASS intra-region desktop drag reorder persisted with zero vertical jitter');

  // Layout editor: presets, default columns modal light-dismiss check, split, drag divider, swap, remove, cancel discard.
  await menuTrigger.click();
  await page.getByRole('button', { name: '编辑界面', exact: true }).click();
  await page.locator('.layout-editor-bar').waitFor();

  // Verify modal ignores drag-out, drag-in, and padding clicks, and closes on outside click.
  await page.getByRole('button', { name: '默认列数' }).click();
  const settingsDialog = page.getByRole('dialog');
  const colInput = settingsDialog.getByRole('spinbutton').first();
  const dialogBox = await settingsDialog.boundingBox();
  const colInputBox = await colInput.boundingBox();
  await page.mouse.move(colInputBox.x + colInputBox.width / 2, colInputBox.y + colInputBox.height / 2);
  await page.mouse.down();
  await page.mouse.move(dialogBox.x - 40, colInputBox.y + colInputBox.height / 2, { steps: 8 });
  await page.mouse.up();
  await page.waitForTimeout(100);
  assert.equal(await settingsDialog.isVisible(), true, 'drag-out release must not close modal');
  await page.mouse.move(dialogBox.x - 40, dialogBox.y + 40);
  await page.mouse.down();
  await page.mouse.move(dialogBox.x + 40, dialogBox.y + 40, { steps: 8 });
  await page.mouse.up();
  await page.waitForTimeout(100);
  assert.equal(await settingsDialog.isVisible(), true, 'drag-in release must not close modal');
  await page.mouse.click(dialogBox.x + 6, dialogBox.y + 6);
  await page.waitForTimeout(100);
  assert.equal(await settingsDialog.isVisible(), true, 'padding click must not close modal');
  await page.mouse.click(dialogBox.x - 40, dialogBox.y + 40);
  await settingsDialog.waitFor({ state: 'hidden' });
  console.log('PASS modal light-dismiss guards');

  await page.getByRole('button', { name: '左一右二' }).click();
  assert.equal(await page.locator('.region-pane').count(), 3);
  await page.getByLabel('区域 1 名称').fill('常用入口');
  await page.getByLabel('区域 2 名称').fill('开发工具');
  await page.getByLabel('区域 3 名称').fill('自托管服务');

  // Drag vertical separator to widen left pane.
  const sep = page.locator('.split-divider.is-horizontal').first();
  const leftBefore = (await page.locator('.region-pane').nth(0).boundingBox()).width;
  const sepBox = await sep.boundingBox();
  await page.mouse.move(sepBox.x + sepBox.width / 2, sepBox.y + sepBox.height / 2);
  await page.mouse.down();
  await page.mouse.move(sepBox.x + 140, sepBox.y + sepBox.height / 2, { steps: 10 });
  await page.screenshot({ path: '.impeccable/review/layout-editor.png' });
  await page.mouse.up();
  const leftAfter = (await page.locator('.region-pane').nth(0).boundingBox()).width;
  assert.ok(leftAfter > leftBefore + 80, `expected left pane to grow: ${leftBefore} -> ${leftAfter}`);

  // Keyboard resize & custom split + delete merge.
  await sep.focus();
  await page.keyboard.press('ArrowLeft');
  const leftNudged = (await page.locator('.region-pane').nth(0).boundingBox()).width;
  assert.ok(leftNudged < leftAfter, 'ArrowLeft should narrow left pane');

  await page.getByRole('button', { name: '左右拆分 自托管服务' }).click();
  assert.equal(await page.locator('.region-pane').count(), 4);
  await page.getByRole('button', { name: '删除 区域 4' }).click();
  assert.equal(await page.locator('.region-pane').count(), 3);

  // Swap left & top-right panes.
  await page.getByRole('button', { name: '交换 常用入口 的位置' }).click();
  await page.getByRole('button', { name: '与 开发工具 交换位置' }).click();
  assert.equal(await page.locator('.pane-title-input').nth(0).inputValue(), '开发工具');

  // Cancel discards all unsaved edits.
  await page.getByRole('button', { name: '取消', exact: true }).click();
  assert.equal(await page.locator('.region-pane').count(), 1);
  console.log('PASS layout editor presets, drag divider, keyboard resize, split/delete, swap, and cancel discard');

  // Apply and persist a 2-column layout with renamed panes.
  await menuTrigger.click();
  await page.getByRole('button', { name: '编辑界面', exact: true }).click();
  await page.getByRole('button', { name: '左右', exact: true }).click();
  await page.getByLabel('区域 1 名称').fill('日常常用');
  await page.getByLabel('区域 2 名称').fill('自托管');
  await page.getByRole('button', { name: '保存布局' }).click();
  await page.locator('.layout-editor-bar').waitFor({ state: 'hidden' });
  await page.reload();
  assert.equal(await page.locator('.region-pane').count(), 2);
  await page.getByRole('heading', { name: '日常常用' }).waitFor();
  await page.getByRole('heading', { name: '自托管' }).waitFor();

  // Drag a bookmark from left pane into EMPTY right pane!
  const firstLeftLink = page.locator('.region-pane').nth(0).locator('.bookmark-link').first();
  const movedTitle = (await firstLeftLink.locator('.bookmark-title').innerText()).trim();
  const srcBox = await firstLeftLink.boundingBox();
  const dstBox = await page.locator('.region-pane').nth(1).boundingBox();
  await page.mouse.move(srcBox.x + srcBox.width / 2, srcBox.y + 28);
  await page.mouse.down();
  await page.mouse.move(dstBox.x + dstBox.width / 2, dstBox.y + dstBox.height / 2, { steps: 18 });
  await page.waitForTimeout(200);
  await page.mouse.up();
  await page.waitForTimeout(450);
  assert.equal(await page.locator('.region-pane').nth(1).locator('.bookmark').count(), 1);
  await page.reload();
  await page.getByRole('heading', { name: '自托管' }).waitFor();
  assert.equal(await page.locator('.region-pane').nth(1).locator('.bookmark').count(), 1);
  assert.equal((await page.locator('.region-pane').nth(1).locator('.bookmark-title').first().innerText()).trim(), movedTitle);
  console.log('PASS cross-region drag into empty pane persisted');

  // 4-column spacer layout (mirrors user's real screenshot on 1440x760 laptop viewport):
  // frameless borderless panes, blank empty panes, zero visible scrollbars, 4x5 exact fit,
  // 1:1 geometry parity between normal & layout edit mode, and no clipped buttons in narrow panes.
  await page.setViewportSize({ width: 1440, height: 760 });
  const spacerLayout = {
    type: 'split',
    id: 'four-col',
    direction: 'horizontal',
    sizes: [12, 38, 38, 12],
    children: [
      { type: 'pane', id: 'pad-left' },
      { type: 'pane', id: 'mid-left', columns: 4, rows: 5 },
      { type: 'pane', id: 'mid-right' },
      { type: 'pane', id: 'pad-right' },
    ],
  };
  await seedBookmarks(19, spacerLayout, () => 'mid-left');
  const paneChecks = await page.evaluate(() => {
    const panes = [...document.querySelectorAll('.region-pane')];
    return panes.map(p => {
      const s = getComputedStyle(p);
      const scroller = p.querySelector('.region-scroll');
      const ss = getComputedStyle(scroller);
      const pr = p.getBoundingClientRect();
      const sr = scroller.getBoundingClientRect();
      return {
        id: p.dataset.regionId,
        border: s.borderTopWidth,
        bg: s.backgroundColor,
        text: p.innerText.trim(),
        scrollbarWidth: ss.scrollbarWidth,
        overflowY: scroller.scrollHeight - scroller.clientHeight,
        paneRect: { x: pr.x, y: pr.y, width: pr.width, height: pr.height },
        scrollRect: { x: sr.x, y: sr.y, width: sr.width, height: sr.height },
      };
    });
  });
  assert.equal(await page.locator('.region-quick-add').count(), 0, 'no floating + on untitled panes');
  for (const pc of paneChecks) {
    assert.equal(pc.border, '0px', `${pc.id} must be borderless`);
    assert.equal(pc.bg, 'rgba(0, 0, 0, 0)', `${pc.id} must have transparent background`);
    assert.equal(pc.scrollbarWidth, 'none', `${pc.id} must hide scrollbars`);
    if (pc.id !== 'mid-left') {
      assert.equal(pc.text, '', `empty pane ${pc.id} must show no placeholder text or add button`);
    } else {
      assert.ok(pc.overflowY <= 1, `4x5 grid with 19 bookmarks should fit cleanly without overflow, got ${pc.overflowY}`);
    }
  }
  await page.mouse.move(10, 10);
  await page.screenshot({ path: '.impeccable/review/four-col-view.png' });

  // Searching inside untitled multi-region layout must NOT inject "区域 2" headers or shift icons vertically!
  const untitledRowBefore = await page.locator('[data-region-id="mid-left"] .bookmark').first().boundingBox();
  await page.locator('.searchbox').click();
  await page.getByLabel('搜索收藏').fill('g');
  await page.waitForTimeout(420);
  assert.equal(await page.locator('.region-header').count(), 0, 'untitled panes must not inject headers during search');
  assert.equal((await page.locator('.collection-meta').innerText()).trim(), '');
  const untitledRowDuring = await page.locator('[data-region-id="mid-left"] .bookmark').first().boundingBox();
  assert.ok(
    Math.abs(untitledRowDuring.y - untitledRowBefore.y) <= 0.5,
    `untitled multi-region icon shifted vertically during search: ${untitledRowBefore.y} -> ${untitledRowDuring.y}`,
  );
  await page.screenshot({ path: '.impeccable/review/four-col-search.png' });
  await page.keyboard.press('Escape');
  await page.waitForTimeout(420);
  const untitledRowAfter = await page.locator('[data-region-id="mid-left"] .bookmark').first().boundingBox();
  assert.ok(
    Math.abs(untitledRowAfter.y - untitledRowBefore.y) <= 0.5,
    `untitled multi-region icon shifted vertically after cancel search: ${untitledRowBefore.y} -> ${untitledRowAfter.y}`,
  );

  // Enter layout edit mode and verify 1:1 geometry parity (<= 1px drift) + unclipped narrow toolbar buttons.
  await menuTrigger.click();
  await page.getByRole('button', { name: '编辑界面', exact: true }).click();
  await page.locator('.layout-editor-bar').waitFor();
  await page.waitForTimeout(200);
  const editRects = await page.evaluate(() =>
    [...document.querySelectorAll('.region-pane')].map(p => {
      const pr = p.getBoundingClientRect();
      const sr = p.querySelector('.region-scroll').getBoundingClientRect();
      const buttons = [...p.querySelectorAll('.pane-edit-toolbar button')].map(b => {
        const br = b.getBoundingClientRect();
        return { label: b.getAttribute('aria-label'), left: br.left, right: br.right };
      });
      return {
        id: p.dataset.regionId,
        paneRect: { x: pr.x, y: pr.y, width: pr.width, height: pr.height },
        scrollRect: { x: sr.x, y: sr.y, width: sr.width, height: sr.height },
        buttons,
      };
    }),
  );
  for (let i = 0; i < paneChecks.length; i++) {
    const a = paneChecks[i];
    const b = editRects[i];
    for (const k of ['x', 'y', 'width', 'height']) {
      assert.ok(Math.abs(a.paneRect[k] - b.paneRect[k]) <= 1, `${a.id} pane.${k}: view=${a.paneRect[k]} edit=${b.paneRect[k]}`);
      assert.ok(Math.abs(a.scrollRect[k] - b.scrollRect[k]) <= 1, `${a.id} scroll.${k}: view=${a.scrollRect[k]} edit=${b.scrollRect[k]}`);
    }
    for (const btn of b.buttons) {
      assert.ok(
        btn.left >= b.paneRect.x - 1 && btn.right <= b.paneRect.x + b.paneRect.width + 1,
        `clipped button ${btn.label} in ${b.id}: [${btn.left}, ${btn.right}] vs [${b.paneRect.x}, ${b.paneRect.x + b.paneRect.width}]`,
      );
    }
  }
  // Verify rows select works and persists.
  assert.equal(await page.getByLabel('区域 2 行数').inputValue(), '5');
  await page.mouse.move(10, 10);
  await page.screenshot({ path: '.impeccable/review/four-col-edit.png' });
  await page.getByLabel('区域 2 行数').selectOption('4');
  await page.getByRole('button', { name: '保存布局' }).click();
  await page.locator('.layout-editor-bar').waitFor({ state: 'hidden' });
  const savedRows = await page.evaluate(async () => (await (await fetch('/api/library')).json()).settings.layout.children[1].rows);
  assert.equal(savedRows, 4);
  await page.setViewportSize({ width: 1440, height: 960 });
  console.log('PASS frameless panes, blank empty panes, hidden scrollbars, 4x5 row fit, 1:1 edit parity, and unclipped narrow controls');

  // Seed rich left + right panes to verify independent vertical scrolling & cross-region drop onto bookmark.
  const twoColLayout = {
    type: 'split',
    id: 'root-split',
    direction: 'horizontal',
    sizes: [42, 58],
    children: [
      { type: 'pane', id: 'left-pane', title: '日常常用' },
      { type: 'pane', id: 'right-pane', title: '自托管与开发' },
    ],
  };
  await seedBookmarks(84, twoColLayout, i => (i < 34 ? 'left-pane' : 'right-pane'));
  // Verify 1:1 parity on titled panes too.
  const titledView = await page.locator('[data-region-scroll="left-pane"]').boundingBox();
  await menuTrigger.click();
  await page.getByRole('button', { name: '编辑界面', exact: true }).click();
  await page.locator('.layout-editor-bar').waitFor();
  const titledEdit = await page.locator('[data-region-scroll="left-pane"]').boundingBox();
  for (const k of ['x', 'y', 'width', 'height']) {
    assert.ok(Math.abs(titledView[k] - titledEdit[k]) <= 1, `titled scroll.${k}: view=${titledView[k]} edit=${titledEdit[k]}`);
  }
  await page.getByRole('button', { name: '取消', exact: true }).click();
  await page.locator('.layout-editor-bar').waitFor({ state: 'hidden' });
  const leftScroller = page.locator('[data-region-scroll="left-pane"]');
  const rightScroller = page.locator('[data-region-scroll="right-pane"]');
  const indepScroll = await page.evaluate(() => {
    const l = document.querySelector('[data-region-scroll="left-pane"]');
    const r = document.querySelector('[data-region-scroll="right-pane"]');
    l.scrollTop = 260;
    return {
      leftScrollable: l.scrollHeight > l.clientHeight,
      rightScrollable: r.scrollHeight > r.clientHeight,
      leftTop: l.scrollTop,
      rightTop: r.scrollTop,
      docTop: document.documentElement.scrollTop,
    };
  });
  assert.equal(indepScroll.leftScrollable, true);
  assert.equal(indepScroll.rightScrollable, true);
  assert.ok(indepScroll.leftTop >= 200);
  assert.equal(indepScroll.rightTop, 0, 'scrolling left region must not scroll right region');
  assert.equal(indepScroll.docTop, 0, 'scrolling region must not scroll document');
  await page.evaluate(() => {
    document.querySelector('[data-region-scroll="left-pane"]').scrollTop = 0;
  });
  await page.mouse.move(10, 10);
  await page.screenshot({ path: '.impeccable/review/multi-region.png' });
  console.log('PASS independent vertical scrolling per region');

  // Deleting a populated region moves its bookmarks safely into the remaining region.
  await menuTrigger.click();
  await page.getByRole('button', { name: '编辑界面', exact: true }).click();
  await page.getByRole('button', { name: '删除 自托管与开发' }).click();
  await page.getByText('已将「自托管与开发」的 50 个书签暂移至「日常常用」').waitFor();
  await page.getByRole('button', { name: '取消', exact: true }).click();
  assert.equal(await leftScroller.locator('.bookmark').count(), 34);
  assert.equal(await rightScroller.locator('.bookmark').count(), 50);
  console.log('PASS delete-region safe merge notice and cancel restore');

  // Add bookmark directly to right region via region "+" button + duplicate locate.
  await page.route('**/api/metadata', route => route.fulfill({ json: { title: '新自托管', icon: '', warning: '' } }));
  await page.locator('[data-region-id="right-pane"]').hover();
  await page.getByRole('button', { name: '向自托管与开发添加书签' }).click();
  assert.equal(await page.getByLabel('所属区域').inputValue(), 'right-pane');
  await page.getByLabel('网址', { exact: true }).fill('https://example.com/homelab-new');
  await page.getByLabel('标题', { exact: true }).focus();
  await page.waitForTimeout(180);
  await page.getByRole('button', { name: '保存书签' }).click();
  await page.getByRole('dialog').waitFor({ state: 'hidden' });
  assert.equal(await rightScroller.locator('.bookmark').count(), 51);
  await page.unroute('**/api/metadata');

  // Cross-region drag onto an existing bookmark in right pane.
  await page.evaluate(() => {
    document.querySelector('[data-region-scroll="left-pane"]').scrollTop = 0;
    document.querySelector('[data-region-scroll="right-pane"]').scrollTop = 0;
  });
  const dragLeftTile = leftScroller.locator('.bookmark-link').nth(1);
  const dragLeftTitle = (await dragLeftTile.locator('.bookmark-title').innerText()).trim();
  const dragRightTarget = rightScroller.locator('.bookmark-link').nth(0);
  const dlBox = await dragLeftTile.boundingBox();
  const drBox = await dragRightTarget.boundingBox();
  await page.mouse.move(dlBox.x + dlBox.width / 2, dlBox.y + 28);
  await page.mouse.down();
  await page.mouse.move(drBox.x + drBox.width * 0.25, drBox.y + 28, { steps: 18 });
  await page.waitForTimeout(200);
  await page.mouse.up();
  await page.waitForTimeout(450);
  assert.equal(await leftScroller.locator('.bookmark').count(), 33);
  assert.equal(await rightScroller.locator('.bookmark').count(), 52);
  assert.equal((await rightScroller.locator('.bookmark-title').first().innerText()).trim(), dragLeftTitle);
  console.log('PASS cross-region drag onto existing bookmark');

  // In-place per-region search filtering.
  await page.locator('.searchbox').click();
  await page.getByLabel('搜索收藏').fill('Navidrome');
  assert.equal(await leftScroller.locator('.bookmark').count(), 0);
  assert.equal(await rightScroller.locator('.bookmark').count(), 1);
  await page.keyboard.press('Escape');
  await page.waitForTimeout(200);

  // Duplicate URL locate clears filters and highlights existing bookmark inside its region.
  await menuTrigger.click();
  await page.getByRole('button', { name: '添加书签', exact: true }).click();
  await page.getByLabel('网址', { exact: true }).fill('https://example.com/homelab-new');
  await page.getByLabel('标题', { exact: true }).focus();
  await page.getByText('这个网址已收藏为', { exact: false }).waitFor();
  await page.getByRole('button', { name: '定位已有书签' }).click();
  await page.getByRole('dialog').waitFor({ state: 'hidden' });
  await rightScroller.locator('.bookmark.highlighted').waitFor();
  await page.waitForTimeout(2600);
  console.log('PASS targeted region add, duplicate locate, and in-place per-region search');

  // 3-pane screenshot + dark mode screenshot.
  await page.emulateMedia({ colorScheme: 'dark' });
  await page.waitForTimeout(220);
  await page.screenshot({ path: '.impeccable/review/dark-multi.png' });
  await page.emulateMedia({ colorScheme: 'light' });

  // Mobile multi-region tabs, swipe switch, touch drag, and mobile layout editor.
  const mobileContext = await browser.newContext({
    viewport: { width: 390, height: 844 },
    isMobile: true,
    hasTouch: true,
    storageState: await context.storageState(),
  });
  const mobile = await mobileContext.newPage();
  mobile.on('pageerror', err => errors.push(err.message));
  await mobile.goto(origin);
  await mobile.getByRole('tab', { name: '日常常用' }).waitFor();
  assert.equal(await mobile.getByRole('tab', { name: '日常常用' }).getAttribute('aria-selected'), 'true');
  assert.equal(await mobile.locator('.bookmark').count(), 33);
  await mobile.screenshot({ path: '.impeccable/review/mobile-multi.png' });

  const cdp = await mobileContext.newCDPSession(mobile);
  // Swipe left to switch to second region tab.
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: 340, y: 350 }] });
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x: 80, y: 355 }] });
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
  await mobile.waitForTimeout(200);
  assert.equal(await mobile.getByRole('tab', { name: '自托管与开发' }).getAttribute('aria-selected'), 'true');
  assert.equal(await mobile.locator('.bookmark').count(), 52);

  // Touch long-press drag reorder inside mobile region.
  const one = await mobile.locator('.bookmark-link').nth(0).boundingBox();
  const two = await mobile.locator('.bookmark-link').nth(1).boundingBox();
  const mobileBefore = await mobile.evaluate(async () =>
    (await (await fetch('/api/library')).json()).bookmarks.filter(b => b.regionId === 'right-pane').map(b => b.id),
  );
  const start = { x: one.x + one.width / 2, y: one.y + 24 };
  const end = { x: two.x + two.width / 2, y: two.y + 24 };
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [start] });
  await mobile.waitForTimeout(380);
  for (let i = 1; i <= 8; i++) {
    await cdp.send('Input.dispatchTouchEvent', {
      type: 'touchMove',
      touchPoints: [{ x: start.x + ((end.x - start.x) * i) / 8, y: start.y }],
    });
    await mobile.waitForTimeout(25);
  }
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
  await mobile.waitForTimeout(450);
  const mobileAfter = await mobile.evaluate(async () =>
    (await (await fetch('/api/library')).json()).bookmarks.filter(b => b.regionId === 'right-pane').map(b => b.id),
  );
  assert.notDeepEqual(mobileAfter, mobileBefore);

  // Mobile layout editor.
  await mobile.getByRole('button', { name: '菜单', exact: true }).click();
  await mobile.getByRole('button', { name: '编辑界面', exact: true }).click();
  await mobile.locator('.mobile-layout-card').first().waitFor();
  await mobile.waitForTimeout(220);
  assert.equal(await mobile.evaluate(() => document.documentElement.scrollWidth > innerWidth), false);
  await mobile.screenshot({ path: '.impeccable/review/mobile-layout-editor.png' });
  await mobile.getByRole('button', { name: '取消', exact: true }).click();
  assert.equal(await mobile.evaluate(() => document.documentElement.scrollWidth > innerWidth), false);
  console.log('PASS mobile region tabs, swipe, long-press drag, layout editor, and zero horizontal overflow');

  assert.deepEqual(errors, [], `runtime errors: ${errors.join('; ')}`);
  console.log('ALL CHECKS PASSED');
} catch (error) {
  console.error(logs);
  throw error;
} finally {
  if (browser) await browser.close();
  if (server.exitCode === null) {
    const exited = new Promise(r => server.once('exit', r));
    server.kill();
    await exited;
  }
  await rm(dir, { recursive: true, force: true });
}
