import { chromium, expect as playwrightExpect } from '@playwright/test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { writeFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';

// Standalone verification only. No product imports, DB writes, persistent browser,
// user profile, fabricated input events, mocked audio, or fixture files.
const base = process.env.TEST_URL || 'http://127.0.0.1:4427';
const executablePath = process.env.CHROME_PATH || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const output = fileURLToPath(new URL('../test-results/regression.json', import.meta.url));
const expect = playwrightExpect.configure({ timeout: 15_000 });
const report = {
  startedAt: new Date().toISOString(), base, executablePath, node: process.version,
  isolation: 'Fresh non-persistent contexts, sequentially, one tab each; no user browser access.',
  inputMethod: 'Playwright native keyboard.insertText / press / pressSequentially; trusted input is observed, never dispatched.',
  notVerified: ['真实操作系统 IME 候选与确认', 'iOS/Android 真机软键盘', '实体扬声器/耳机的耳听效果', '实体 GPU 性能（本次使用 SwiftShader WebGL2）'],
  checks: [], contexts: [], screenshots: [], cleanup: {},
};
const hash = value => createHash('sha256').update(value).digest('hex');
const editor = page => page.getByRole('textbox', { name: '日记正文', exact: true });
const summaries = page => page.locator('.note-index-entry .note-index-summary');
const machine = page => page.locator('[data-machine-renderer]');

async function check(id, name, fn) {
  const item = { id, name, status: 'RUNNING', evidence: {} };
  report.checks.push(item);
  const start = Date.now();
  try {
    await fn(item.evidence);
    item.status = 'PASS';
  } catch (error) {
    item.status = 'FAIL';
    item.error = { name: error.name, message: error.message, stack: error.stack };
  }
  item.durationMs = Date.now() - start;
  console.log(`${item.status} ${id}: ${name}${item.error ? `\n${item.error.message}` : ''}`);
  return item.status === 'PASS';
}
function blocked(ids, reason) {
  for (const id of ids) report.checks.push({ id, status: 'BLOCKED', reason });
}

// Passive observation. Native implementations are always called with their original
// arguments and return values. The only intentional fault injection is no-WebGL.
function observe({ noWebGL }) {
  const r = window.__regression = {
    initialStorageKeys: Object.keys(localStorage), inputs: [], starts: [], wavFetches: [],
    wavBodies: [], decoded: [], webglCalls: [], drawCalls: 0, twoDCalls: 0,
  };
  for (const type of ['keydown', 'beforeinput', 'input', 'compositionstart', 'compositionend']) {
    document.addEventListener(type, event => {
      if (!event.target?.matches?.('.native-editor')) return;
      r.inputs.push({ type, key: event.key, data: event.data, inputType: event.inputType,
        trusted: event.isTrusted, composing: event.isComposing, value: event.target.value,
        selection: event.target.selectionStart, at: performance.now() });
    }, true);
  }
  const getContext = HTMLCanvasElement.prototype.getContext;
  HTMLCanvasElement.prototype.getContext = function (type, ...args) {
    if (/^(webgl2?|experimental-webgl2?)$/i.test(type)) {
      if (noWebGL) {
        r.webglCalls.push({ type, blocked: true, success: false });
        return null;
      }
      const result = getContext.call(this, type, ...args);
      r.webglCalls.push({ type, blocked: false, success: Boolean(result), connected: this.isConnected });
      return result;
    }
    if (type === '2d') r.twoDCalls++;
    return getContext.call(this, type, ...args);
  };
  for (const method of ['drawElements', 'drawArrays', 'drawElementsInstanced', 'drawArraysInstanced']) {
    const native = WebGL2RenderingContext.prototype[method];
    WebGL2RenderingContext.prototype[method] = function (...args) {
      const result = native.apply(this, args);
      r.drawCalls++;
      return result;
    };
  }
  const wav = url => /\/[^/]+\.wav(?:\?|$)/i.test(url);
  const fetch = window.fetch;
  window.fetch = function (...args) {
    const url = new URL(typeof args[0] === 'string' || args[0] instanceof URL ? args[0] : args[0].url, location.href).href;
    const entry = wav(url) ? { url, at: performance.now() } : undefined;
    if (entry) r.wavFetches.push(entry);
    const result = fetch.apply(this, args);
    if (entry) result.then(response => { entry.status = response.status; }, error => { entry.error = String(error); });
    return result;
  };
  const arrayUrls = new WeakMap();
  const bufferUrls = new WeakMap();
  const arrayBuffer = Response.prototype.arrayBuffer;
  Response.prototype.arrayBuffer = function (...args) {
    const url = this.url;
    const result = arrayBuffer.apply(this, args);
    result.then(bytes => {
      if (!wav(url)) return;
      arrayUrls.set(bytes, url);
      const view = new Uint8Array(bytes);
      r.wavBodies.push({ url, bytes: bytes.byteLength,
        riff: String.fromCharCode(...view.slice(0, 4)), wave: String.fromCharCode(...view.slice(8, 12)) });
    }, () => {});
    return result;
  };
  const decode = BaseAudioContext.prototype.decodeAudioData;
  BaseAudioContext.prototype.decodeAudioData = function (...args) {
    const url = arrayUrls.get(args[0]);
    const result = decode.apply(this, args);
    result.then(buffer => {
      bufferUrls.set(buffer, url);
      let peak = 0;
      for (const value of buffer.getChannelData(0)) peak = Math.max(peak, Math.abs(value));
      r.decoded.push({ url, duration: buffer.duration, sampleRate: buffer.sampleRate, channels: buffer.numberOfChannels, peak });
    }, () => {});
    return result;
  };
  const start = AudioBufferSourceNode.prototype.start;
  AudioBufferSourceNode.prototype.start = function (...args) {
    const result = start.apply(this, args);
    const lastInput = r.inputs.findLast(event => event.type === 'input');
    r.starts.push({ url: bufferUrls.get(this.buffer), contextState: this.context.state,
      duration: this.buffer?.duration, at: performance.now(), audioTime: this.context.currentTime,
      inputIndex: r.inputs.lastIndexOf(lastInput), value: document.querySelector('.native-editor')?.value });
    return result;
  };
}

