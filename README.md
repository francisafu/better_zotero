# Better Zotero

> Make Zotero Great Again!

Better Zotero 是一个面向 Zotero 10 的精简增强插件，提供划词翻译、文献列表增强和 DeepSeek 全文翻译能力。

## 功能

- **PDF 划词翻译**
  - 使用一个 OpenAI 兼容的 Chat Completions 接口。
  - 支持流式输出、自动/手动翻译、复制原文、复制译文和重新翻译。
- **术语库**
  - 支持原文/译文添加、编辑、删除，以及“翻译时启用术语库”开关。
  - 修改仅暂存在对话框中，点击“保存”后才写入；关闭不会自动保存未提交修改。
  - 保存为带 `betterzotero-glossary` 标签的 Zotero 独立笔记，随 Zotero 同步。
  - 翻译时只注入当前文本命中的术语。
- **条目列表增强**
  - 新增“标题（中）”和“期刊标签”两个列。
  - “标题（中）”读写 Extra 中的 `titleTranslation`。
  - 期刊标签通过 easyScholar 获取并缓存。
- **分类条目数**
  - 在左侧分类树中显示直接条目数或包含子分类的合计数。
- **全文翻译**
  - 通过 DeepSeek Files API 以 `rich_layout_recognition` 解析 PDF，再由 `deepseek-flash` 阅读全文并直接输出排版后的译文。
  - PDF 与译文左右分屏，译文自动保存为条目子附件。
  - 点击全文翻译图标时优先恢复已有 HTML 附件；附件备注中的 PDF key 与 DeepSeek 引擎标记确保多个 PDF 不会混用结果。
  - 支持重新翻译，运行中可中止上传解析和翻译。
- **请求统计**
  - 显示 AI 输入 Token、AI 输出 Token、AI 缓存命中率、全文翻译上传数和期刊信息查询数。

## 兼容性

- 已在 Zotero 10.0.10（Windows x64）安装并验证主要界面功能。
- 其余版本未做实机验证，并不保证兼容性。

## 安装

1. 在 Zotero 中打开“工具 → 插件”。
2. 选择“从文件安装插件”，安装 `better-zotero.xpi`。

## 设置

### AI 翻译

- Base URL：OpenAI 兼容接口地址，例如 `https://api.deepseek.com`。
- API Key：接口密钥。
- 模型：默认 `deepseek-flash`。
- 提示词必须包含 `${sourceText}`，可使用 `${langFrom}` 和 `${langTo}`。

### 期刊标签

- 配置 easyScholar API Key。
- `fields` 控制显示字段及顺序。
- `map` 只接受 `/正则/flags=替换值`；非法规则不会覆盖已保存设置。
- `sortBy` 只影响点击“期刊标签”列头时的排序。
- 所有真实接口请求按官方要求限速，每秒最多 2 次；缓存命中不消耗请求额度。

### 术语库

术语库不写本地文件，而是保存为 Zotero 笔记。设置页点击“术语库设置”打开独立对话框；添加、编辑、删除和启用开关均在点击“保存”后提交：

- 标题：`Better Zotero 术语库`
- 标签：`betterzotero-glossary`
- 格式：`<pre class="betterzotero-glossary">` 内的 JSON

### 全文翻译

- 全文翻译复用 AI 翻译中的 DeepSeek API Key，固定使用官方 `https://api.deepseek.com` 和 `deepseek-flash`。
- DeepSeek 文档上限为 100 MiB、1000 页；上传文件 24 小时后自动过期。原文和解析后的裁图不提供下载，因此 DeepSeek 译文保留图题，但不会把原图嵌入 HTML。

## 常用操作

- **翻译标题**：条目右键 → “翻译标题”。
- **更新期刊标签**：条目右键 → “更新期刊标签”；未选择条目时更新当前列表。
- **全文翻译**：PDF 阅读器顶部点击 Languages 全文翻译图标；已有译文时直接恢复，点击“重新翻译”才重新处理。
- **中止任务**：全文翻译进行中点击“中止”，不会保存未完成的新结果。

## 鸣谢

Better Zotero 建立在以下开源项目之上：

- [Zotero](https://github.com/zotero/zotero) — 提供插件 API、Reader、ItemTree、PreferencePanes、MenuManager 和笔记同步能力。
- [Ethereal Style for Zotero](https://github.com/MuiseDestiny/zotero-style) — 分类条目计数实现及其列渲染兼容思路参考该项目。
- [Translate for Zotero](https://github.com/windingwind/zotero-pdf-translate) — 插件启动结构、阅读器划词弹窗和流式请求处理参考该项目。
- [ColorRNA](https://github.com/nullice/ColorRNA) — MIT。期刊标签使用与 Ethereal Style 相同的颜色转换库和 HSL 计算。

