# 本地资产来源、复现与再分发说明

本次资产准备日期：2026-11-03。运行时资产全部位于 `public/assets/`；本任务只新增该目录下的资产、本文件和 `scripts/generate-assets.mjs`，未修改应用源码、package 或 lockfile，也未安装项目依赖。

## 交付清单

| 本地文件 | 内容及规格 | 来源类别 |
| --- | --- | --- |
| `garden.webp` | 1792 × 1024，RGB，49,252 字节 | 用户提供的主线程生成图片，转 WebP |
| `bouquet.png` | 500 × 750，RGBA，透明背景，388,115 字节 | 用户提供的主线程生成图片，保护白花的连通背景抠图 |
| `paper.png` | 256 × 256，近奶白低对比纤维纹理，17,456 字节 | 本任务原创程序化生成 |
| `key-1.wav` / `key-2.wav` / `key-3.wav` | 约 93 / 103 / 113ms；三种键击 | 本任务原创程序化机械拟音，非实录 |
| `space.wav` | 160ms；较低沉的空格键撞击及回弹 | 同上 |
| `return.wav` | 精确 300ms；拨杆、齿轨滑动、终点撞击 | 同上 |
| `bell.wav` | 550ms；受短促噪声激励的非谐波金属铃共振 | 同上 |
| `eject.wav` | 精确 600ms；滚轴、棘轮短瞬态及纸张摩擦 | 同上 |
| `diary-serif.ttf` | Noto Serif SC Regular，400，完整静态 TTF，14,785,412 字节 | Google Fonts，SIL OFL 1.1 |
| `diary-display.ttf` | Cormorant Garamond Italic，400，静态 TTF，293,036 字节 | Google Fonts，SIL OFL 1.1 |
| `OFL-NotoSerifSC.txt` / `OFL-CormorantGaramond.txt` | 含各自版权声明的完整上游许可文本 | Google Fonts 官方仓库的 jsDelivr 镜像 |

字体最终文件名为 **`diary-serif.ttf`** 和 **`diary-display.ttf`**，不是 WOFF2。两者只改了磁盘文件名，未修改字体二进制、内部字体名称或做字形子集化。应用接入时分别声明 `normal 400` 和 `italic 400`，字体格式为 `truetype`。完整中文 TTF 体积较大是保留全字库的结果，并非页面文字子集。

## 两张输入图片与提示词

输入目录默认是项目内部的 `source-assets/`，不是网络图库，也不是现场摄影。

### 花园背景

- 原文件：`diary-soft-focus-garden-background_1793674241039_1ba3b599.png`
- 原文件 SHA-256：`d296964d1a6be53e15f2f5b0391d44ee69478cc8ace5e24b9a9797823224a867`
- 用户提供路径：`/Users/fayefaye/Documents/Qoder/site资源包/17 个人工具 日记/vibe_images/diary-soft-focus-garden-background_1793674241039_1ba3b599.png`
- 文件名对应主题：柔焦花园背景。这是主题说明，**不是声称逐字恢复的原始提示词**。
- 生成工具：本次会话 ImageGen；非图库下载。完整提示词：

> 用途：本地独立日记网站的原创背景照片位图，仅生成照片，不生成网页或界面。
> 场景与主体：柔焦花园，自然植被融化成柔和的色块与光斑，呈现温暖靠窗午后的自然光感，不出现窗框或室内陈设。
> 风格与媒介：photorealistic，真实摄影的自然光学失焦效果，整幅画面均匀柔焦，没有任何清晰锐利的主体或细节，不是插画。
> 构图：1792×1024 横幅，明亮的大块负空间，布局疏朗，画面安静轻盈，植被不能填满画面。
> 色彩与光线：奶油白、鼠尾草绿、雾蓝为主，低饱和、低对比度，温暖柔和的午后漫射光，通透明亮，不刺眼。
> 限制：不出现书桌或书桌物件，不出现家具、机器、人物、文字、字母、标志、水印、边框、UI 或任何网页元素。

- 二进制处理：sharp 保持画面与尺寸，WebP quality 88、effort 6，移除无关源元数据。

### 花束