// Only readonly transactions, with every auxiliary connection explicitly closed.
async function readStore(page, store, key) {
  return page.evaluate(({ store, key }) => new Promise((resolve, reject) => {
    const request = indexedDB.open('dear-diary-local-v1');
    request.onerror = () => reject(request.error);
    request.onsuccess = () => {
      const db = request.result;
      const tx = db.transaction(store, 'readonly');
      const query = key === undefined ? tx.objectStore(store).getAll() : tx.objectStore(store).get(key);
      let result;
      query.onsuccess = () => { result = query.result; };
      tx.oncomplete = () => { db.close(); resolve(result); };
      tx.onerror = tx.onabort = () => { db.close(); reject(tx.error || query.error); };
    };
  }), { store, key });
}
const diaries = page => readStore(page, 'diaries');
const draft = page => readStore(page, 'state', 'draft');
async function waitDraft(page, text) {
  await expect.poll(async () => (await draft(page))?.text, { message: '原生输入必须完整持久化到草稿' }).toBe(text);
  await expect(page.locator('.writing-status .status-line')).toContainText('草稿已保存在此设备');
}
async function openDesk(page) {
  await page.goto(base, { waitUntil: 'networkidle', timeout: 60_000 });
  await expect(editor(page)).toBeEnabled();
  await page.evaluate(() => document.fonts.ready);
  assert.deepEqual(await page.evaluate(() => window.__regression.initialStorageKeys), [], '每个场景第一次导航必须是全新隔离存储');
}
async function chooseBackup(page, value, name = 'regression-fixture.json') {
  const buffer = Buffer.from(typeof value === 'string' ? value : JSON.stringify(value));
  const choosing = page.waitForEvent('filechooser');
  await page.getByRole('button', { name: /^从备份导入/ }).click();
  const chooser = await choosing;
  await chooser.setFiles({ name, mimeType: 'application/json', buffer });
}
async function previewCount(page, label, count) {
  await expect(page.getByRole('dialog').locator('.nb-import-counts > div').filter({ has: page.locator('dt', { hasText: label }) }).locator('dd')).toHaveText(`${count} 篇`);
}
async function clearToast(page) {
  const close = page.getByRole('button', { name: '关闭提示', exact: true });
  if (await close.count()) await close.click();
}
async function loadWavs(page) {
  await expect.poll(() => page.evaluate(() => window.__regression.decoded.length), { timeout: 30_000 }).toBe(7);
}

const months = ['2026-10', '2026-07', '2026-04', '2025-12'];
const monthNames = ['十月', '七月', '四月', '十二月'];
const active = months.flatMap((month, index) => ['晚', '晨'].map((time, pair) => {
  const id = `reg-${month}-${pair === 0 ? 'a-evening' : 'z-morning'}`;
  const savedDate = index === 3 ? '2026-11-02' : `${month}-17`;
  return {
    id, text: `${monthNames[index]}${time}笺。\n${pair === 0 ? 'Garden' : '窗边'}，这是独立测试数据。\n`
      + Array.from({ length: 20 }, (_, line) => `第${line + 1}行，今天的一点小事。`).join('\n')
      + (index === 0 && pair === 0 ? '\nafter-preview-needle，位于摘要以外。' : ''),
    theme: ['garden', 'cream', 'moon'][index % 3], weather: ['sun', 'cloud', 'rain', 'snow'][index],
    stickers: [
      { id: `${id}-stamp`, kind: 'stamp', x: 428, y: 44, rotation: 5, page: 0 },
      { id: `${id}-tape`, kind: 'tape', x: 24 + index, y: 38, rotation: -7, page: 1 },
    ],
    // Creation and ID order deliberately oppose the same-day savedAt order.
    createdAt: `2025-01-01T0${pair === 0 ? 1 : 2}:00:00.000Z`,
    updatedAt: `${savedDate}T${pair === 0 ? '14' : '02'}:30:00.000Z`,
    savedAt: `${savedDate}T${pair === 0 ? '14' : '02'}:00:00.000Z`,
    writingDate: `${month}-17`, timezone: 'Asia/Shanghai', timezoneOffset: -480,
    favorite: pair === 0, pages: [],
  };
}));
const trashed = {
  ...structuredClone(active[0]), id: 'reg-trash', text: '九月旧页。\n回收站文字和贴纸也属于完整备份。',
  writingDate: '2026-09-17', deletedAt: '2026-11-03T00:00:00.000Z',
  stickers: [{ id: 'reg-trash-leaf', kind: 'leaf', x: 14, y: 526, rotation: -12, page: 0 }],
};
const fixtures = [active[5], active[0], active[7], trashed, active[3], active[6], active[1], active[4], active[2]];
const backup = entries => ({ format: 'dear-diary', version: 1, exportedAt: '2026-11-03T00:00:00.000Z', entries });
const summary = diary => diary.text.split('\n')[0];
const expectedSummaries = active.map(summary); // Explicit order; never call the product's sorted().
const canonical = rows => rows.map(row => ({ ...row, deletedAt: row.deletedAt || null })).sort((a, b) => a.id.localeCompare(b.id));

