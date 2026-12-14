import { chromium } from '@playwright/test';
import { strict as assert } from 'node:assert';
import { mkdir, writeFile } from 'node:fs/promises';
const base=process.env.TEST_URL||'http://127.0.0.1:4427';
const browser=await chromium.launch({headless:true,executablePath:process.env.CHROME_PATH||'/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',args:['--enable-unsafe-swiftshader','--use-angle=swiftshader','--disable-dev-shm-usage']});
const context=await browser.newContext({viewport:{width:1440,height:1050},deviceScaleFactor:1,reducedMotion:'reduce'});
const page=await context.newPage();const errors=[];page.on('pageerror',e=>errors.push(e.message));
const report=[];const check=(name,details='')=>{report.push({name,result:'PASS',details});console.log('PASS',name,details);};
const editor=()=>page.getByRole('textbox',{name:'日记正文',exact:true});
async function dbAll(){return page.evaluate(()=>new Promise((resolve,reject)=>{const r=indexedDB.open('dear-diary-local-v1',1);r.onsuccess=()=>{const q=r.result.transaction('diaries').objectStore('diaries').getAll();q.onsuccess=()=>resolve(q.result);q.onerror=()=>reject(q.error);};}));}
async function waitSaved(){await page.waitForFunction(()=>document.querySelector('.status-line')?.textContent?.includes('草稿已保存在此设备'),{},{timeout:30000});}
try {
  await page.goto(base,{waitUntil:'networkidle',timeout:60000});await editor().waitFor();await page.waitForFunction(()=>!document.querySelector('textarea')?.disabled);await page.evaluate(()=>document.fonts.ready);
  await editor().focus();await editor().pressSequentially('Hello, Diary!',{delay:18});await page.keyboard.insertText(' 今天的风很轻。');await editor().press('Enter');await page.keyboard.insertText('中英文混合，punctuation；空格 and spaces.');
  const mixed=await editor().inputValue();assert.equal(mixed,'Hello, Diary! 今天的风很轻。\n中英文混合，punctuation；空格 and spaces.');await waitSaved();check('原生英文输入、中文文本插入与 Enter 正文一致','中文使用脚本insertText，不是操作系统输入法测试');
  const cdp=await context.newCDPSession(page);
  await editor().press('End');const preIME=await editor().inputValue();
  await cdp.send('Input.imeSetComposition',{text:'nihao',selectionStart:5,selectionEnd:5});
  const confirmedDuring=await page.evaluate(()=>[...document.querySelectorAll('.letter-line span')].map(s=>s.textContent).join(''));
  assert(!confirmedDuring.includes('nihao'));await cdp.send('Input.insertText',{text:'你好'});
  await page.waitForFunction(()=>document.querySelector('textarea')?.value.endsWith('你好'));
  assert.equal(await editor().inputValue(),preIME+'你好');check('CDP composition候选不落墨，确认仅提交一次','浏览器组合事件链模拟，未调用真实中文输入法');
  await editor().press('ControlOrMeta+a');await page.keyboard.insertText('测试撤销 Undo 123');await editor().press('ControlOrMeta+z');assert.equal(await editor().inputValue(),preIME+'你好');await editor().press('ControlOrMeta+Shift+z');assert.equal(await editor().inputValue(),'测试撤销 Undo 123');await editor().press('Backspace');assert.equal(await editor().inputValue(),'测试撤销 Undo 12');check('全选替换、退格、原生撤销与重做');
  const long=Array.from({length:100},(_,i)=>`第${i+1}行：花园里吹来温柔的风。Letter ${i+1}, English 与中文，标点和空格。`).join('\n');
  await editor().fill(long);await waitSaved();const beforeReload=await editor().inputValue();await page.reload({waitUntil:'networkidle'});await editor().waitFor();await page.waitForFunction(()=>!document.querySelector('textarea')?.disabled);assert.equal(await editor().inputValue(),beforeReload);const pageCount=await page.locator('.writing-status').innerText();assert(/\/ ([4-9]|\d{2,}) 页/.test(pageCount));check('长文超过三页，草稿刷新完整恢复',pageCount.replaceAll('\n',' '));
  const offsetBefore=await page.locator('.moving-paper').getAttribute('data-row');await editor().focus();await editor().evaluate(el=>{el.setSelectionRange(el.value.length,el.value.length);el.dispatchEvent(new Event('select',{bubbles:true}));});await editor().press('Enter');await page.keyboard.insertText('跨页之后仍然可靠。');const finalText=await editor().inputValue();await waitSaved();
  await page.evaluate(()=>{window.__put=IDBObjectStore.prototype.put;IDBObjectStore.prototype.put=function(...a){if(this.name==='diaries')throw new DOMException('Injected storage failure','QuotaExceededError');return window.__put.apply(this,a);};});
  await page.getByRole('button',{name:'完成书写',exact:true}).click();await page.getByRole('alert').waitFor();assert.equal(await editor().inputValue(),finalText);assert.equal(await page.locator('.app.phase-writing').count(),1);assert.equal((await dbAll()).length,0);check('保存失败不清空正文、不提前播放完成动画');
  await page.evaluate(()=>{IDBObjectStore.prototype.put=window.__put;});
  await page.getByRole('button',{name:'完成书写',exact:true}).evaluate(el=>{el.click();el.click();el.click();});
  await page.locator('.app.phase-finished').waitFor({timeout:30000});let rows=await dbAll();assert.equal(rows.length,1);assert.equal(rows[0].text,finalText);assert(rows[0].pages.length>=3);const originalId=rows[0].id,createdAt=rows[0].createdAt;check('连续完成仅创建一篇；全部正文与分页成功提交');
  await page.getByRole('button',{name:'天气：雨',exact:true}).click();await page.getByRole('button',{name:'添加花园邮票',exact:true}).click();await page.getByRole('button',{name:'贴纸左移',exact:true}).click();await page.getByRole('button',{name:'贴纸顺时针旋转',exact:true}).click();await page.getByRole('button',{name:'收藏日记',exact:true}).click();await page.getByRole('button',{name:'收入日记本',exact:true}).click();
  const indexItem=page.locator('.note-index-entry').first();
  const openButton=page.locator('.note-index-open').first();await openButton.waitFor();await openButton.click();
  await page.locator('.app.phase-finished').waitFor();rows=await dbAll();assert.equal(rows[0].weather,'rain');assert.equal(rows[0].favorite,true);assert.equal(rows[0].stickers.length,1);assert.equal(rows[0].stickers[0].rotation,5);assert.equal(rows[0].stickers[0].x,420);check('天气、收藏与贴纸坐标/旋转重开后保留');
  await page.getByRole('button',{name:'继续编辑',exact:true}).click();await editor().waitFor();assert.equal(await editor().inputValue(),finalText);await editor().focus();await editor().evaluate(el=>{el.setSelectionRange(el.value.length,el.value.length);el.dispatchEvent(new Event('select',{bubbles:true}));});await page.keyboard.insertText('\n再次编辑，不创建副本。');const edited=await editor().inputValue();await page.getByRole('button',{name:'完成书写',exact:true}).click();await page.locator('.app.phase-finished').waitFor();rows=await dbAll();assert.equal(rows.length,1);assert.equal(rows[0].id,originalId);assert.equal(rows[0].createdAt,createdAt);assert.equal(rows[0].text,edited);check('继续编辑更新原记录并保留创建时间');
  await page.getByRole('button',{name:'删除这篇日记',exact:true}).click();await page.getByRole('button',{name:'移到回收站',exact:true}).click();await page.getByText('已移到回收站，可随时恢复。').waitFor();rows=await dbAll();assert(rows[0].deletedAt);await page.getByRole('button',{name:'回收站',exact:true}).click();await page.getByRole('button',{name:/还原/}).first().click();await page.waitForFunction(async()=>{return await new Promise(resolve=>{const r=indexedDB.open('dear-diary-local-v1');r.onsuccess=()=>{const q=r.result.transaction('diaries').objectStore('diaries').getAll();q.onsuccess=()=>resolve(!q.result[0].deletedAt);};});});check('删除确认与回收站恢复');
  check('未处理页面异常',JSON.stringify(errors));assert.equal(errors.length,0);
  await mkdir('test-results',{recursive:true});await page.screenshot({path:'test-results/notebook.png',fullPage:true});
  // This context contains fixtures only, never a user's private diary.
  await context.close();
  const mobileContext=await browser.newContext({viewport:{width:390,height:844},deviceScaleFactor:1,isMobile:true,hasTouch:true,reducedMotion:'reduce'});const mp=await mobileContext.newPage();await mp.goto(base,{waitUntil:'networkidle'});await mp.getByRole('textbox',{name:'日记正文',exact:true}).waitFor();await mp.getByRole('textbox',{name:'日记正文',exact:true}).fill('手机写作测试，中文与 English。');await mp.setViewportSize({width:390,height:480});await mp.getByRole('textbox',{name:'日记正文',exact:true}).focus();const bounds=await mp.getByRole('button',{name:'完成书写',exact:true}).boundingBox();assert(bounds&&bounds.y+bounds.height<=480);assert.equal(await mp.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true);await mp.screenshot({path:'test-results/mobile-keyboard-viewport.png'});await mp.getByRole('button',{name:'完成书写',exact:true}).click();await mp.locator('.app.phase-finished').waitFor();check('手机布局与缩小可视区保存','模拟390×480视口；非真实软键盘');await mobileContext.close();
  await writeFile('test-results/results.json',JSON.stringify({date:new Date().toISOString(),report,notVerified:['真实操作系统中文输入法候选面板','iOS/Android真机软键盘','实体扬声器/耳机试听']},null,2));
} catch(error) {console.error(error);await mkdir('test-results',{recursive:true});if(!page.isClosed())await page.screenshot({path:'test-results/failure.png',fullPage:true});process.exitCode=1;}
finally{await browser.close();}
