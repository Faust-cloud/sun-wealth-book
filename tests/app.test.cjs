// From repo root: npm install --no-save playwright-core@1.66.1 && node --test tests/*.test.cjs
// Requires Chrome and Python 3 for ZIP verification. The temporary server exposes only the app's static assets.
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
test('mobile snippets target the selected match and the drawer stays usable',async t=>{
  const p=await openApp(t,'#/088');
  await p.setViewportSize({width:390,height:844});
  await p.mouse.move(12,12); await p.click('#menu');
  await p.fill('#q','不确定性');
  await p.waitForSelector('.snip');
  assert.equal(await p.isVisible('#find'),false);
  assert.equal(await p.evaluate(()=>document.querySelector('#side').scrollTop),0);
  const second=p.locator('.snip').nth(1);
  const n=await second.getAttribute('data-n');
  const index=Number(await second.getAttribute('data-hit'));
  assert.ok(index>0);
  await second.click();
  await p.waitForFunction(n=>location.hash==='#/'+n && CUR===+n-1 && !document.body.classList.contains('nav'),n);
  assert.equal(await p.evaluate(()=>[...document.querySelectorAll('.chap mark')].indexOf(document.querySelector('.chap mark.cur'))),index);
  await p.mouse.move(12,12); await p.click('#menu');
  await p.locator('.snip').first().click();
  assert.match(await p.innerText('#fpos'),/^1 \/ /);
  await p.click('#fclose');
  assert.equal(await p.locator('.snip').count(),0);
});
test('layout controls persist, keep the reading paragraph and reset independently of theme',async t=>{
  const p=await openApp(t,'#/088');
  await p.setViewportSize({width:1440,height:810});
  await p.evaluate(()=>{scrollTo(0,1400)});
  await p.waitForFunction(()=>document.body.classList.contains('barhide')); await p.mouse.move(10,10);
  await p.click('#morebtn');
  const anchor=await p.evaluate(()=>[...document.querySelectorAll('.body p')].findIndex(el=>el.getBoundingClientRect().bottom>70));
  assert.ok(anchor>0);
  const top=()=>p.locator('.body p').nth(anchor).evaluate(el=>el.getBoundingClientRect().top);
  const y=await top();
  await p.click('[data-th=green]');
  for(const v of ['sans','loose','wide']) await p.click('[data-value='+v+']');
  await p.click('#fsp');
  assert.ok(Math.abs(await top()-y)<5);
  await p.reload();
  const layout=()=>p.evaluate(()=>{
    const h=document.documentElement,style=getComputedStyle(document.querySelector('.body p'));
    return [h.dataset.face,h.dataset.spacing,h.dataset.width,h.dataset.theme,parseFloat(style.lineHeight)/parseFloat(style.fontSize),style.fontSize];
  });
  assert.deepEqual(await layout(),['sans','loose','wide','green',2.35,'20px']);
  await p.waitForFunction(()=>document.body.classList.contains("barhide") || scrollY<60);
  await p.mouse.move(20,10);
  await p.click('#morebtn');
  await p.click('#resetType');
  assert.deepEqual(await layout(),['serif','normal','normal','green',2,'19px']);
});
test('offline ZIP contains linked chapter notes and portable cross-paragraph anchors',async t=>{
  const p=await openApp(t,'#/notes');
  const items=await p.evaluate(()=>['001','088'].map((n,i)=>{
    const ps=paras(BOOK[+n-1].x),s=3,e=6;
    return {id:'test'+i,n,t:1500000000000,p:0,s,p2:1,e,text:ps[0].slice(s)+'\n'+ps[1].slice(0,e),note:'想法 '+i+' [[知识]]'};
  }));
  await p.click('[data-x=res]');
  await p.fill('#restxt',JSON.stringify({v:2,notes:items}));
  await p.click('[data-x=respaste]');
  await p.context().setOffline(true);
  const wait=p.waitForEvent('download');
  await p.click('[data-x=obsidian]');
  const download=await wait;
  const {execFileSync}=require('node:child_process');
  const files=JSON.parse(execFileSync('python3',['-c',`
import json,sys,zipfile
with zipfile.ZipFile(sys.argv[1]) as z:
    assert not z.testzip()
    print(json.dumps({n:z.read(n).decode('utf8') for n in z.namelist()}))
`,await download.path()],{encoding:'utf8'}));
  const [index,...chapters]=Object.keys(files);
  assert.equal(chapters.length,2);
  for(const name of chapters){
    assert.ok(files[index].includes('[['+name.split('/').pop().slice(0,-3)+']]'));
    const content=files[name];
    const hash=content.match(/回到原文\]\(https:\/\/faust-cloud\.github\.io\/sun-wealth-book\/(#[^)]+)\)/)[1];
    const item=items.find(x=>hash.startsWith('#/'+x.n+'/'));
    assert.ok(content.includes(item.note));
    const fresh=await openApp(t,hash);
    await fresh.waitForSelector('.sourceHit');
    assert.equal(await fresh.locator('.sourceHit').allTextContents().then(a=>a.join('\n')),item.text);
    assert.equal(await fresh.evaluate(()=>localStorage.getItem('sunbook:notes')),null);
    await fresh.goto(url+hash+'1');
    await fresh.waitForSelector('.crumb:has-text("未能定位")');
    assert.equal(await fresh.locator('.sourceHit').count(),0);
  }
});
test('all chapters export as unique files with valid index links and no extra pages',async t=>{
  const p=await openApp(t,'#/notes');
  const stats=await p.evaluate(()=>{
    NOTES=BOOK.map((e,i)=>({n:e.n,id:String(i),p:0,s:0,p2:0,e:4,text:paras(e.x)[0].slice(0,4),t:1500000000000}));
    const [[,index],...files]=obsidianFiles();
    return [files.length,new Set(files.map(([path])=>path)).size,
      files.every(([path,md])=>path.split('/').length===2 && index.includes('[['+path.split('/')[1].slice(0,-3)+']]') && md.includes('[回到原文]'))];
  });
  assert.deepEqual(stats,[145,145,true]);
});