async function notebookChecks(page) {
  await openDesk(page);
  await page.getByRole('button', { name: '日记本', exact: true }).click();
  const imported = await check('import.ui', '真实文件选择与确认导入；4 个月份、同日 savedAt 排序夹具', async evidence => {
    assert.equal((await diaries(page)).length, 0);
    await chooseBackup(page, backup(fixtures));
    await expect(page.getByRole('dialog', { name: '确认导入日记备份' })).toBeVisible();
    await previewCount(page, '新增记录', 9);
    await previewCount(page, '重复跳过', 0);
    await expect(page.getByRole('dialog')).toContainText('有 1 篇属于回收站');
    assert.equal((await diaries(page)).length, 0, '确认前不能写入');
    await page.getByRole('button', { name: '确认导入', exact: true }).click();
    await expect(page.locator('.toast')).toContainText('添加 9 篇，跳过 0 篇重复记录');
    await expect(summaries(page)).toHaveCount(8);
    assert.deepEqual(canonical(await diaries(page)), canonical(fixtures));
    evidence.fixture = fixtures.map(({ id, writingDate, savedAt, createdAt, deletedAt }) => ({ id, writingDate, savedAt, createdAt, deletedAt }));
    evidence.beforeConfirmation = 0;
    evidence.afterConfirmation = 9;
  });
  if (!imported) {
    blocked(['notebook.sort', 'notebook.search', 'notebook.month', 'import.duplicate', 'import.invalid', 'backup.download'], '夹具 UI 导入失败，不能伪造数据库绕过');
    return;
  }
  await check('notebook.sort', '跨年月新到旧；同日按 savedAt 而不是 createdAt/ID 排序', async evidence => {
    evidence.actual = await summaries(page).allTextContents();
    evidence.expected = expectedSummaries;
    await expect(summaries(page)).toHaveText(expectedSummaries);
    await expect(page.locator('.note-index-month-title')).toHaveText(['2026 年 10 月', '2026 年 7 月', '2026 年 4 月', '2025 年 12 月']);
  });
  const search = page.getByRole('searchbox', { name: '搜索日记正文' });
  const month = page.getByRole('combobox', { name: '翻到某个月' });
  await check('notebook.search', '全文搜索、大小写与首尾空格、无结果和清除', async evidence => {
    assert(active[0].text.indexOf('after-preview-needle') > 160);
    await search.fill('after-preview-needle');
    await expect(summaries(page)).toHaveText([summary(active[0])]);
    await search.fill('  gArDeN  ');
    await expect(summaries(page)).toHaveText(active.filter(row => row.favorite).map(summary));
    await search.fill('regression-no-such-text');
    await expect(summaries(page)).toHaveCount(0);
    await expect(page.getByRole('heading', { name: '没有找到这段文字' })).toBeVisible();
    await page.getByRole('button', { name: '清除正文搜索', exact: true }).click();
    await expect(summaries(page)).toHaveText(expectedSummaries);
    evidence.fullTextNeedleOffset = active[0].text.indexOf('after-preview-needle');
    evidence.caseInsensitiveMatches = 4;
  });
  await check('notebook.month', '全部月份筛选、月份与搜索取交集、清除恢复', async evidence => {
    await search.fill('');
    evidence.options = await month.locator('option').evaluateAll(options => options.map(option => option.value));
    assert.deepEqual(evidence.options, ['', ...months]);
    for (const value of months) {
      await month.selectOption(value);
      await expect(summaries(page)).toHaveText(active.filter(row => row.writingDate.startsWith(value)).map(summary));
    }
    await search.fill('Garden');
    await expect(summaries(page)).toHaveText([summary(active[6])]);
    await month.selectOption('2026-04');
    await expect(summaries(page)).toHaveText([summary(active[4])]);
    await page.getByRole('button', { name: '清除筛选与搜索', exact: true }).click();
    await expect(search).toHaveValue('');
    await expect(month).toHaveValue('');
    await expect(summaries(page)).toHaveText(expectedSummaries);
  });
  await check('import.duplicate', '重复导入明确跳过；冲突正文/贴纸不能覆盖，含回收站 ID', async evidence => {
    const before = canonical(await diaries(page));
    evidence.attempts = [];
    for (const [label, incoming] of [
      ['相同文件', fixtures],
      ['相同 ID 但正文与贴纸冲突', fixtures.map(row => ({ ...row, text: '不能覆盖已有正文', stickers: [] }))],
    ]) {
      await clearToast(page);
      await chooseBackup(page, backup(incoming));
      await previewCount(page, '新增记录', 0);
      await previewCount(page, '重复跳过', 9);
      await expect(page.getByRole('dialog')).toContainText('确认后将全部跳过');
      await page.getByRole('button', { name: '确认导入', exact: true }).click();
      await expect(page.locator('.toast')).toContainText('添加 0 篇，跳过 9 篇重复记录。已有日记未被覆盖');
      assert.deepEqual(canonical(await diaries(page)), before);
      evidence.attempts.push({ label, added: 0, skipped: 9, unchanged: true });
    }
  });
  const fresh = { ...structuredClone(active[0]), id: 'reg-must-not-be-partially-imported' };
  const invalidCases = [
    ['json', '{ this is not JSON', '无法读取这个 JSON 备份'],
    ['format', { format: 'other-diary', version: 1, entries: [] }, '不是支持的'],
    ['version', { format: 'dear-diary', version: 99, entries: [] }, '不是支持的'],
    ['diary', backup([fresh, { ...fresh, id: 'reg-invalid-diary', text: 123 }]), '无效或重复记录'],
    ['sticker', backup([fresh, { ...fresh, id: 'reg-invalid-sticker', stickers: [{ id: 'bad', kind: 'star', x: -1, y: 1, rotation: 0, page: 0 }] }]), '贴纸数据格式不正确'],
    ['duplicate-ids', backup([fresh, fresh]), '无效或重复记录'],
  ];
  for (const [kind, value, message] of invalidCases) {
    await check(`import.invalid.${kind}`, `非法备份拒绝且无部分写入：${kind}`, async evidence => {
      const before = canonical(await diaries(page));
      await clearToast(page);
      await chooseBackup(page, value, `invalid-${kind}.json`);
      await expect(page.locator('.toast')).toContainText('无法导入：');
      await expect(page.locator('.toast')).toContainText(message);
      await expect(page.getByRole('dialog')).toHaveCount(0);
      assert.deepEqual(canonical(await diaries(page)), before);
      evidence.message = await page.locator('.toast').innerText();
      evidence.rowsUnchanged = before.length;
    });
  }
  await check('backup.download', '筛选状态下真实 download 完整 JSON：全部正文、跨页贴纸与回收站', async evidence => {
    await month.selectOption('2026-10');
    await search.fill('Garden');
    await expect(summaries(page)).toHaveText([summary(active[0])]);
    const downloading = page.waitForEvent('download');
    await page.getByRole('button', { name: /^导出完整备份/ }).click();
    const download = await downloading;
    try {
      assert.equal(await download.failure(), null);
      const stream = await download.createReadStream();
      assert(stream, '必须能够读取真实下载内容');
      const chunks = [];
      for await (const chunk of stream) chunks.push(chunk);
      const bytes = Buffer.concat(chunks);
      const data = JSON.parse(bytes.toString('utf8'));
      evidence.filename = download.suggestedFilename();
      evidence.bytes = bytes.length;
      evidence.sha256 = hash(bytes);
      evidence.visibleEntriesAtExport = 1;
      evidence.exportedCount = data.entries?.length;
      assert.match(evidence.filename, /^纸间来信-完整备份-\d{4}-\d{2}-\d{2}\.json$/);
      assert.equal(data.format, 'dear-diary');
      assert.equal(data.version, 1);
      assert(Number.isFinite(Date.parse(data.exportedAt)));
      assert.equal(data.entries.length, fixtures.length);
      assert.deepEqual(canonical(data.entries), canonical(fixtures));
      evidence.entries = data.entries.map(row => ({ id: row.id, textLength: row.text.length,
        textSha256: hash(row.text), stickers: row.stickers, deletedAt: row.deletedAt }));
    } finally {
      await download.delete();
      evidence.temporaryDownloadDeleted = true;
    }
  });
}

