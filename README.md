# AI 形象顾问（Style Studio · 跨 Agent MCP 插件）

一个面向多 AI Agent 生态的开源私人形象顾问与虚拟试穿工作台：

- **形体与骨骼诊断（含日本 3 骨骼 + 7 大几何体型）**：上传全身/半身照，内置专业结构化知识库，输出骨骼类型（直筒 / 波浪 / 自然）、体型归类、肩线/领口/面料处方、穿搭红黑榜与场景穿搭公式。
- **12 季个人色彩诊断（可视化 HEX 色卡）**：自动诊断四季 12 型个人色彩，直接渲染推荐色块、避雷色块与五金/镜框材质建议。
- **一键虚拟换装对比**：上传人物照 + 衣服照，一键换装并在工作台内用**左右滑动对比（Before / After Slider）**查看效果。
- **五官脸型（含日本 8 脸型）与多发型对比**：上传正面人脸照，分析脸型、日本 8 脸型与三庭五眼比例，推荐 4 款专属发型并一键并发生成**同屏四宫格对比**。
- **眼镜框型推荐与试戴**：推荐适合的镜框几何与材质并支持一键试戴对比，还支持**“新发型 + 眼镜”联动试戴**。
- **离线报告导出**：一键打包为独立单文件 HTML 形象报告（含色卡、骨骼处方与对比图）。

---

## 为什么选择它？（跨 Agent 设计）

| 宿主 Agent | 支持形态 | 额度与视觉/生图驱动方式 |
| :--- | :--- | :--- |
| **Antigravity**（原生最佳体验） | **官方插件 + 侧边栏 MCP App 工作台** + `SKILL.md` | **零外部 API Key**：100% 复用 Antigravity 内置多模态读图与 `image-generator`（Nano Banana）额度，侧边栏按钮一键直发对话执行 |
| **Claude Code** | `SKILL.md` + 标准 `stdio` MCP + 本地浏览器工作台 | 原生多模态分析 + 任意已装生图 MCP 或可选 `scripts/generate-image.mjs` |
| **Codex** | `SKILL.md` + 标准 `stdio` MCP + 本地浏览器工作台 | 同上 |
| **Cursor** | 标准 `stdio` MCP + 本地浏览器工作台 | 同上 |
| **DeepSeek Harness (DSH)** | `SKILL.md` + 标准 `stdio` MCP + 本地浏览器工作台 | 同上 |
| **Windsurf / Cline / 通用 MCP Client** | 标准 `stdio` MCP + 本地浏览器工作台 | 同上 |

---

## 快速开始

### 1. 安装依赖并构建单文件前端

要求 Node.js `>= 20.0.0`（零 Python/CUDA 编译依赖）：

```bash
npm install
npm run build:web
```

### 2. 一键安装到你的 Agent

```bash
# 仅安装到 Antigravity（推荐，自动注册插件与侧边栏工作台）
npm run install:agy

# 同时为全部 7 大主流 Agent 安装 Skill 并生成安全 MCP 配置片段
npm run install:all

# 或按需指定：antigravity / claude-code / codex / cursor / dsh / windsurf / cline
node installer/install.mjs --target claude-code,cursor
```

### 3. 在其他 Agent 中独立打开浏览器工作台

在不支持 MCP Apps（`ui://`）的 Agent 中，直接对 Agent 说「打开浏览器版形象工作台」（调用 `style_open_web_workbench`），或手动运行：

```bash
npm run web
# 访问 http://127.0.0.1:18930
```

### 4. 非 Antigravity 用户的可选生图脚本

如果所用 Agent 没有自带图像编辑/生图工具，可设置 `GEMINI_API_KEY` 后使用内置零依赖脚本：

```bash
GEMINI_API_KEY=your_key node scripts/generate-image.mjs \
  --prompt="保持人物五官、体型和背景完全不变，换上参考图中的外套" \
  --image="data/uploads/person.jpg" \
  --image="data/uploads/garment.jpg" \
  --out="data/generated/outfit_01.png"
```

---

## 目录结构

```text
├── assets/logo.svg              # 插件图标
├── installer/install.mjs        # 7 大主流 Agent 跨平台一键安装器
├── knowledge/                   # 6 大结构化专业造型知识库
│   ├── body-systems.json        # 日本 3 骨骼 × 7 大几何体型处方
│   ├── seasonal-colors.json     # 12 季个人色彩（含 HEX 色卡与镜框材质）
│   ├── face-hair-eyewear.json   # 6 大脸型 × 日本 8 脸型 × 比例修饰映射
│   ├── outfit-formulas.json     # 5 大场景 × 风格穿搭公式
│   ├── hairstyles.json          # 36 款男女专业发型库（含发质/头型/理发师话术）
│   └── eyewear-frames.json      # 20 款专业镜框库（含鼻梁/高度数/毫米尺寸参数）
├── scripts/
│   ├── build-web.mjs            # esbuild 单文件打包（满足严格 CSP）
│   ├── generate-image.mjs       # 非 Antigravity 宿主可选生图脚本
│   └── smoke-test.mjs           # Store + MCP stdio + HTTP 端到端冒烟测试
├── skills/style-studio/SKILL.md # 跨 Agent 通用造型师协议与 Prompt 规范
├── src/
│   ├── in_app_engine.mjs        # 插件内执行与多引擎桥接层
│   ├── knowledge.mjs            # 专业知识库检索与结构化拼装模块
│   ├── server.mjs               # 标准 MCP Server + MCP App + 本地 HTTP 桥接
│   └── store.mjs                # 零原生依赖 JSON 与本地照片资产存储层
└── web/
    ├── template.html            # 主题自适应单文件 UI 模板
    └── app.mjs                  # MCP App / Web 双模式前端交互逻辑
```

## 验证与测试

```bash
npm run test:smoke
```

## License（非商用开源许可）

本项目采用 **[PolyForm Noncommercial License 1.0.0](./LICENSE)**（SPDX: `PolyForm-Noncommercial-1.0.0`）发布：

- **允许**：个人学习、学术研究、非营利使用、修改与在同等非商用条款下分发。
- **禁止**：任何形式的商业用途（包括但不限于商用部署、付费服务 / SaaS、企业内部商用、闭源售卖或捆绑商业产品）。

如需商业授权，请联系作者另行获取书面许可。
