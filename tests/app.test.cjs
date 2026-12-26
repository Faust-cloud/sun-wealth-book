// From repo root: npm install --no-save playwright-core@1.66.1 && node --test tests/*.test.cjs
// Requires Chrome. The temporary server exposes only the app's static assets.
const {test, before, after} = require('node:test');
const assert = require('node:assert/strict');
const {createServer} = require('node:http');
const {readFileSync} = require('node:fs');
const {chromium} = require('playwright-core');
const server = createServer((req, res) => {
  const path = req.url.split('?')[0].slice(1) || 'index.html';
  if (path === 'seed.html') return res.writeHead(200, {'Content-Type':'text/html'}).end('<!doctype html>');
  const types = {html:'text/html', js:'text/javascript', png:'image/png', svg:'image/svg+xml', webmanifest:'application/manifest+json'};
  if (!/^[\w.-]+$/.test(path) || !types[path.split('.').pop()]) return res.writeHead(404).end();
  try {
    const file = readFileSync(path);
    res.setHeader('Content-Type', types[path.split('.').pop()]);
    res.end(file);
  } catch { res.writeHead(404).end(); }
});
let browser, url;
before(async () => {
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  url = 'http://localhost:' + server.address().port + '/';
  browser = await chromium.launch({channel:'chrome'});
});
after(async () => { await browser?.close(); server.close(); });
async function openApp(t, hash='') {
  const page = await browser.newPage({locale:'zh-CN'});
  t.after(() => page.close());
  page.setDefaultTimeout(5000);
  await page.goto(url+'index.html');
  await page.waitForFunction(() => navigator.serviceWorker.controller);
  await page.goto(url+hash);
  return page;
}
test('activation cleans up only this app and preserves offline use', async t => {
  const page = await browser.newPage();
  t.after(() => page.close());
  page.setDefaultTimeout(5000);
  await page.goto(url+'seed.html');
  await page.evaluate(async prefix => {
    await caches.open(prefix+'0');
    await caches.open('neighbor-v1');
  }, prefix);
  await page.goto(url);
  await page.waitForFunction(() => navigator.serviceWorker.controller);
  const keys = await page.evaluate(() => caches.keys());
  assert.ok(keys.includes('neighbor-v1'));
  assert.ok(!keys.includes(prefix+'0'));
  await page.context().setOffline(true);
  assert.equal((await page.reload()).status(), 200);
});
const prefix = 'sunbook-v';
async function restore(p,note='old',extra={}) {
  await p.click('[data-x=res]');
  await p.fill('#restxt',JSON.stringify({v:2,notes:[{id:'abc',n:'001',text:'测试',note,t:1000,...extra}]}));
  await p.click('[data-x=respaste]');
}
test('old backups cannot undo an edit or a cleared note',async t=>{
  const p=await openApp(t,'#/notes');
  await restore(p);
  for(const value of ['new','']){
    await p.click('[data-ed]');
    await p.fill('#nta',value);
    await p.click('[data-a=save]');
    await restore(p);
    assert.equal(await p.evaluate(()=>JSON.parse(localStorage['sunbook:notes'])[0].note),value);
  }
});
test('failed restore cannot report success or change the list',async t=>{
  const p=await openApp(t,'#/notes');
  await p.evaluate(()=>{Storage.prototype.setItem=()=>{throw new DOMException('quota')}});
  await restore(p);
  assert.match(await p.innerText('#bakbox'),/失败/);
  assert.equal(await p.locator('[data-ed]').count(),0);
});
test('tag searches give navigable hits',async t=>{
  const p=await openApp(t);
  await p.fill('#q','马东推荐');
  await p.press('#q','Enter');
  assert.match(await p.innerText('.qsum'),/1 章，共 1 处/);
  await p.waitForSelector('.chap mark');
  assert.equal(await p.locator('.chap mark').count(),1);
  await p.click("#fclose");
  assert.doesNotMatch(await p.innerText(".chap h2"),/马东推荐/);
});
test('edits can be retried after a storage error',async t=>{
  const p=await openApp(t,'#/notes');
  await restore(p);
  await p.click('[data-ed]');
  await p.fill('#nta','draft');
  await p.evaluate(()=>{
    const set=Storage.prototype.setItem;
    Storage.prototype.setItem=function(){
      Storage.prototype.setItem=set;
      throw new DOMException('quota');
    };
  });
  let error;
  p.once('dialog',async d=>{error=d.message();await d.accept()});
  await p.click('[data-a=save]');
  assert.match(error,/保存失败/);
  assert.equal(await p.inputValue('#nta'),'draft');
  assert.equal(await p.evaluate(()=>JSON.parse(localStorage['sunbook:notes'])[0].note),'old');
  await p.click('[data-a=save]');
  await p.reload();
  assert.equal(await p.innerText('.nn'),'draft');
});
test('a newer backup can update or explicitly clear a note',async t=>{
  const p=await openApp(t,'#/notes');
  await restore(p);
  await restore(p,'new',{updatedAt:2000});
  assert.equal(await p.innerText('.nn'),'new');
  await restore(p,'',{updatedAt:3000});
  assert.equal(await p.locator('.nn').count(),0);
});