async function settleMachine(page) {
  await page.evaluate(() => new Promise((resolve, reject) => {
    const started = performance.now();
    let previous = '', stable = 0;
    function frame() {
      const paper = document.querySelector('.moving-paper');
      const signature = `${window.__regression.drawCalls}:${paper ? getComputedStyle(paper).transform : ''}`;
      stable = signature === previous ? stable + 1 : 0;
      previous = signature;
      if (stable >= 5 && performance.now() - started >= 200) return resolve();
      if (performance.now() - started > 20_000) return reject(new Error('WebGL/DOM 未在 20 秒内稳定，不能用运动中的帧作像素证据'));
      requestAnimationFrame(frame);
    }
    requestAnimationFrame(frame);
  }));
}
async function positionSnapshot(page, label) {
  await settleMachine(page);
  const state = await page.evaluate(() => {
    const m = document.querySelector('[data-machine-renderer]');
    const p = document.querySelector('.moving-paper');
    const stage = document.querySelector('.writing-stage');
    const canvas = m.querySelector('canvas');
    const gl = canvas?.getContext('webgl2');
    const rect = p.getBoundingClientRect();
    const transform = new DOMMatrixReadOnly(getComputedStyle(p).transform);
    const scale = stage.getBoundingClientRect().width / stage.offsetWidth;
    const debug = gl?.getExtension('WEBGL_debug_renderer_info');
    return { renderer: m.dataset.machineRenderer, carriage: Number(m.dataset.machineCarriage),
      line: Number(m.dataset.machineLine), strike: Number(m.dataset.machineStrike), key: m.dataset.machineKey,
      reducedMotion: m.dataset.machineReducedMotion, row: Number(p.dataset.row), paperCarriage: Number(p.dataset.carriage),
      paper: { x: rect.x, y: rect.y, tx: transform.m41, ty: transform.m42 }, scale,
      webgl2: gl instanceof WebGL2RenderingContext, contextLost: gl?.isContextLost(),
      glVersion: gl?.getParameter(gl.VERSION), glRenderer: debug ? gl.getParameter(debug.UNMASKED_RENDERER_WEBGL) : null,
      canvas: canvas ? { width: canvas.width, height: canvas.height } : null, drawCalls: window.__regression.drawCalls,
      text: document.querySelector('.native-editor').value,
      printed: [...document.querySelectorAll('.moving-paper .letter-line span')].map(el => el.textContent).join(''),
    };
  });
  const box = await machine(page).boundingBox();
  assert(box);
  const clip = { x: Math.round(box.x), y: Math.round(box.y), width: Math.round(box.width), height: Math.round(box.height) };
  const bytes = await page.screenshot({ type: 'png', clip, caret: 'hide', timeout: 30_000 });
  const image = { label, mimeType: 'image/png', clip, sha256: hash(bytes), base64: bytes.toString('base64') };
  report.screenshots.push(image);
  return { ...state, screenshot: label };
}
async function pixelDifference(page, firstLabel, secondLabel) {
  const a = report.screenshots.find(image => image.label === firstLabel);
  const b = report.screenshots.find(image => image.label === secondLabel);
  assert.deepEqual(a.clip, b.clip, '必须比较同一屏幕位置，不能移动截图区域制造差异');
  const regions = [
    // Below the paper-window clip (machine local y=115): changing paper/text cannot
    // produce these pixels. This band contains the moving ruler/return assembly.
    { name: 'carriage-below-paper', x: 150, y: 120, width: 900, height: 60 },
    { name: 'fixed-badge-diagnostic', x: 460, y: 375, width: 200, height: 36 },
  ];
  return page.evaluate(async ({ a, b, regions }) => {
    async function decode(base64) {
      const bytes = Uint8Array.from(atob(base64), c => c.charCodeAt(0));
      const image = await createImageBitmap(new Blob([bytes], { type: 'image/png' }));
      const canvas = document.createElement('canvas');
      canvas.width = image.width; canvas.height = image.height;
      const ctx = canvas.getContext('2d');
      ctx.drawImage(image, 0, 0);
      image.close();
      return { width: canvas.width, height: canvas.height, pixels: ctx.getImageData(0, 0, canvas.width, canvas.height).data };
    }
    const left = await decode(a), right = await decode(b);
    if (left.width !== right.width || left.height !== right.height) throw new Error('截图尺寸不一致');
    return regions.map(region => {
      let changed = 0, absolute = 0;
      for (let y = region.y; y < region.y + region.height; y++) {
        for (let x = region.x; x < region.x + region.width; x++) {
          const index = (y * left.width + x) * 4;
          let max = 0;
          for (let channel = 0; channel < 3; channel++) {
            const difference = Math.abs(left.pixels[index + channel] - right.pixels[index + channel]);
            max = Math.max(max, difference); absolute += difference;
          }
          if (max > 12) changed++;
        }
      }
      return { ...region, changedPixels: changed, changedFraction: changed / (region.width * region.height), meanAbsoluteRgbDifference: absolute / (region.width * region.height * 3) };
    });
  }, { a: a.base64, b: b.base64, regions });
}
function near(actual, expected, label, tolerance = 0.6) {
  assert(Math.abs(actual - expected) <= tolerance, `${label}: actual=${actual}, expected=${expected}, tolerance=${tolerance}`);
}
async function webglChecks(page) {
  await openDesk(page);
  let initial, typed;
  const ready = await check('webgl.ready', '实际 WebGL2 ready、非降级、非空绘制，保留起点像素', async evidence => {
    await expect(machine(page)).toHaveAttribute('data-machine-renderer', 'ready', { timeout: 60_000 });
    await expect(page.locator('.simple-mode, .fallback-message')).toHaveCount(0);
    await expect(machine(page).locator('canvas')).toHaveCount(1);
    await expect(editor(page)).toBeFocused();
    initial = await positionSnapshot(page, 'webgl-centred');
    near(initial.paper.x + 260 * initial.scale, await page.evaluate(() => innerWidth / 2), '自动聚焦后纸面仍在画面正中', 1);
    Object.assign(evidence, initial);
    assert(initial.webgl2 && !initial.contextLost);
    assert(initial.drawCalls > 100, '真实渲染必须产生 WebGL draw calls');
    assert(initial.canvas.width > 0 && initial.canvas.height > 0);
    assert.equal(initial.reducedMotion, 'false', '此项不得使用 reduced-motion 掩盖机件运动');
    assert.equal(initial.carriage, 0, '焦点本身不移动纸张，实际输入才对齐击打点');
    assert.equal(initial.line, 0);
  });
  if (!ready) {
    blocked(['webgl.native-carriage', 'webgl.enter-line'], 'WebGL 未证实 ready，降级界面不能算通过');
    return;
  }
  const moved = await check('webgl.native-carriage', '无 keydown 的原生文本输入驱动机架、DOM 纸位移和真实像素', async evidence => {
    const before = await page.evaluate(() => window.__regression.inputs.length);
    await page.keyboard.insertText('纸间 ABC');
    await expect(editor(page)).toHaveValue('纸间 ABC');
    typed = await positionSnapshot(page, 'webgl-typed');
    evidence.initial = initial;
    evidence.typed = typed;
    evidence.events = await page.evaluate(index => window.__regression.inputs.slice(index), before);
    const inputs = evidence.events.filter(event => event.type === 'input');
    assert.equal(evidence.events.filter(event => event.type === 'keydown').length, 0);
    assert.equal(inputs.length, 1);
    assert(inputs[0].trusted && inputs[0].inputType === 'insertText');
    assert.equal(inputs[0].data, '纸间 ABC');
    assert.equal(typed.printed, '纸间 ABC');
    assert.equal(typed.line, initial.line);
    assert.equal(typed.row, initial.row);
    assert.equal(typed.strike, initial.strike + 1);
    assert(typed.carriage > initial.carriage + 25 && typed.carriage < 180, '首次输入由居中切换到实际打字位置');
    const machineBox = await machine(page).boundingBox();
    assert(machineBox);
    near(typed.paper.x + (80 + 180 - typed.paperCarriage) * typed.scale, machineBox.x + machineBox.width / 2, '光标停在击打点', 1);
    near(typed.paperCarriage, typed.carriage, 'DOM 与机架 carriage');
    near(typed.paper.x - initial.paper.x, (typed.carriage - initial.carriage) * typed.scale, '纸与机架横移联动');
    near(typed.paper.y, initial.paper.y, '同一行纸的纵坐标');
    evidence.pixels = await pixelDifference(page, initial.screenshot, typed.screenshot);
    assert(evidence.pixels[0].changedPixels > 100 && evidence.pixels[0].changedFraction > 0.002, '纸遮罩以下的真实机件像素必须变化，不能只改 data 属性');
  });
  if (!moved) {
    blocked(['webgl.enter-line'], '原生输入/机架联动前置失败');
    return;
  }
  await check('webgl.enter-line', '原生 Enter 回车：机架复位、line +1、DOM 走纸 30px 与像素变化', async evidence => {
    const before = await page.evaluate(() => window.__regression.inputs.length);
    await editor(page).press('Enter');
    await expect(editor(page)).toHaveValue('纸间 ABC\n');
    const returned = await positionSnapshot(page, 'webgl-enter');
    evidence.returned = returned;
    evidence.events = await page.evaluate(index => window.__regression.inputs.slice(index), before);
    assert(evidence.events.some(event => event.type === 'keydown' && event.key === 'Enter' && event.trusted));
    assert(evidence.events.some(event => event.type === 'input' && event.inputType === 'insertLineBreak' && event.trusted));
    assert.equal(returned.line, typed.line + 1);
    assert.equal(returned.row, typed.row + 1);
    assert.equal(returned.strike, typed.strike + 1);
    near(returned.carriage, 180, 'Enter 机架复位到行首而不是入场中点');
    near(returned.paper.x - typed.paper.x, (returned.carriage - typed.carriage) * returned.scale, 'Enter 横向复位联动');
    near(returned.paper.y - typed.paper.y, -30 * returned.scale, 'Enter DOM 纸走一行');
    near(returned.paper.ty - typed.paper.ty, -30, '未缩放的 DOM 纸 offset');
    evidence.pixels = await pixelDifference(page, typed.screenshot, returned.screenshot);
    assert(evidence.pixels[0].changedPixels > 100 && evidence.pixels[0].changedFraction > 0.002);
    assert.equal(returned.renderer, 'ready');
    assert(returned.webgl2 && !returned.contextLost);
  });
}

