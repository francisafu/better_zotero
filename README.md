# Better Zotero

> Make Zotero Great Again!

Better Zotero 是一个面向 Zotero 10 的精简增强插件，保留自用所需的翻译、文献列表增强和 OCR 全文翻译能力。

## 功能

- **PDF 划词翻译**
  - 使用一个 OpenAI 兼容的 Chat Completions 接口。
  - 支持流式输出、自动/手动翻译、复制原文、复制译文和重新翻译。
- **术语库**
  - 原文/译文两列编辑。
  - 保存为带 `betterzotero-glossary` 标签的 Zotero 独立笔记，随 Zotero 同步。
  - 翻译时只注入当前文本命中的术语。
- **条目列表增强**
  - 新增“标题（中）”和“期刊标签”两个列。
  - “标题（中）”读写 Extra 中的 `titleTranslation`。
  - 期刊标签通过 easyScholar 获取并缓存。
- **分类条目数**
  - 在左侧分类树中显示直接条目数或包含子分类的合计数。
- **OCR 全文翻译**
  - 使用 PaddleOCR AI Studio 官方 Jobs API 和 JSONL 结果。
  - PDF 与译文左右分屏，译文自动保存为条目子附件。
  - 支持翻译失败块单独重试。
- **请求统计**
  - 记录 AI、easyScholar、PaddleOCR 的请求、成功、失败、进行中和 token 用量。
  - 不记录 API 密钥、URL 查询参数、原文、译文或完整响应。

## 兼容性

- 当前声明：`strict_min_version: 10.0`、`strict_max_version: 10.*`。
- 已在 Zotero 10.0.10（Windows x64）安装并验证主要界面功能。
- Zotero 7/8/9 未做实机验证，也不在当前声明范围内。

## 安装

1. 执行 `npm install`。
2. 执行 `npm run build`。
3. 在 Zotero 中打开“工具 → 插件”。
4. 选择“从文件安装插件”，安装 `build/better-zotero.xpi`。

## 设置

### AI 翻译

- Base URL：OpenAI 兼容接口地址，例如 `https://api.deepseek.com`。
- API Key：接口密钥。
- 模型：默认 `deepseek-flash`。
- 请求不发送 `temperature` 或其他可选采样参数。
- 提示词必须包含 `${sourceText}`，可使用 `${langFrom}` 和 `${langTo}`。

### 期刊标签

- 配置 easyScholar API Key。
- `fields` 控制显示字段及顺序。
- `map` 只接受 `/正则/flags=替换值`；非法规则不会覆盖已保存设置。
- `sortBy` 只影响点击“期刊标签”列头时的排序。
- 所有真实接口请求按官方要求限速，每秒最多 2 次；缓存命中不消耗请求额度。

### 术语库

术语库不写本地文件，而是保存为 Zotero 笔记：

- 标题：`Better Zotero 术语库`
- 标签：`betterzotero-glossary`
- 格式：`<pre class="betterzotero-glossary">` 内的 JSON

### OCR

- 配置 PaddleOCR AI Studio Token。
- 接口：`https://paddleocr.aistudio-app.com/api/v2/ocr/jobs`
- 模型：`PaddleOCR-VL-1.8`
- 本地 PDF 使用 `multipart/form-data` 上传；任务完成后下载 JSONL 并解析 Markdown、表格和图片。

## 常用操作

- **翻译标题**：条目右键 → “翻译标题”。
- **更新期刊标签**：条目右键 → “更新期刊标签”；未选择条目时更新当前列表。
- **跨页暂存**：按住配置的修饰键选择文字；`修饰键 + Enter` 或“翻译全部”提交。
- **OCR 全文翻译**：PDF 阅读器顶部工具栏点击 `OCR`。
- **重试失败块**：OCR 面板存在失败块时显示“重试失败块”。

## 开发

```bash
npm install
npm test
npm run tsc
npm run build
npm run start
```

主要目录：

```text
addon/                 插件清单、启动脚本、默认偏好和设置 XHTML
src/translate/         划词、跨页暂存、提示词、SSE、AI 客户端
src/style/             自定义列、期刊标签、分类条目数
src/glossary/          术语匹配、编解码和 Zotero 笔记存储
src/ocr/               PaddleOCR、分批翻译、HTML、阅读器分屏和自动保存
src/prefs/             设置面板和统计视图
src/modules/           菜单
test/                  Vitest 单元与本机 HTTP 集成测试
```

## 发布与更新

`npm run build` 会生成：

- `build/better-zotero.xpi`
- `build/update.json`
- 同步更新项目根目录的 `update.json`

发布新版本时：

1. 构建并提交 `update.json`。
2. 创建与版本号一致的 GitHub Release，例如 `v0.1.12`。
3. 将 `build/better-zotero.xpi` 上传为 Release 附件。
4. 推送 `update.json` 到 `main`。

插件内更新地址为：

```text
https://raw.githubusercontent.com/francisafu/better_zotero/main/update.json
```

## 数据与隐私

- AI、easyScholar、PaddleOCR 密钥保存在 Zotero 偏好中。
- 术语库通过 Zotero 笔记同步。
- 期刊数据缓存于 `betterzotero/journals.json`。
- OCR HTML 缓存于 `betterzotero/ocr/<itemKey>/index.html`。
- 划词译文不做本地缓存；重新翻译会发起新的 AI 请求。
- 统计只使用 API 返回的 usage，不估算费用。

## Credits

Better Zotero 建立在以下开源项目之上：

- [Zotero](https://github.com/zotero/zotero) — AGPL-3.0。提供插件 API、Reader、ItemTree、PreferencePanes、MenuManager 和笔记同步能力。许可证见 [`COPYING`](https://github.com/zotero/zotero/blob/main/COPYING)。
- [Ethereal Style for Zotero](https://github.com/MuiseDestiny/zotero-style) — AGPL-3.0。分类条目计数实现及其列渲染兼容思路参考并移植自该项目；项目许可证见 [`LICENSE`](https://github.com/MuiseDestiny/zotero-style/blob/ethereal/LICENSE)。
- [Translate for Zotero](https://github.com/windingwind/zotero-pdf-translate) — AGPL-3.0。插件启动结构、阅读器划词弹窗和流式请求处理参考该项目；项目许可证见 [`LICENSE`](https://github.com/windingwind/zotero-pdf-translate/blob/main/LICENSE)。
- [ColorRNA](https://github.com/nullice/ColorRNA) — MIT。期刊标签使用与 Ethereal Style 相同的颜色转换库和 HSL 计算。

Zotero 是 Corporation for Digital Scholarship 的注册商标。本项目与 Zotero、Ethereal Style、Translate for Zotero 的开发方无隶属或背书关系。

## License

本项目采用 **GNU Affero General Public License v3.0 only（AGPL-3.0-only）**，完整文本见 [`LICENSE`](./LICENSE)。

AGPL 是强 copyleft 许可证：分发修改后的插件或衍生作品时，需要保留许可证并向接收者提供对应源码。它不会因为单纯运行或使用软件而自动“感染”其他独立项目。

本软件按现状提供，不附带任何明示或暗示担保。详见 AGPL 第 15、16 条。