- 原文件：`diary-chamomile-delphinium-bouquet_1793674261368_13fc92f5.png`
- 原文件 SHA-256：`3cc1569eb899d9f511d46becdb206c4caca8983738fe613fa830a5a791c59a78`
- 用户提供路径：`/Users/fayefaye/Documents/Qoder/site资源包/17 个人工具 日记/vibe_images/diary-chamomile-delphinium-bouquet_1793674261368_13fc92f5.png`
- 文件名对应主题：洋甘菊与飞燕草花束；不是原始提示词的转录。
- 生成工具：本次会话 ImageGen；非图库下载。完整提示词：

> 用途：本地独立日记网站的原创花束照片位图，纯白背景便于后续去背景；仅生成花束照片，不生成网页或界面。
> 场景与背景：完全均匀的纯白色背景（#FFFFFF），画面所有空白区域都保持纯白，没有渐变、纹理、地平线、灰边、暗角或投影。
> 主体：一小束真实精致的白色洋甘菊、淡蓝色飞燕草，搭配少许鼠尾草色叶片，花茎用细窄的雾蓝色丝带绑扎。
> 风格与媒介：photorealistic，精致真实的花卉摄影，保留花瓣、叶片和丝带的自然细腻质感，不是插画或塑料仿真花。
> 构图：1024×1536 竖幅，斜俯视角拍摄；花束位于画面中央并沿竖向展开，花朵在上、绑扎的花茎在下，整束完整入镜，四周保留纯白留边。
> 光线：柔和均匀的自然感光线，花瓣细节清晰，白色花瓣与纯白背景边界可辨。
> 限制：只出现这一小束花和绑扎丝带，不出现花瓶、手、人物、包装纸、其他道具、文字、字母、标志、水印、边框或 UI。

- 二进制处理：在 1024 × 1536 源图上从四边做四连通泛洪，只处理连到外部的低饱和浅色背景。五朵白花有明确保护区域，区域内使用更严格的近白阈值；区域外适当放宽以去掉浅灰投影。之后收缩一源像素、0.55px 羽化、以 RGB 252 去白底污染，再缩至 500 × 750。算法及五个保护区域坐标保存在生成器中，不是对整张图全局删除白色；封闭于枝叶内部的浅色区域未被一律挖空。
- 已用读图工具查看源图和最终透明 PNG：五朵白花、蓝花、叶片和丝带保留，四周透明。

### 图片许可边界

两张原图是用户指定、由主线程生成的项目素材，不是下载的 OFL/CC0 图库资产。这里**不宣称它们有第三方开放版权许可证、独占版权或真实摄影来源**。转换和抠图不会产生或扩大上游授权。已按用户授权纳入本项目；如果要将图片独立打包、转售、开放许可或向第三方再分发，应由主线程/项目维护者核对实际生成服务条款、账户适用权益及原始提示词记录。当前未提供这些条款，不伪造授权结论，也不把字体的 OFL 套用到图片。

## 纸纹与声音生成

生成源码：`scripts/generate-assets.mjs`。这部分是为本任务原创的确定性程序，不使用第三方纹理、采样包、录音或系统声音。

- 纸纹：固定种子的 xorshift 随机数、少量像素微粒、1,700 条低强度短纤维，越界纤维绕回画布。基础 RGB 为 249/247/240，纹理扰动限定在 ±3 色阶以内；实测每通道标准差约 0.608，避免高对比污点和强烈纸脏。
- 键击：噪声激励多个不同衰减时间的非整数比金属模态，叠加短噪声接触、低频键体、二次接触与回弹瞬态。
- 回车及出纸：额外加入滤波摩擦噪声、齿轮式幅度起伏和多次短促棘轮冲击。
- 铃声：模拟被撞击的金属铃，包含非谐波阻尼共振及击锤噪声，不是单个正弦振荡器提示音。
- 全部音频均为 **原创程序化机械拟音，并非真实打字机现场实录**；不应在 UI、介绍或素材列表中标为“实录音效”。
- WAV 格式：44,100Hz、单声道、16-bit PCM；去直流、短起音和末尾 12ms 淡出。单文件峰值约 −12.8 至 −15.9dBFS，无削波。应用叠加播放时仍应控制整体音量。
- 原创生成器及纸纹/拟音作为本项目产出交付，不含外部采样的署名或再分发负担；项目的最终代码/原创资产许可由维护者确定，本文件不擅自把所有项目内容宣布为 CC0、MIT 或 OFL，也不保证程序生成作品在所有司法辖区享有独占版权。