async function setSoundByKeyboard(page, enabled) {
  const settings = page.getByRole('button', { name: '声音设置', exact: true });
  const toggle = page.getByRole('checkbox', { name: '机械音效', exact: true });
  await settings.focus();
  await page.keyboard.press('Tab');
  await expect(toggle).toBeFocused();
  if (await toggle.isChecked() !== enabled) await page.keyboard.press('Space');
  if (enabled) await expect(toggle).toBeChecked();
  else await expect(toggle).not.toBeChecked();
}

async function soundChecks(page) {
  await openDesk(page);
  const settings = page.getByRole('button', { name: '声音设置', exact: true });
  const toggle = page.getByRole('checkbox', { name: '机械音效', exact: true });
  await check('sound.default-off', '独立环境声音默认关闭；输入与 Enter 不加载/播放声音', async evidence => {
    await settings.click();
    await expect(toggle).not.toBeChecked();
    await settings.click();
    await editor(page).click();
    await page.keyboard.insertText('a');
    await editor(page).press('Enter');
    await expect(editor(page)).toHaveValue('a\n');
    evidence.observation = await page.evaluate(() => ({ starts: window.__regression.starts, fetches: window.__regression.wavFetches,
      settings: JSON.parse(localStorage.getItem('dear-diary-settings')) }));
    assert.equal(evidence.observation.settings.sound, false);
    assert.equal(evidence.observation.starts.length, 0);
    assert.equal(evidence.observation.fetches.length, 0);
  });
  await check('sound.pointer-toggle', '声音面板的机械音效开关必须能够正常鼠标点击（不强制）', async evidence => {
    if (await settings.getAttribute('aria-expanded') !== 'true') await settings.click();
    evidence.hitTest = await toggle.evaluate(element => {
      const rect = element.getBoundingClientRect();
      const center = { x: rect.x + rect.width / 2, y: rect.y + rect.height / 2 };
      const hit = document.elementFromPoint(center.x, center.y);
      return { center, hitTag: hit?.tagName, hitClass: hit?.className,
        checkboxReceivesPointer: hit === element || element.contains(hit),
        headerZIndex: getComputedStyle(document.querySelector('.app-header')).zIndex,
        mainZIndex: getComputedStyle(document.querySelector('main')).zIndex,
        popoverZIndex: getComputedStyle(document.querySelector('.sound-popover')).zIndex };
    });
    const box = await page.locator('.sound-popover').boundingBox();
    if (box) {
      const clip = { x: Math.floor(box.x), y: Math.floor(box.y), width: Math.ceil(box.width), height: Math.ceil(box.height) };
      const bytes = await page.screenshot({ type: 'png', clip });
      report.screenshots.push({ label: 'sound-pointer-hit-test', mimeType: 'image/png', clip, sha256: hash(bytes), base64: bytes.toString('base64') });
    }
    await toggle.check({ timeout: 3_000 });
    await expect(toggle).toBeChecked();
  });
  const loaded = await check('sound.local-wavs', '键盘 UI 启用后真实 fetch 七个本地 RIFF/WAVE，解码非静音 PCM', async evidence => {
    evidence.interaction = 'Tab + Space on the actual checkbox. Pointer accessibility is independently required by sound.pointer-toggle; a keyboard pass does not waive that failure.';
    if (await settings.getAttribute('aria-expanded') !== 'true') await settings.click();
    await setSoundByKeyboard(page, true);
    await loadWavs(page);
    Object.assign(evidence, await page.evaluate(() => ({ fetches: window.__regression.wavFetches, bodies: window.__regression.wavBodies, decoded: window.__regression.decoded, starts: window.__regression.starts })));
    const expected = ['key-1.wav', 'key-2.wav', 'key-3.wav', 'space.wav', 'return.wav', 'bell.wav', 'eject.wav'].sort();
    assert.deepEqual(evidence.fetches.map(entry => new URL(entry.url).pathname.split('/').at(-1)).sort(), expected);
    for (const entry of evidence.fetches) {
      assert.equal(new URL(entry.url).origin, new URL(base).origin);
      assert.equal(entry.status, 200);
    }
    assert.equal(evidence.bodies.length, 7);
    assert(evidence.bodies.every(entry => entry.riff === 'RIFF' && entry.wave === 'WAVE' && entry.bytes > 44));
    assert.equal(evidence.decoded.length, 7);
    assert(evidence.decoded.every(entry => entry.url && entry.duration > 0 && entry.sampleRate > 0 && entry.peak > 0));
    assert.equal(evidence.starts.length, 0, '开关本身不能假装成按键播放');
    await settings.click();
  });
  if (loaded) {
    await check('sound.input-calls', '真实字符/Space/Enter 与原生 AudioBufferSourceNode.start 一一吻合', async evidence => {
      await editor(page).focus();
      const before = await page.evaluate(() => window.__regression.starts.length);
      await editor(page).pressSequentially('abc', { delay: 100 });
      await editor(page).press('Space');
      await editor(page).press('Enter');
      await expect(editor(page)).toHaveValue('a\nabc \n');
      evidence.starts = await page.evaluate(index => window.__regression.starts.slice(index), before);
      const names = evidence.starts.map(entry => new URL(entry.url).pathname.split('/').at(-1));
      assert.deepEqual(names, ['key-1.wav', 'key-2.wav', 'key-3.wav', 'space.wav', 'return.wav']);
      assert(evidence.starts.every(entry => entry.contextState === 'running'));
      assert.deepEqual(evidence.starts.map(entry => entry.value), ['a\na', 'a\nab', 'a\nabc', 'a\nabc ', 'a\nabc \n']);
      assert.equal(new Set(evidence.starts.map(entry => entry.inputIndex)).size, 5);
      const length = before + 5;
      await editor(page).press('ArrowLeft');
      await editor(page).press('ArrowRight');
      assert.equal(await page.evaluate(() => window.__regression.starts.length), length, '只有方向键不应播放打字音');
      evidence.arrowKeysAddedStarts = 0;
    });
  } else blocked(['sound.input-calls'], '真实音频资源未完成加载，不能模拟播放通过');
  await check('sound.settings-memory', '键盘 UI 设置声音/音量跨刷新记忆；恢复播放与再次静音', async evidence => {
    evidence.interaction = 'Native Tab/Space and range arrow keys; the separate pointer failure is not bypassed or marked passed.';
    if (await settings.getAttribute('aria-expanded') !== 'true') await settings.click();
    await setSoundByKeyboard(page, true);
    const volume = page.getByRole('slider', { name: '机械音效音量' });
    await volume.focus();
    await volume.press('End');
    for (let i = 0; i < 8; i++) await volume.press('ArrowLeft');
    await expect(volume).toHaveValue('0.6');
    await settings.click();
    await waitDraft(page, await editor(page).inputValue());
    await page.reload({ waitUntil: 'networkidle' });
    await expect(editor(page)).toBeEnabled();
    await settings.click();
    await expect(toggle).toBeChecked();
    await expect(volume).toHaveValue('0.6');
    evidence.enabledAfterReload = await page.evaluate(() => JSON.parse(localStorage.getItem('dear-diary-settings')));
    await settings.click();
    await editor(page).focus();
    await loadWavs(page);
    const text = await editor(page).inputValue();
    await editor(page).press('ControlOrMeta+a');
    await editor(page).press('ArrowRight');
    await page.keyboard.insertText('Z');
    await expect(editor(page)).toHaveValue(`${text}Z`);
    const starts = await page.evaluate(() => window.__regression.starts);
    assert.equal(starts.length, 1);
    assert.equal(new URL(starts[0].url).pathname.split('/').at(-1), 'key-1.wav');
    assert.equal(starts[0].contextState, 'running');
    await settings.click();
    await setSoundByKeyboard(page, false);
    await settings.click();
    await editor(page).focus();
    await page.keyboard.insertText('Q');
    assert.equal(await page.evaluate(() => window.__regression.starts.length), 1);
    await waitDraft(page, await editor(page).inputValue());
    await page.reload({ waitUntil: 'networkidle' });
    await expect(editor(page)).toBeEnabled();
    await settings.click();
    await expect(toggle).not.toBeChecked();
    await expect(volume).toHaveValue('0.6');
    evidence.disabledAfterReload = await page.evaluate(() => JSON.parse(localStorage.getItem('dear-diary-settings')));
    await settings.click();
    await editor(page).focus();
    await page.keyboard.insertText('R');
    assert.equal(await page.evaluate(() => window.__regression.starts.length), 0);
    assert.equal(await page.evaluate(() => window.__regression.wavFetches.length), 0);
    evidence.restoredPlayback = starts;
    evidence.mutedStartsAfterReload = 0;
  });
}

