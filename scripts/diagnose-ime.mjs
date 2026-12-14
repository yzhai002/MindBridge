import { chromium, expect } from '@playwright/test';
import assert from 'node:assert/strict';
const browser = await chromium.launch({ headless: true, executablePath: process.env.CHROME_PATH || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', args: ['--enable-unsafe-swiftshader', '--use-angle=swiftshader'] });
try {
  const context = await browser.newContext({ viewport: { width: 1440, height: 1000 }, deviceScaleFactor: 1 });
  const page = await context.newPage();
  await page.goto(process.env.TEST_URL || 'http://127.0.0.1:4427', { waitUntil: 'networkidle', timeout: 60000 });
  await page.evaluate(() => document.fonts.ready);
  const editor = page.getByRole('textbox', { name: '日记正文', exact: true });
  await expect(editor).toBeFocused();
  await expect(page.locator('[data-machine-carriage]')).toHaveAttribute('data-machine-carriage', '0');
  await expect(page.locator('.paper-placeholder')).toHaveCount(2);
  const machine = () => page.evaluate(() => {
    const m = document.querySelector('[data-machine-renderer]');
    return { strike: Number(m.dataset.machineStrike), tap: Number(m.dataset.machineTap), key: m.dataset.machineKey,
      value: document.querySelector('.native-editor').value,
      printed: [...document.querySelectorAll('.moving-paper .letter-line span')].map(s => s.textContent).join('') };
  });
  const cdp = await context.newCDPSession(page);
  const before = await machine();
  await cdp.send('Input.imeSetComposition', { text: 'n', selectionStart: 1, selectionEnd: 1 });
  await expect(page.locator('.paper-placeholder')).toHaveCount(0);
  await cdp.send('Input.imeSetComposition', { text: '', selectionStart: 0, selectionEnd: 0 });
  await expect(editor).toHaveValue('');
  await expect(page.locator('.paper-placeholder')).toHaveCount(2);
  await cdp.send('Input.imeSetComposition', { text: 'n', selectionStart: 1, selectionEnd: 1 });
  await expect(page.locator('.paper-placeholder')).toHaveCount(0);
  for (const [key, code, vk] of [['i', 'KeyI', 73], ['h', 'KeyH', 72], ['a', 'KeyA', 65], ['o', 'KeyO', 79]]) {
    // Real IME keydowns carry no text: the IME consumes them. rawKeyDown matches that.
    await cdp.send('Input.dispatchKeyEvent', { type: 'rawKeyDown', key, code, windowsVirtualKeyCode: vk, nativeVirtualKeyCode: vk });
    await page.waitForTimeout(60);
  }
  const during = await machine();
  assert.equal(during.printed, '', '组合期间纸面不能落墨');
  assert.equal(during.strike, before.strike, '组合期间不能产生击打');
  assert(during.tap > before.tap + 3, `拼音按键必须驱动键帽下压: before=${before.tap} during=${during.tap}`);
  await cdp.send('Input.insertText', { text: '你好' });
  await page.waitForTimeout(600);
  const after = await machine();
  assert(after.value.endsWith('你好'), `确认后正文应以你好结尾: ${JSON.stringify(after.value)}`);
  assert.equal(after.printed, '你好', '确认后纸面落墨');
  assert.equal(after.strike, before.strike + 2, `确认两个汉字应连打两次: before=${before.strike} after=${after.strike}`);
  console.log('PASS 中文组合按键键帽下压、确认按字数连打', JSON.stringify({ beforeTap: before.tap, duringTap: during.tap, beforeStrike: before.strike, afterStrike: after.strike, printed: after.printed }));
  await context.close();
} finally { await browser.close(); }
