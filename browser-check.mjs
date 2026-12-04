import { chromium } from '@playwright/test';
import { spawn } from 'node:child_process';
import { mkdtemp, rm, mkdir } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createServer } from 'node:net';
import assert from 'node:assert/strict';

const dir = await mkdtemp(join(tmpdir(), 'homepage-check-'));
const probe = createServer();await new Promise(resolve=>probe.listen(0,'127.0.0.1',resolve));const port=probe.address().port;await new Promise(resolve=>probe.close(resolve));
const origin = `http://127.0.0.1:${port}`;
const server = spawn('.impeccable/review/homepage.exe', [], { env: { ...process.env, LISTEN_ADDR: `127.0.0.1:${port}`, APP_ORIGIN: origin, DB_PATH: join(dir,'test.db'), ADMIN_USERNAME: 'admin', ADMIN_PASSWORD: 'browser-test-123' }, stdio: ['ignore','pipe','pipe'] });
let logs = ''; server.stderr.on('data',chunk => { logs += chunk.toString(); });
let browser;
try {
  for (let i=0;i<80;i++) { try { if ((await fetch(origin+'/api/health')).ok) break; } catch {} await new Promise(r=>setTimeout(r,150)); }
  browser = await chromium.launch({ headless:true });
  const context = await browser.newContext({viewport:{width:1440,height:960}}); const page = await context.newPage();
  const errors = []; page.on('pageerror',error=>errors.push(error.message));
  await page.goto(origin);
  await page.getByLabel('用户名',{exact:true}).fill('admin'); await page.getByLabel('密码',{exact:true}).fill('browser-test-123'); await page.getByRole('button',{name:'登录',exact:true}).click();
  await page.getByText('给常去的网站，留个位置。').waitFor();
  console.log('PASS login and empty state');
  const seedBookmarks = async count => {
    const base = ['GitHub','Figma','Notion','YouTube','知乎','少数派','MDN','V2EX','Dribbble','Linear','哔哩哔哩','Stack Overflow','React','Go','Docker','TypeScript','Wikipedia','Excalidraw','开发文档','阅读清单','工具箱','设计资源','每日灵感','我的项目','书签 25','书签 26','书签 27','书签 28','书签 29','书签 30','书签 31','书签 32','书签 33','书签 34','书签 35'].slice(0, count);
    await page.evaluate(async names=>{
      const lib=await (await fetch('/api/library')).json();
      lib.bookmarks=names.map((title,i)=>({id:crypto.randomUUID(),title,url:`https://example.com/${i}`,icon:'',tags:i%2?['设计','工具']:['开发','AI']}));
      const r=await fetch('/api/library',{method:'PUT',headers:{'Content-Type':'application/json'},body:JSON.stringify(lib)});if(!r.ok)throw Error(await r.text());
    },base);
    await page.reload(); await page.getByRole('link',{name:'GitHub',exact:true}).waitFor();
  };
  await mkdir('.impeccable/review',{recursive:true});
  await seedBookmarks(19);
  assert.equal(await page.locator('.bookmark').count(),19);
  assert.equal(await page.locator('.brand').count(),0);
  assert.equal(await page.locator('.footer-note').count(),0);
  assert.equal(await page.locator('.topbar').evaluate(el=>getComputedStyle(el).borderBottomWidth),'0px');
  assert.equal((await page.locator('.collection-meta').innerText()).trim(),'');
  assert.equal(await page.locator('.pagination').count(),0);
  assert.equal(await page.locator('.page-count').count(),0);
  assert.equal(await page.locator('.menu-anchor > button').count(),1);
  const collapsedSearch=await page.locator('.searchbox').boundingBox();
  assert.ok(collapsedSearch.width<=44,`collapsed search width ${collapsedSearch.width}`);
  assert.ok(Math.abs((collapsedSearch.x+collapsedSearch.width/2)-720)<=2,`collapsed search center ${collapsedSearch.x+collapsedSearch.width/2}`);
  await page.mouse.move(10,10);await page.screenshot({path:'.impeccable/review/single-page.png',fullPage:true});
  await page.locator('.searchbox').click();await page.waitForTimeout(260);
  const expandedSearch=await page.locator('.searchbox').boundingBox();
  assert.ok(expandedSearch.width>=340&&expandedSearch.width<=400,`expanded search width ${expandedSearch.width}`);
  assert.ok(Math.abs((expandedSearch.x+expandedSearch.width/2)-720)<=2,`expanded search center ${expandedSearch.x+expandedSearch.width/2}`);
  await page.screenshot({path:'.impeccable/review/search-open.png',fullPage:true});
  await page.locator('.collection-meta').click();await page.waitForTimeout(260);
  const reCollapsedSearch=await page.locator('.searchbox').boundingBox();
  assert.ok(reCollapsedSearch.width<=44,`re-collapsed search width ${reCollapsedSearch.width}`);
  const menuTrigger=page.getByRole('button',{name:'菜单',exact:true});
  assert.equal(await menuTrigger.getAttribute('aria-haspopup'),null);
  assert.equal(await page.locator('#topbar-menu [role="menu"]').count(),0);
  await menuTrigger.click();await page.waitForTimeout(160);
  for (const label of ['添加书签','标签筛选','编辑书签','布局设置']) {
    await page.getByRole('button',{name:label}).waitFor();
  }
  await page.getByRole('button',{name:/^账号/}).waitFor();
  await page.screenshot({path:'.impeccable/review/menu.png',fullPage:true});
  await page.keyboard.press('Escape');await page.waitForTimeout(180);
  assert.equal(await page.locator('#topbar-menu').isVisible(),false);
  console.log('PASS minimal single-page layout, collapsible half-width search, and consolidated popover menu');

  await seedBookmarks(35);
  assert.equal(await page.locator('.bookmark').count(),32);
  assert.equal(await page.locator('.usage-hint').count(),0);
  assert.equal(await page.locator('.footer-note').count(),0);
  assert.equal(await page.locator('.pagination').count(),1);
  assert.match(await page.locator('.page-count').innerText(),/1 \/ 2/);
  const iconStyle=await page.locator('.site-icon').first().evaluate(el=>{const s=getComputedStyle(el);return {border:s.borderTopWidth,width:el.getBoundingClientRect().width};});
  assert.equal(iconStyle.border,'0px');assert.ok(iconStyle.width>=52,`icon width ${iconStyle.width}`);
  await page.locator('.bookmark-link').first().hover();
  assert.equal(await page.locator('.bookmark').first().evaluate(el=>getComputedStyle(el).backgroundColor),'rgba(0, 0, 0, 0)');
  assert.equal(await page.locator('.bookmark-delete').count(),0);
  console.log('PASS frameless larger icon, multi-page pagination, and no hover box');

  await page.locator('.collection-meta').click(); await page.keyboard.type('GitHub');
  await page.waitForTimeout(260);
  assert.equal(await page.getByLabel('搜索收藏').inputValue(),'GitHub');
  assert.equal(await page.locator('.bookmark').count(),1);
  assert.match(await page.locator('.collection-meta').innerText(),/找到 1 个收藏/);
  assert.ok((await page.locator('.searchbox').boundingBox()).width>=340);
  const colRect=await page.locator('.collection').boundingBox();
  await page.mouse.click(colRect.x+colRect.width-20,colRect.y+colRect.height-20);await page.waitForTimeout(260);
  assert.ok((await page.locator('.searchbox').boundingBox()).width>=340,'searchbox stays expanded while query is non-empty');
  await page.keyboard.press('Escape');await page.waitForTimeout(260);
  assert.equal(await page.getByLabel('搜索收藏').inputValue(),'');
  assert.ok((await page.locator('.searchbox').boundingBox()).width<=44,'searchbox collapses on Escape');
  console.log('PASS type-anywhere search, non-empty persistence, and Escape collapse');

  // Composition path: Process key focuses the real input before IME commits text.
  await page.locator('.collection-meta').click();await page.evaluate(()=>document.body.dispatchEvent(new KeyboardEvent('keydown',{key:'Process',keyCode:229,bubbles:true})));
  assert.equal(await page.getByLabel('搜索收藏').evaluate(el=>el===document.activeElement),true);await page.keyboard.insertText('知乎');assert.equal(await page.locator('.bookmark').count(),1);await page.keyboard.press('Escape');await page.waitForTimeout(240);
  await menuTrigger.click();await page.getByRole('button',{name:'标签筛选'}).click();
  await page.getByRole('button',{name:'开发',exact:true}).click();await page.getByRole('button',{name:'设计',exact:true}).click();
  assert.equal(await page.locator('.bookmark').count(),32);
  assert.equal(await page.locator('.menu-badge-dot').isVisible(),true);
  assert.equal(await page.locator('.active-tag-chip').count(),2);
  await page.keyboard.press('Escape');await page.waitForTimeout(180);
  assert.equal(await page.locator('#topbar-menu').isVisible(),false);
  assert.equal(await page.locator('.active-tag-chip').count(),2,'Escape closes popover without clearing active tags');
  await menuTrigger.click();await page.getByRole('button',{name:/标签筛选/}).click();
  await page.getByRole('button',{name:'清空',exact:true}).click();await page.getByRole('button',{name:'关闭标签面板'}).click();
  console.log('PASS IME focus path, OR tag filtering, and Escape layering');

  await page.locator('.searchbox').click();await page.getByLabel('搜索收藏').dispatchEvent('compositionstart',{data:''});await page.keyboard.insertText('zhihu');assert.equal(await page.locator('.bookmark').count(),32);await page.getByLabel('搜索收藏').fill('知乎');await page.getByLabel('搜索收藏').dispatchEvent('compositionend',{data:'知乎'});assert.equal(await page.locator('.bookmark').count(),1);await page.keyboard.press('Escape');await page.waitForTimeout(240);console.log('PASS composition commits before filtering');

  const before=await page.evaluate(async()=> (await (await fetch('/api/library')).json()).bookmarks.map(b=>b.id));
  const first=await page.locator('.bookmark-link').nth(0).boundingBox();const third=await page.locator('.bookmark-link').nth(2).boundingBox();
  await page.mouse.move(first.x+first.width/2,first.y+30);await page.mouse.down();await page.mouse.move(third.x+third.width/2,third.y+30,{steps:15});await page.waitForTimeout(200);await page.mouse.up();await page.waitForTimeout(400);
  const after=await page.evaluate(async()=> (await (await fetch('/api/library')).json()).bookmarks.map(b=>b.id));assert.notDeepEqual(after,before);assert.equal(after[2],before[0]);console.log('PASS desktop drag order persisted');

  await menuTrigger.click();await page.getByRole('button',{name:'布局设置',exact:true}).click(); const fields=page.getByRole('dialog').getByRole('spinbutton');await fields.nth(0).fill('6');await fields.nth(1).fill('3');await page.getByRole('button',{name:'保存布局'}).click();await page.getByRole('dialog').waitFor({state:'hidden'});assert.equal(await page.locator('.bookmark').count(),18);console.log('PASS configurable grid and automatic pagination');

  await menuTrigger.click();await page.getByRole('button',{name:'添加书签',exact:true}).click();await page.getByLabel('网址',{exact:true}).fill('https://example.com/0');await page.getByLabel('标题',{exact:true}).focus();await page.getByText('这个网址已收藏为', {exact:false}).waitFor();await page.getByRole('button',{name:'定位已有书签'}).click();console.log('PASS duplicate URL locate');

  await page.getByRole('link',{name:'GitHub',exact:true}).click({button:'right'});
  await page.locator('.bookmark-delete').first().waitFor();
  await page.mouse.move(10,10);await page.screenshot({path:'.impeccable/review/edit-mode.png',fullPage:true});
  const editBefore=await page.evaluate(async()=> (await (await fetch('/api/library')).json()).bookmarks.map(b=>b.id));
  const editFirst=await page.locator('.bookmark-link').nth(0).boundingBox();const editThird=await page.locator('.bookmark-link').nth(2).boundingBox();
  await page.mouse.move(editFirst.x+editFirst.width/2,editFirst.y+30);await page.mouse.down();await page.mouse.move(editThird.x+editThird.width/2,editThird.y+30,{steps:10});await page.mouse.up();await page.waitForTimeout(250);
  const editAfter=await page.evaluate(async()=> (await (await fetch('/api/library')).json()).bookmarks.map(b=>b.id));assert.deepEqual(editAfter,editBefore);
  await page.getByRole('button',{name:'编辑 GitHub',exact:true}).click();await page.getByLabel('标题',{exact:true}).fill('GitHub 项目');await page.getByRole('button',{name:'保存修改'}).click();await page.getByRole('dialog').waitFor({state:'hidden'});
  await page.getByRole('button',{name:'编辑 GitHub 项目',exact:true}).waitFor();
  const colBox=await page.locator('.collection').boundingBox();
  await page.mouse.click(colBox.x+colBox.width-20,colBox.y+colBox.height-20);
  await page.getByRole('link',{name:'GitHub 项目',exact:true}).waitFor();assert.equal(await page.locator('.bookmark-delete').count(),0);
  await page.locator('.searchbox').click();await page.getByLabel('搜索收藏').fill('GitHub 项目');await page.getByRole('link',{name:'GitHub 项目',exact:true}).click({button:'right'});await page.getByRole('button',{name:'编辑 GitHub 项目',exact:true}).waitFor();
  await page.keyboard.press('Escape');await page.getByRole('link',{name:'GitHub 项目',exact:true}).waitFor();assert.equal(await page.locator('.bookmark-delete').count(),0);
  await page.keyboard.press('Escape');await page.waitForTimeout(240);assert.equal(await page.locator('.bookmark').count(),18);
  console.log('PASS right-click edit mode, drag lock, blank-space/Escape exit');

  // Cross-page edge dwell.
  const draggedID=await page.locator('.bookmark').first().getAttribute('data-bookmark-id');const box=await page.locator('.bookmark-link').first().boundingBox();const surface=await page.locator('.collection').boundingBox();
  await page.mouse.move(box.x+box.width/2,box.y+30);await page.mouse.down();await page.mouse.move(surface.x+surface.width+8,surface.y+55,{steps:15});await page.waitForTimeout(730);await page.mouse.up();await page.waitForTimeout(400);
  const moved=await page.evaluate(async id=>(await (await fetch('/api/library')).json()).bookmarks.findIndex(b=>b.id===id),draggedID);assert.ok(moved>=18,`cross-page index ${moved}`);console.log('PASS edge-dwell cross-page drag');

  await page.getByRole('button',{name:'第 1 页'}).click();
  await page.route('**/api/metadata',route=>route.fulfill({json:{title:'新收藏',icon:'',warning:''}}));
  await menuTrigger.click();await page.getByRole('button',{name:'添加书签',exact:true}).click();await page.getByLabel('网址',{exact:true}).fill('https://example.com/new');await page.getByLabel('标题',{exact:true}).focus();await page.waitForTimeout(150);assert.equal(await page.getByLabel('标题',{exact:true}).inputValue(),'新收藏');await page.getByRole('button',{name:'保存书签'}).click();await page.getByRole('dialog').waitFor({state:'hidden'});await page.getByRole('link',{name:'新收藏',exact:true}).click({button:'right'});await page.getByRole('button',{name:'删除 新收藏',exact:true}).click();await page.getByRole('button',{name:'删除书签',exact:true}).click();await page.getByRole('dialog').waitFor({state:'hidden'});await page.getByRole('button',{name:'完成',exact:true}).click();assert.equal(await page.locator('.bookmark-delete').count(),0);await page.unroute('**/api/metadata');console.log('PASS add metadata form and confirmed delete');

  const blocked=await page.evaluate(async()=>await(await fetch('/api/metadata',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({url:'http://127.0.0.1/'})})).json());assert.ok(blocked.warning);assert.equal(blocked.icon,'');console.log('PASS private-network metadata refused with manual fallback');
  await page.getByRole('button',{name:'第 1 页'}).click();await page.waitForTimeout(2700);await page.mouse.move(10,10);await page.screenshot({path:'.impeccable/review/desktop.png',fullPage:true});
  await menuTrigger.click();await page.getByRole('button',{name:'标签筛选'}).click();await page.waitForTimeout(160);await page.screenshot({path:'.impeccable/review/tags.png',fullPage:true});await page.getByRole('button',{name:'关闭标签面板'}).click();

  const mobileContext=await browser.newContext({viewport:{width:390,height:844},isMobile:true,hasTouch:true,storageState:await context.storageState()});const mobile=await mobileContext.newPage();mobile.on('pageerror',err=>errors.push(err.message));await mobile.goto(origin);await mobile.locator('.bookmark').first().waitFor();assert.equal(await mobile.locator('.bookmark').count(),20);
  const mobileSearchBox=await mobile.locator('.searchbox').boundingBox();
  const mobileMenuBox=await mobile.locator('.menu-trigger').boundingBox();
  assert.ok(Math.abs(mobileSearchBox.y-mobileMenuBox.y)<=1,`mobile single-row topbar y: ${mobileSearchBox.y} vs ${mobileMenuBox.y}`);
  assert.ok(mobileSearchBox.width<=40,`mobile collapsed search width ${mobileSearchBox.width}`);
  const cdp=await mobileContext.newCDPSession(mobile);const one=await mobile.locator('.bookmark-link').nth(0).boundingBox();const two=await mobile.locator('.bookmark-link').nth(1).boundingBox();const mobileBefore=await mobile.evaluate(async()=>(await(await fetch('/api/library')).json()).bookmarks.map(b=>b.id));
  const start={x:one.x+one.width/2,y:one.y+25};const end={x:two.x+two.width/2,y:two.y+25};
  await cdp.send('Input.dispatchTouchEvent',{type:'touchStart',touchPoints:[start]});await mobile.waitForTimeout(380);for(let i=1;i<=8;i++){await cdp.send('Input.dispatchTouchEvent',{type:'touchMove',touchPoints:[{x:start.x+(end.x-start.x)*i/8,y:start.y}]});await mobile.waitForTimeout(25);}await cdp.send('Input.dispatchTouchEvent',{type:'touchEnd',touchPoints:[]});await mobile.waitForTimeout(500);
  const mobileAfter=await mobile.evaluate(async()=>(await(await fetch('/api/library')).json()).bookmarks.map(b=>b.id));assert.notDeepEqual(mobileAfter,mobileBefore);console.log('PASS mobile long-press touch drag');
  await cdp.send('Input.dispatchTouchEvent',{type:'touchStart',touchPoints:[{x:340,y:350}]});await cdp.send('Input.dispatchTouchEvent',{type:'touchMove',touchPoints:[{x:90,y:355}]});await cdp.send('Input.dispatchTouchEvent',{type:'touchEnd',touchPoints:[]});await mobile.waitForTimeout(200);assert.match(await mobile.locator('.page-count').innerText(),/2 \/ 2/);console.log('PASS mobile swipe pagination');
  await mobile.getByRole('button',{name:'上一页'}).click();
  const mobileID=await mobile.locator('.bookmark').first().getAttribute('data-bookmark-id');const firstTouch=await mobile.locator('.bookmark-link').first().boundingBox();const mobileSurface=await mobile.locator('.collection').boundingBox();const from={x:firstTouch.x+firstTouch.width/2,y:firstTouch.y+24};
  await cdp.send('Input.dispatchTouchEvent',{type:'touchStart',touchPoints:[from]});await mobile.waitForTimeout(380);await cdp.send('Input.dispatchTouchEvent',{type:'touchMove',touchPoints:[{x:mobileSurface.x+mobileSurface.width-5,y:from.y}]});await mobile.waitForTimeout(730);await cdp.send('Input.dispatchTouchEvent',{type:'touchMove',touchPoints:[{x:195,y:from.y}]});await cdp.send('Input.dispatchTouchEvent',{type:'touchEnd',touchPoints:[]});await mobile.waitForTimeout(400);const mobileIndex=await mobile.evaluate(async id=>(await(await fetch('/api/library')).json()).bookmarks.findIndex(b=>b.id===id),mobileID);assert.ok(mobileIndex>=20,`touch cross-page index ${mobileIndex}`);console.log('PASS mobile edge-dwell cross-page drag');
  await mobile.getByRole('button',{name:'第 1 页'}).click();await mobile.waitForTimeout(200);assert.equal(await mobile.locator('.usage-hint').count(),0);await mobile.screenshot({path:'.impeccable/review/mobile.png',fullPage:true});
  await mobile.getByRole('button',{name:'菜单',exact:true}).click();await mobile.getByRole('button',{name:'编辑书签',exact:true}).click();await mobile.locator('.bookmark-delete').first().waitFor();await mobile.screenshot({path:'.impeccable/review/mobile-edit.png',fullPage:true});await mobile.getByRole('button',{name:'完成',exact:true}).click();assert.equal(await mobile.locator('.bookmark-delete').count(),0);console.log('PASS mobile edit mode via menu');
  await mobile.getByRole('button',{name:'菜单',exact:true}).click();await mobile.getByRole('button',{name:'标签筛选'}).click();await mobile.waitForTimeout(160);
  const searchBox=await mobile.locator('.searchbox').boundingBox();const tagBox=await mobile.locator('#topbar-menu').boundingBox();
  assert.ok(tagBox.y>=searchBox.y+searchBox.height,`mobile tag popover y ${tagBox.y} < search bottom ${searchBox.y+searchBox.height}`);
  await mobile.screenshot({path:'.impeccable/review/mobile-tags.png',fullPage:true});await mobile.getByRole('button',{name:'关闭标签面板'}).click();console.log('PASS mobile tag panel leaves search visible');
  assert.equal(await mobile.evaluate(()=>document.documentElement.scrollWidth>innerWidth),false);await page.emulateMedia({colorScheme:'dark'});await page.waitForTimeout(250);await page.screenshot({path:'.impeccable/review/dark.png',fullPage:true});assert.deepEqual(errors,[]);console.log('PASS mobile overflow and browser runtime errors; screenshots saved');
} catch(error) { console.error(logs); throw error; }
finally { if(browser)await browser.close();if(server.exitCode===null){const exited=new Promise(r=>server.once('exit',r));server.kill();await exited;}await rm(dir,{recursive:true,force:true}); }