async function fallbackChecks(page) {
  await openDesk(page);
  await check('fallback.no-webgl', '独立 context 阻止全部 WebGL getContext，真实进入简化书写', async evidence => {
    await expect(machine(page)).toHaveAttribute('data-machine-renderer', 'unavailable');
    await expect(page.locator('.desk-main')).toHaveClass(/simple-mode/);
    await expect(page.locator('.fallback-message')).toContainText('输入、走纸与保存功能不受影响');
    await expect(machine(page).locator('canvas')).toHaveCount(0);
    Object.assign(evidence, await page.evaluate(() => ({ calls: window.__regression.webglCalls, twoDCalls: window.__regression.twoDCalls })));
    assert(evidence.calls.length > 0 && evidence.calls.every(call => call.blocked && !call.success));
    evidence.twoDCheckDeferredUntilInput = '空白正文不调用 measure；实际 2D 排版在 fallback.input-save 输入后断言。';
    assert.equal((await diaries(page)).length, 0);
  });
  await check('fallback.input-save', '无 WebGL 原生输入、走纸、草稿刷新、完成保存与 UI 重开', async evidence => {
    const text = '无 WebGL，正文仍可保存。\n第二行：只保留本地。';
    await editor(page).click();
    const before = await page.locator('.moving-paper').getAttribute('data-carriage');
    await page.keyboard.insertText('无 WebGL，正文仍可保存。');
    assert.notEqual(await page.locator('.moving-paper').getAttribute('data-carriage'), before);
    await editor(page).press('Enter');
    await page.keyboard.insertText('第二行：只保留本地。');
    await expect(editor(page)).toHaveValue(text);
    await waitDraft(page, text);
    evidence.beforeReloadDraft = { text: (await draft(page)).text, row: await page.locator('.moving-paper').getAttribute('data-row') };
    evidence.twoDCallsAfterInput = await page.evaluate(() => window.__regression.twoDCalls);
    assert(evidence.twoDCallsAfterInput > 0, '实际文字输入必须仍然使用未阻断的 2D 排版');
    assert(Number(evidence.beforeReloadDraft.row) > 0, 'Enter 必须在降级模式走纸');
    await page.reload({ waitUntil: 'networkidle' });
    await expect(editor(page)).toBeEnabled();
    await expect(editor(page)).toHaveValue(text);
    await expect(machine(page)).toHaveAttribute('data-machine-renderer', 'unavailable');
    await page.getByRole('button', { name: '完成书写', exact: true }).click();
    await expect(page.locator('.app.phase-finished')).toBeVisible({ timeout: 30_000 });
    const stored = await diaries(page);
    assert.equal(stored.length, 1);
    assert.equal(stored[0].text, text);
    assert(Number.isFinite(Date.parse(stored[0].savedAt)));
    assert.equal(await draft(page), undefined);
    await page.getByRole('button', { name: '收入日记本', exact: true }).click();
    await expect(page.locator('.note-index-open')).toHaveCount(1);
    await page.locator('.note-index-open').click();
    await expect(page.locator('.app.phase-finished')).toBeVisible();
    const printed = await page.locator('.moving-paper .letter-line span').allTextContents();
    assert.equal(printed.join(''), text.replaceAll('\n', ''));
    evidence.saved = { id: stored[0].id, text: stored[0].text, savedAt: stored[0].savedAt, pages: stored[0].pages.length };
    evidence.readBackPrinted = printed.join('');
  });
}

