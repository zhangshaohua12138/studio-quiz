# 知识竞答

工作室的独立小应用：一套可改题库的答题 H5。纯前端、零依赖，题库和成绩只存在本机浏览器。

- 官网入口：<https://studio.jevious.top/>
- 在线使用：<https://zhangshaohua12138.github.io/studio-quiz/>
- 说明：不含后端、不采集个人信息；「演示红包」只是界面演示，不发放真实奖励

## 功能

- **题库可编辑**：右侧「题库」面板粘贴 JSON 或从文件导入，支持单选 / 多选 / 判断三种题型，每题带解析。
- **答题流程**：进度条、单题计时（可关、秒数可调）、跳过、上一题、交卷确认。
- **结果页**：得分、正确率、用时、答对题数，逐题回顾（你的答案 vs 正确答案 + 解析）、错题清单。
- **成绩卡**：canvas 现画 720×1000 的成绩卡，可下载 PNG 发群。
- **本机记录**：历次成绩列表（最多 20 条），可清空；刷新不丢。
- **打印**：A4 纵向成绩单，含逐题判定和错题清单。
- **离线**：`manifest.json` + `sw.js`，装到桌面后可离线打开。

## 题库格式

```json
[
  {
    "type": "single",
    "q": "题干文字",
    "options": ["选项 A", "选项 B", "选项 C"],
    "answer": [1],
    "explain": "解析，可留空"
  },
  {
    "type": "multi",
    "q": "多选题干",
    "options": ["A", "B", "C", "D"],
    "answer": [0, 2],
    "explain": "多选至少两个正确答案"
  },
  {
    "type": "judge",
    "q": "判断题干",
    "options": ["正确", "错误"],
    "answer": [1],
    "explain": "判断题的选项固定为 正确 / 错误"
  }
]
```

- `answer` 是正确项下标数组，从 0 开始；单选 / 判断只能有 1 个。
- 也接受 `{ "questions": [...] }` 外层对象；`a` / `why` / `opts` 作为旧字段别名兼容。
- 校验失败会指出第几题、哪个字段有问题，不会改动现有题库。

## 场景

- 政务知识、安全生产、党史学习这类有标准答案的线上答题活动。
- 活动现场扫码答题，达标后抽奖（演示版只展示红包金额）。
- 内部培训小测验，换题库不用改代码。

## 技术

- 纯 HTML / CSS / JS，无框架、无 CDN、无外部字体。
- 样式复用 `assets/style.css`、`assets/tool.css`，页面专属样式在 `assets/tool-quiz.css`。
- 共用脚本 `assets/main.js` 负责主题、滚动进度、打印入口。
- 数据持久化：全部经 `assets/store-quiz.js`（`window.QuizStore`），业务代码不直接读写 `localStorage`。
- 成绩卡用 canvas 手绘，不引图表库。

## 数据存储：本地模式 / 云端模式

默认「本地模式」：数据和以前一样只存在这台设备的浏览器里（前缀 `studio-quiz-`），适合单机演示。

接一个后端后可以切成「云端模式」，成绩就汇总到服务器，一台设备能看到所有人的成绩：

```html
<!-- 放在 store-quiz.js 之前，或直接在控制台设置 -->
<script>window.STUDIO_API = "https://api.example.com"; window.STUDIO_STORE_MODE = "remote";</script>
```

接口约定（基址 `window.STUDIO_API || '/api'`，工具名 `quiz`）：

| 方法 | 路径 | 说明 |
| --- | --- | --- |
| GET | `/quiz/state` | 返回状态对象，题库在 `config` 字段 |
| PUT | `/quiz/state` | 整体覆盖状态对象 |
| GET | `/quiz/items?collection=scores` | 成绩列表 |
| POST | `/quiz/items` | body `{collection:"scores", item:{...}}`，返回 `{id}` 或记录本体 |
| DELETE | `/quiz/items/<id>?collection=scores` | 删除单条 |
| DELETE | `/quiz/items?collection=scores` | 清空集合 |

- 每次交卷 `push("scores", { score, correct, total, ts, ... })`，另外附带题面快照，方便逐题回顾。
- 远程请求失败（超时 3.5s、非 2xx、跨域被拦）会自动回退到本地，页面顶部的小标签会显示「本地模式 · 服务器不可用」，不影响当场答题。
- 也可以临时用地址栏 `?store=remote` 试云端模式，不用改文件。
- `localStorage` 键：`studio-quiz-state`（题库+设置）与 `studio-quiz-items-scores`（成绩），都由适配器维护。

## 本地运行

直接双击 `index.html` 也能看，但 Service Worker 需要 HTTP：

```bash
cd studio-quiz
python -m http.server 8000
```

访问 <http://localhost:8000/>。

## 部署

GitHub Pages：`main` 分支根目录，推送即自动更新。改了 `assets/` 里的文件记得同步更新 `index.html` 的 `?v=` 查询串和 `sw.js` 的 `CACHE` 版本号，避免用户拿到旧缓存。

## 更新日志

### 2026-12-14

- 从单页演示升级为完整工具：题库编辑（JSON 导入 / 导出 / 文件导入 / 恢复默认 / 清空）。
- 新增多选题、判断题支持，每题带答案解析。
- 新增上一题、跳过、交卷确认、单题计时开关与秒数设置。
- 新增结果页逐题回顾、错题清单、canvas 成绩卡 PNG 下载。
- 新增本机成绩记录（默认留最近 20 条）与清空。
- 新增数据层适配器 `assets/store-quiz.js`：本地 / 云端双实现，交卷 `push("scores")`、题库走 `get/set("config")`，远程失败自动回退本地，顶部标签显示当前状态。
- 新增 A4 成绩单打印、页内使用说明、`manifest.json` / `sw.js` 离线支持。
- 删除原 `assets/demo.js`、`assets/demo.css`（旧的单页演示脚本，含无用的大屏模拟代码）。

### 2026-12-09

- 初始版本。
