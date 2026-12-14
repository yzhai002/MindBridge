# 验证记录 · 纸间来信 Dear Diary

本文件记录交付前实际执行过的验证、执行方式与结果，以及明确**未能**验证的部分。
所有浏览器验证均使用系统 Chrome（headless + SwiftShader WebGL2），输入一律通过
Playwright 的原生可信输入（`keyboard.insertText` / `press` / `pressSequentially`）或
CDP 组合事件链观察，不伪造 DOM 事件、不模拟音频、不绕过 UI 直写数据库。

## 如何复跑

| 命令 | 内容 |
| --- | --- |
| `npm test` | 主流程验收（需先 `npm run dev` 或自行指定 `TEST_URL`） |
| `npm run test:regression` | 备份/排序/搜索/声音/无 WebGL 回归（同上） |
| `npm run build` | `tsc --noEmit` + Vite 静态构建 |
| `node scripts/capture.mjs` | 从运行中的网站截取 cover / writing / finished 实机画面 |
| `node scripts/diagnose-ime.mjs` | 中文组合期键帽下压、确认按字数连打的机件反馈 |

## 主流程验收（scripts/acceptance.mjs，11/11 PASS）

覆盖：原生英文输入与脚本插入中文、Enter 换行后正文一致；CDP 组合候选不落墨且确认仅提交一次；
全选替换、退格、原生撤销/重做；100 行长文超过三页后刷新草稿完整恢复；注入 IndexedDB 写失败时
不清空正文、不提前播放完成动画；连续点击完成仅创建一篇且分页完整提交；天气/收藏/贴纸坐标与旋转
重开后保留；继续编辑更新原记录并保留创建时间；删除确认与回收站恢复；无未处理页面异常；
390×480 缩小可视区下手机布局与保存。结果见 `test-results/results.json`。

## 回归（scripts/regression.mjs，40/40 PASS）

- 视口与布局：1728×929、1366×768、1024×600、768×640、390×844、375×667、320×568、844×390
  八种窗口尺寸下，书写、成稿、贴纸与日记本的全部可见控件均在视口内且可被真实点击；
  展开编辑区、隐私弹窗、纸面居中与分页导航同样在屏内。桌面/手机/矮窗口截图见
  `test-results/viewport-*.png`。
- 直接输入：打开书桌即原生聚焦（不点击、不代替用户聚焦），纸张居中、机架在 0 位；
  直接按 f、连续键入、回车与退格均实时落纸并持久化草稿；有草稿重开仍居中、选区在末尾；
  日记本搜索不被夺焦点，返回书桌立即续写；Tab、声音设置、弹窗不被编辑器抢焦点。
- 备份导入：真实文件选择器 + 确认前不写入；9 篇夹具含 4 个月份与同日 savedAt 排序冲突。
- 日记本排序：跨年月新到旧；同日按 savedAt 而非 createdAt/ID。
- 搜索与月份筛选：全文（含摘要之外的needle）、大小写不敏感、首尾空格、无结果态、清除、交集。
- 重复导入：明确跳过且不覆盖冲突正文/贴纸（含回收站 ID）。
- 非法备份：JSON/格式/版本/记录/贴纸/重复 ID 六类全部拒绝且无部分写入。
- 导出：筛选状态下仍导出**完整** JSON（全部正文、跨页贴纸、回收站），真实 download 流校验 sha256。
- WebGL：真实 WebGL2 ready、非降级、draw calls 非空；无 keydown 的原生文本输入驱动机架横移、
  DOM 纸位移与纸遮罩以下真实像素变化（同区域像素差分）；原生 Enter 使机架复位、line+1、DOM 走纸 30px。
- 声音：独立环境默认关闭且输入不加载/不播放；开关可被真实鼠标点击；键盘启用后真实 fetch 七个本地
  RIFF/WAVE 并解码出非静音 PCM；字符/Space/Enter 与 `AudioBufferSourceNode.start` 一一对应（方向键不发声）；
  设置与音量跨刷新记忆，静音后不再播放。
- 无 WebGL：阻断全部 `getContext('webgl2')` 后真实进入简化书写，输入/走纸/草稿刷新/完成保存/重开均正常。
- 每个场景独立 context、单 tab、无未处理页面错误与控制台错误。结果见 `test-results/regression.json`。

## 构建与干净目录

- `npm run build` 通过（tsc 无错误），产物为纯静态文件（`base: './'`）。
- 布局改为「剩余空间驱动」：画布按可视区宽高取较小比例缩放，操作栏固定保留在屏内，
  日记本列表在面板内部滚动；头部与说明文案已精简（隐私与备份提示保留）。
- 干净目录验证：将源码（不含 node_modules/dist）复制到 `/tmp/dear-diary-clean`，
  `npm ci`（251 packages）→ `npm run build` → `vite preview` 于 4429 → HTTP 200、标题正确，
  并以真实输入确认排版与走纸在该构建下工作。验证后已停止 4428/4429 临时服务。

## 验证过程中发现并修复的问题

1. 截图时机：软件渲染帧率低时 85ms 纸面位移过渡落后于截图，导致 writing 截图当前行未落到击打点。
   现为 capture 增加「transform 已收敛到目标位移」的等待，截图反映真实稳定状态。
2. 声音面板层级：header 与 main 同为 z-index 2 且 main 在后，声音弹层被 main 拦截指针事件，
   鼠标无法点击「机械音效」开关（键盘可用）。已将 header 提升为 z-index 20，回归中指针点击通过。
3. 中文机件反馈：IME 组合期的拼音按键原先完全不驱动机件、确认时整段只落一次击打，观感为
   「中文输入时键盘没反应」。现为组合期按键增加仅键帽下压的 tap 通道（不落墨、不走纸、不摆字锤），
   确认时按提交字数以 70ms 间隔连打（上限 10 字，超长短语仍单次），并由
   `scripts/diagnose-ime.mjs` 以 rawKeyDown + 组合事件链验证：组合期 tap 递增且 strike/落墨不变，
   确认两字 strike +2 且纸面落墨「你好」。

## 明确未能验证的部分

- 真实操作系统中文输入法（候选面板、上屏确认）：仅以 CDP 组合事件链模拟浏览器侧行为，未调用真实 IME。
- iOS/Android 真机软键盘：仅模拟 390×480 视口与 `interactive-widget=resizes-content`，非真机。
- 实体扬声器/耳机的耳听效果：仅验证 WAV 真实加载、解码非静音、播放调用与输入一一对应。
- 实体 GPU 性能：本次使用 SwiftShader 软件 WebGL2，帧率不代表真实显卡表现。

## 素材与许可

字体（OFL）、程序化生成的 Foley 音效、生成图像的来源与许可边界见 `ASSETS.md` 与 `PROVENANCE.md`。