async function directEntryChecks(page) {
  await openDesk(page);
  const centred = async () => {
    await expect(editor(page)).toBeFocused();
    await expect(machine(page)).toHaveAttribute('data-machine-carriage', '0');
    await expect.poll(() => page.locator('.moving-paper .letter-paper').evaluate(paper => {
      const rect = paper.getBoundingClientRect();
      return Math.abs(rect.x + rect.width / 2 - innerWidth / 2);
    })).toBeLessThan(1);
  };
  const started = await check('entry.direct-keyboard', '打开后不点击、不代替用户聚焦，直接按 f、连续键入与回车退格', async evidence => {
    await centred();
    await expect(machine(page)).toHaveAttribute('data-machine-renderer', 'ready');
    await page.screenshot({ path: fileURLToPath(new URL('../test-results/direct-entry-ready.png', import.meta.url)) });
    await page.keyboard.press('f');
    await expect(editor(page)).toHaveValue('f');
    await expect(page.locator('.paper-placeholder')).toHaveCount(0);
    await page.keyboard.type('irst');
    await page.keyboard.press('Enter');
    await page.keyboard.type('line');
    await page.keyboard.press('Backspace');
    await expect(editor(page)).toHaveValue('first\nlin');
    await waitDraft(page, 'first\nlin');
    evidence.events = await page.evaluate(() => window.__regression.inputs);
    assert(evidence.events.some(event => event.type === 'keydown' && event.key === 'f' && event.trusted));
    assert(evidence.events.some(event => event.type === 'input' && event.data === 'f' && event.trusted));
    evidence.savedText = (await draft(page)).text;
    await page.screenshot({ path: fileURLToPath(new URL('../test-results/direct-entry-typed.png', import.meta.url)) });
  });
  if (!started) return;
  const restored = await check('entry.restore', '有草稿重开仍居中、自动把原生选区放在末尾，直接续写而不覆盖', async evidence => {
    await page.reload({ waitUntil: 'networkidle' });
    await centred();
    await expect(editor(page)).toHaveValue('first\nlin');
    evidence.selection = await editor(page).evaluate(el => [el.selectionStart, el.selectionEnd]);
    assert.deepEqual(evidence.selection, [9, 9]);
    await page.keyboard.press('e');
    await waitDraft(page, 'first\nline');
  });
  if (!restored) return;
  const returned = await check('entry.notebook-return', '日记本搜索不被夺焦点；返回书桌立即续写且初始纸张居中', async evidence => {
    await page.getByRole('button', { name: '日记本', exact: true }).click();
    const search = page.getByRole('searchbox', { name: '搜索日记正文' });
    await search.click();
    await page.keyboard.type('lookup');
    await expect(search).toHaveValue('lookup');
    await expect(search).toBeFocused();
    assert.equal((await draft(page)).text, 'first\nline');
    await page.getByRole('button', { name: '纸间来信，返回书桌', exact: true }).click();
    await centred();
    await page.keyboard.type('!');
    await waitDraft(page, 'first\nline!');
    evidence.savedText = (await draft(page)).text;
  });
  if (!returned) return;
  await check('entry.edit-new-and-controls', '继续编辑和新建后直接打字；Tab、声音设置、弹窗不被编辑器抢焦点', async evidence => {
    await page.keyboard.press('ControlOrMeta+Enter');
    await expect(page.locator('.app.phase-finished')).toBeVisible();
    await page.getByRole('button', { name: '继续编辑', exact: true }).click();
    await centred();
    await page.keyboard.type('?');
    await expect(editor(page)).toHaveValue('first\nline!?');
    await page.keyboard.press('ControlOrMeta+Enter');
    await expect(page.locator('.app.phase-finished')).toBeVisible();
    assert.equal((await diaries(page))[0].text, 'first\nline!?');
    await page.getByRole('button', { name: '写新一篇', exact: true }).click();
    await centred();
    await page.keyboard.press('n');
    await waitDraft(page, 'n');
    await page.keyboard.press('Tab');
    await expect(editor(page)).not.toBeFocused();
    await page.keyboard.press('x');
    await expect(editor(page)).toHaveValue('n');
    await page.getByRole('button', { name: '声音设置', exact: true }).click();
    const reduced = page.getByRole('checkbox', { name: '减少动态效果', exact: true });
    await reduced.click();
    await expect(reduced).toBeFocused();
    await page.getByRole('button', { name: '声音设置', exact: true }).click();
    await page.getByRole('button', { name: '只保存在此设备', exact: true }).click();
    const dialog = page.getByRole('dialog');
    await expect(dialog).toBeVisible();
    await page.keyboard.press('x');
    await expect(page.locator('.native-editor')).toHaveValue('n');
    assert(await dialog.evaluate(el => el.contains(document.activeElement)));
    await page.getByRole('button', { name: '知道了', exact: true }).click();
    evidence.savedText = (await draft(page)).text;
  });
}