三维模型由主线程程序化原创；本资产任务没有下载或引入第三方模型，模型源文件不在本任务修改范围内。该说明不把字体、生成图片与三维模型混为同一许可来源。

### 复现命令

交付工程已锁定 sharp 开发依赖，完成 `npm ci` 后可执行 `npm run assets:generate`。最初生成使用 sharp 0.35.5（libvips 8.18.7、libwebp 1.6.0）；不同编码器版本可能只改变压缩字节。也可以指定现有 sharp：

```bash
SHARP_MODULE="/Users/fayefaye/.cache/codex-runtimes/codex-primary-runtime/dependencies/node/node_modules/sharp" \
  "/Users/fayefaye/.qoder/node-bin/node" \
  "/Users/fayefaye/Documents/Qoder/site资源包/17 个人工具 日记/13-dear-diary/scripts/generate-assets.mjs"
```

- `SHARP_MODULE` 可替换为另一现有 sharp 模块的绝对路径；不设置时尝试正常解析 `sharp`。脚本不会下载、安装任何包。
- `ASSET_INPUT_DIR` 可指定两张输入原图所在的绝对目录；原文件名保持不变。
- `--audio-only` 仅重建七个 WAV，只依赖 Node 内置模块；`--images-only` 仅重建三张图。
- 输出目录必须预先存在；脚本不会擅自创建其他目录，也不会写许可、Markdown 或其他文本。
- 脚本每次生成会覆盖同名二进制资产并打印 SHA-256。字体和许可不会被生成器改写。
- 在当前相同运行时与编码器版本下，已重复生成并逐字节核验三张图和七个 WAV。跨 sharp/libwebp 版本可能有编码字节差异，音频参数及随机种子均公开在源码中。

## 字体来源、真实下载与许可

实际请求并核验过的 Google Fonts CSS 接口（请求 User-Agent `Mozilla/5.0`，返回无 unicode-range 的完整 TTF，而非拆分网页子集）：

<https://fonts.googleapis.com/css2?family=Noto+Serif+SC:wght@400&family=Cormorant+Garamond:ital,wght@1,400&display=swap>

### Noto Serif SC Regular

- 官方字体介绍：<https://fonts.google.com/specimen/Noto+Serif+SC>
- CSS 返回源地址：<https://fonts.gstatic.com/s/notoserifsc/v36/H4cyBXePl9DZ0Xe7gG9cyOj7uK2-n-D2rd4FY7SCqyWv.ttf>
- 实际完整下载地址：<https://fonts.gstatic.cn/s/notoserifsc/v36/H4cyBXePl9DZ0Xe7gG9cyOj7uK2-n-D2rd4FY7SCqyWv.ttf>。原 `.com` 连接过慢，停止未完成传输后，改从已核验 HTTP 200、长度 14,785,412 的 Google 官方 `.cn` CDN 完整下载，没有保留半文件。
- 许可原文来源：<https://cdn.jsdelivr.net/gh/google/fonts@main/ofl/notoserifsc/OFL.txt>
- 完整许可本地文件：`public/assets/OFL-NotoSerifSC.txt`，保留上游 `Copyright 2012 Google Inc. All Rights Reserved.`。
- 字体自身 name 表版权字段为 `(c) 2017-2024 Adobe (http://www.adobe.com/).`，也完整保留；上游许可文件与字体嵌入版权记录均照原样记录，不改写版权主体。字体内许可链接为 `https://openfontlicense.org`。
- 核验：内部字体名 `Noto Serif SC Regular`，OS/2 weight 400，非 variable，30,819 glyphs；cmap 包含 30,928 个 Unicode 码点、U+4E00–U+9FFF 全部 20,992 个基本汉字、U+3400–U+4DBF 全部 6,592 个扩展 A 字符，中文标点及测试句没有缺字。“完整”指该发布版完整字库，不意味着覆盖所有历史文字、所有 CJK 扩展区或未来 Unicode 字符。

