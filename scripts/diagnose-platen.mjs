import { chromium } from '@playwright/test';
const browser = await chromium.launch({ headless: true, executablePath: process.env.CHROME_PATH || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', args: ['--enable-unsafe-swiftshader', '--use-angle=swiftshader'] });
try {
  const context = await browser.newContext({ viewport: { width: 1440, height: 1000 }, deviceScaleFactor: 1 });
  const page = await context.newPage();
  await page.goto(process.env.TEST_URL || 'http://127.0.0.1:4427', { waitUntil: 'networkidle', timeout: 60000 });
  await page.evaluate(() => document.fonts.ready);
  await page.getByRole('textbox', { name: '日记正文', exact: true }).focus();
  await page.keyboard.insertText('第一行文字。\n第二行文字。\n第三行是当前行。');
  await page.waitForTimeout(400);
  const probe = await page.evaluate(() => {
    const ta = document.querySelector('textarea');
    const app = document.querySelector('.app');
    const mp = document.querySelector('.moving-paper');
    return {
      selectionStart: ta?.selectionStart, valueLength: ta?.value.length,
      writeY: getComputedStyle(app).getPropertyValue('--write-y').trim(),
      writeX: getComputedStyle(app).getPropertyValue('--write-x').trim(),
      transform: getComputedStyle(mp).transform,
      mpWriteY: getComputedStyle(mp).getPropertyValue('--write-y').trim(),
      mpWriteX: getComputedStyle(mp).getPropertyValue('--write-x').trim(),
      mpInline: mp.getAttribute('style'),
      mpCount: document.querySelectorAll('.moving-paper').length,
      mpTransition: getComputedStyle(mp).transitionProperty + ' / ' + getComputedStyle(mp).transitionDuration,
      mpAnim: getComputedStyle(mp).animationName,
    };
  });
  console.log('PROBE', JSON.stringify(probe));
  const info = await page.evaluate(() => {
    const lines = [...document.querySelectorAll('.moving-paper .letter-line')].map(el => { const r = el.getBoundingClientRect(); return { text: el.textContent.slice(0, 12), top: Math.round(r.top), bottom: Math.round(r.bottom) }; });
    const copyLines = [...document.querySelectorAll('.platen-paper-copy .letter-line')].map(el => { const r = el.getBoundingClientRect(); return { text: el.textContent.slice(0, 12), top: Math.round(r.top), bottom: Math.round(r.bottom) }; });
    const rect = sel => { const el = document.querySelector(sel); if (!el) return null; const r = el.getBoundingClientRect(); return { top: Math.round(r.top), bottom: Math.round(r.bottom), left: Math.round(r.left), right: Math.round(r.right) }; };
    return { lines, copyLines, movingPaper: rect('.moving-paper'), paperWindow: rect('.paper-window'), platenWindow: rect('.platen-paper-window'), platenCopy: rect('.platen-paper-copy'), caret: rect('.print-caret') };
  });
  console.log(JSON.stringify(info, null, 2));
  await context.close();
} finally { await browser.close(); }