async function viewportChecks(page) {
  await openDesk(page);
  const sizes = [[1728, 929], [1366, 768], [1024, 600], [768, 640], [390, 844], [375, 667], [320, 568], [844, 390]];
  const controlsFit = async () => {
    const inspect = () => page.evaluate(() => {
      const selector = '.app-header button, .writing-toolbar button, .finished-info button, .decoration-panel button, .reading-bottom button, .notebook-topbar button, .notebook-sidebar button, .notebook-sidebar select, .note-index-search input, .note-index-tabs button';
      const outside = [...document.querySelectorAll(selector)].flatMap(element => {
        const r = element.getBoundingClientRect();
        if (!r.width || !r.height || getComputedStyle(element).visibility === 'hidden') return [];
        const hit = document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2);
        return r.left < -1 || r.top < -1 || r.right > innerWidth + 1 || r.bottom > innerHeight + 1 || !element.contains(hit)
          ? [{ label: element.getAttribute('aria-label') || element.textContent, x: r.x, y: r.y, width: r.width, height: r.height, hit: hit?.className }] : [];
      });
      return { outside, overflow: document.documentElement.scrollHeight - innerHeight, horizontal: document.documentElement.scrollWidth - innerWidth };
    });
    await expect.poll(inspect).toEqual({ outside: [], overflow: 0, horizontal: 0 });
    return inspect();
  };
  for (const [width, height] of sizes) {
    await check(`viewport.${width}x${height}`, '书写、整页预览、贴纸和日记本控件均在屏内且可点', async evidence => {
      await page.setViewportSize({ width, height });
      await expect(editor(page)).toBeEnabled();
      evidence.writing = await controlsFit();
      await expect.poll(() => page.locator('.moving-paper .letter-paper').evaluate(el => {
        const r = el.getBoundingClientRect(); return Math.abs(r.x + r.width / 2 - innerWidth / 2);
      })).toBeLessThan(1);
      await expect(editor(page)).toBeFocused();
      await page.keyboard.insertText(`今天的日记 ${width} × ${height}。\n窗边的花开了，记下一点日常。`);
      await page.getByRole('button', { name: '展开正文编辑', exact: true }).click();
      await expect.poll(() => page.locator('.native-editor-wrap.expanded').evaluate(el => {
        const r = el.getBoundingClientRect();
        return r.left >= 0 && r.top >= 0 && r.right <= innerWidth && r.bottom <= innerHeight;
      })).toBe(true);
      await page.getByRole('button', { name: '收起正文编辑', exact: true }).first().click();
      await page.getByRole('button', { name: '完成书写', exact: true }).click();
      await expect(page.locator('.app.phase-finished')).toBeVisible();
      evidence.finished = await controlsFit();
      await expect.poll(() => page.locator('.moving-paper .letter-paper').evaluate(el => {
        const r = el.getBoundingClientRect();
        return r.left >= 0 && r.top >= 0 && r.right <= innerWidth && r.bottom <= innerHeight && Math.abs(r.x + r.width / 2 - innerWidth / 2) < 1;
      })).toBe(true);
      await page.getByRole('button', { name: '添加小小星光', exact: true }).click();
      evidence.selected = await controlsFit();
      await page.getByRole('button', { name: '贴纸左移', exact: true }).click();
      await page.getByRole('button', { name: '贴纸顺时针旋转', exact: true }).click();
      await page.getByRole('button', { name: '完成贴纸编辑', exact: true }).click();
      if (width === 1728 || width === 390 || width === 844) {
        const path = fileURLToPath(new URL(`../test-results/viewport-finished-${width}.png`, import.meta.url));
        await page.screenshot({ path }); report.screenshots.push({ path, width, height });
      }
      await page.getByRole('button', { name: '只保存在此设备', exact: true }).click();
      await expect.poll(() => page.getByRole('dialog').evaluate(el => {
        const r = el.getBoundingClientRect(); return r.top >= 0 && r.bottom <= innerHeight;
      })).toBe(true);
      await page.getByRole('button', { name: '知道了', exact: true }).click();
      await page.getByRole('button', { name: '收入日记本', exact: true }).click();
      evidence.notebook = await controlsFit();
      if (width === 1728 || width === 390) await page.screenshot({ path: fileURLToPath(new URL(`../test-results/viewport-notebook-${width}.png`, import.meta.url)) });
      await page.locator('.note-index-open').first().click();
      await page.getByRole('button', { name: '写新一篇', exact: true }).click();
      await expect(editor(page)).toBeFocused();
    });
  }
}

let browser;
async function scenario(name, fn, { noWebGL = false, reducedMotion = 'reduce' } = {}) {
  let context, page;
  const record = { name, noWebGL, reducedMotion, maxTabs: 0, pageErrors: [], consoleErrors: [] };
  report.contexts.push(record);
  try {
    context = await browser.newContext({ viewport: { width: 1440, height: 1080 }, deviceScaleFactor: 1,
      locale: 'zh-CN', timezoneId: 'Asia/Shanghai', acceptDownloads: true, reducedMotion });
    context.setDefaultTimeout(15_000);
    context.setDefaultNavigationTimeout(60_000);
    context.on('page', created => {
      record.maxTabs = Math.max(record.maxTabs, context.pages().length);
      if (context.pages().length > 1) void created.close();
    });
    await context.addInitScript(observe, { noWebGL });
    page = await context.newPage();
    page.on('pageerror', error => record.pageErrors.push(error.message));
    page.on('console', message => { if (message.type() === 'error') record.consoleErrors.push(message.text()); });
    await fn(page);
  } catch (error) {
    await check(`${name}.scenario`, '场景前置或执行异常', () => { throw error; });
  } finally {
    if (page && !page.isClosed()) {
      await check(`${name}.health-isolation`, '页面无未处理错误且每个隔离 context 只有一个 tab', async evidence => {
        const observation = await page.evaluate(() => window.__regression);
        record.finalObservation = observation;
        evidence.storageKeysAtLatestNavigation = observation?.initialStorageKeys;
        evidence.maxTabs = record.maxTabs;
        evidence.pageErrors = record.pageErrors;
        evidence.consoleErrors = record.consoleErrors;
        // openDesk asserts pristine storage on the first navigation. Later reloads
        // intentionally retain only the settings written by this isolated context.
        assert.equal(record.maxTabs, 1);
        assert.equal(context.pages().length, 1);
        assert.deepEqual(record.pageErrors, []);
        assert.deepEqual(record.consoleErrors, []);
      });
    }
    if (context) {
      await context.close();
      record.closed = true;
    }
  }
}

try {
  browser = await chromium.launch({ headless: true, executablePath,
    args: ['--enable-unsafe-swiftshader', '--use-angle=swiftshader'] });
  report.browserVersion = browser.version();
  await scenario('viewport', viewportChecks);
  await scenario('direct-entry', directEntryChecks);
  await scenario('notebook', notebookChecks);
  await scenario('webgl', webglChecks, { reducedMotion: 'no-preference' });
  await scenario('sound', soundChecks);
  await scenario('fallback', fallbackChecks, { noWebGL: true });
} catch (error) {
  await check('runner', '回归运行器', () => { throw error; });
} finally {
  try {
    if (browser) await browser.close();
    report.cleanup.browserClosed = !browser || !browser.isConnected();
    report.cleanup.allContextsClosed = report.contexts.every(context => context.closed);
  } catch (error) {
    report.cleanup.error = String(error);
    process.exitCode = 1;
  }
  report.finishedAt = new Date().toISOString();
  report.summary = Object.fromEntries(['PASS', 'FAIL', 'BLOCKED'].map(status => [status, report.checks.filter(check => check.status === status).length]));
  if (report.summary.FAIL || report.summary.BLOCKED || !report.cleanup.browserClosed || !report.cleanup.allContextsClosed) process.exitCode = 1;
  await writeFile(output, `${JSON.stringify(report, null, 2)}\n`, 'utf8');
  console.log(JSON.stringify({ summary: report.summary, cleanup: report.cleanup, output }));
}