### Cormorant Garamond Italic

- 官方字体介绍：<https://fonts.google.com/specimen/Cormorant+Garamond>
- 实际完整下载地址：<https://fonts.gstatic.com/s/cormorantgaramond/v21/co3smX5slCNuHLi8bLeY9MK7whWMhyjYrGFEsdtdc62E6zd58jDOjw.ttf>
- 许可原文来源：<https://cdn.jsdelivr.net/gh/google/fonts@main/ofl/cormorantgaramond/OFL.txt>
- 完整许可本地文件：`public/assets/OFL-CormorantGaramond.txt`。
- 版权：`Copyright 2015 the Cormorant Project Authors (github.com/CatharsisFonts/Cormorant)`，上游原文保留。
- 核验：内部字体名 `Cormorant Garamond Italic`，weight 400、italic 标志，非 variable，1,292 glyphs、979 个 Unicode 码点；用于拉丁显示文字，不用于中文正文。

### OFL 再分发要求

两份 TXT 均与上述联网获取的上游文件**逐字节相同**，包括完整序言、定义、五项条件、终止条款与免责条款；不是许可摘要。再分发字体时必须保留相应版权声明和完整 OFL 1.1。OFL 允许随软件捆绑、嵌入、修改及再分发，但禁止把字体或其组件单独出售；修改版仍须遵守 OFL、保留名（如适用）及禁止以作者名义背书等条款。OFL 不强迫使用该字体创作的文章或图片采用 OFL，也不自动许可项目的其他素材。本项目没有复制系统字体、伪造授权或把未知来源字体重新标注成 OFL。

## 最终二进制 SHA-256

```text
e2e3dfd1407fb5d1c41308b7121c224ca9d01c711fec3f18cc7bd1d47abb5058  garden.webp
dd6a9d467dddd3c2646851982b44cc4b3ceb79548fa5b0e43b1be4c869f4bf4e  bouquet.png
10f595e318a5455f6f0be673a3cb3ab780dd2fc23531695c4881a0b4354674fb  paper.png
25beeccf666b12059a94b1fd2de28517f0fa70976a01cf582d35af717e9db11e  key-1.wav
f2c25040f3e0871f50c203a49138318ca9cd5afd77d086ad2b85ea293d4bcb2e  key-2.wav
f29ed8a7f95ec05e4b5951863febde879bf822a0237a70f2e5daeec266b9f6a2  key-3.wav
1fba00c06a101976a056ad16dbdd494f3ffd565414f0b253319833c52fe7def1  space.wav
79eab2df7c26a90ea56952a69096dfb335ee529efe23b4f2dcec4c5de7f63bf9  return.wav
2eb06ae8aee64d7a04fe69d0670957af572db8a06ef4f41c8ed370ae98b2fda7  bell.wav
6c1e9476357096cdf30c121f04a0d5c80ecc5877d7839f0b00dd66080edc0ffa  eject.wav
a513b97fa1503422d78ee1f40415db736926e2d0d8d99701bdcede8cf6f6058e  diary-serif.ttf
0b9a8a33cfaa624d30f70f9b6686da769b319b8c37a55af16e29fef690108bbf  diary-display.ttf
```

## 校验及尚待主线程补充

已验证生成器语法、同环境二进制复现、图片实际解码和读图、透明边界、纸纹低对比、WAV 时长/采样参数/无削波/末帧归零、字体 sfnt 表完整性和字形覆盖、OFL 原文一致性。未进行声学实录对照或主观耳听验收；音效来源始终是程序化拟音。

两张原始图片的完整提示词已补充；所有素材已接入实际网页。新增 `leaf.svg` 为本项目原创可编辑叶枝图形。生成图片不是图库授权素材，本交付不声称其具有 CC0 或独占版权；模板再分发者应遵守其适用的生成服务使用条款。原始图片、处理后图片、字体、纸纹、七种拟音和可编辑生成器均已交付。
