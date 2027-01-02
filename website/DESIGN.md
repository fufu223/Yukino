# Yukino v2 门面站点 DESIGN.md（设计契约）

> 严格遵循 `fufu-atelier` 阶段 B 规范。本项目为面向 `https://github.com/fufu223/Yukino` 的官方风格门面 Web 站点，拍板自阶段 A 预览 **方案 4（`CHIBA SKY · 青春物语ポータル`）**。

## 0. 业务不可破坏基线（最高优先级）
- **仓库零破坏范围**：严禁修改 `Yukino/`、`Tests/`、`yukino-v2/` 中任何既有业务源码、数据库迁移、设置与脚本；全部门面站点文件隔离于 `website/` 与 `.github/workflows/deploy-website.yml`。
- **核心门面入口与真实链接**：
  - GitHub 仓库主入口：`https://github.com/fufu223/Yukino`
  - v2 完整文档：`https://github.com/fufu223/Yukino/blob/feat/yukino-v2-commercial/yukino-v2/README.md`
  - 真实资产与数据来源：`yukino-v2/src/data/voiceCatalog.json`（10 套服装、30 条带完整 `ruby` 振假名的形态台词、6 条预录 `.wav` 语音采样）、`Docs/ui-redesign/preview/assets/`（feel. 第 2/3 季还原版雪之下雪乃总武夏服倒红茶 + 潘先生 + 千叶晴空 KV、10 套 8 帧待机 WebP、5 张实机截图）。
- **核心交互入口**：
  - 顶部居中悬浮玻璃胶囊导航（桌面章节锚点 + `IntersectionObserver` 高亮 + 移动端下拉抽屉，支持 ESC/点击外部关闭）
  - 首屏「迷你桌面雪乃体验舱（LIVE PET POD）」（摸头 / 递红茶 / 看书 / 换装，含真实 `.wav` 播放与弹簧回弹动效）
  - Bento 预录音声点播台（6 条 `.wav` 语音，点击同步联动三态气泡）
  - Bento 三态自适应气泡（纯日语 / 振假名 / 日中对照）
  - Bento 实机界面预览（5 张截图 `tablist`，支持方向键与 Lightbox 放大弹层）
  - 横向 10 套服装 Wardrobe Dock + 聚光舞台（切装弹簧回弹、季节徽章、换台词/下一套）
  - GitHub 开源门面卡片 + 3 页签 PowerShell 终端（快速启动 / 构建发布 / 回归验证）与一键复制 Toast
- **回归验证命令**：`pnpm typecheck`、`pnpm build`、`node scripts/qa-screenshot.mjs`

## 1. 风格定位与来源
- **产品名称与类型**：Yukino v2 — 雪之下雪乃桌面 AI 伴侣 · GitHub 门面官网
- **任务模式**：新建（Greenfield · Stage B 按拍板方案精细落地）
- **归类**：沉浸创意型 / 内容型
- **拍板预览来源**：`Docs/ui-redesign/preview/oregairu-preview.html` — **方案 4（`CHIBA SKY · 青春物语ポータル`）**
- **主风格名称**：现代高颜值二次元特设企划门面风（《我的青春恋爱物语果然有问题》千叶晴空 + 奉仕部 + 潘先生）

## 2. 7 类组件与交互精细化方案

| 类别 | 设计方案 | 业务逻辑保持说明 |
|---|---|---|
| **1. 导航与上下文** | 唯一主特效：顶部居中悬浮玻璃胶囊导航条（头像 + 品牌 + 3 锚点 + GitHub 深蓝胶囊），移动端保留品牌/菜单开关/GitHub 并可展开下拉面板 | 覆盖全部章节与 GitHub 外链，ESC 可关 |
| **2. 空态 / 异常态** | 音频播放被拦截或出错时立即复位动画状态并弹出 Toast 提示；图片均设明确 `aspect-*` 与 `alt` | 交互绝不死锁 |
| **3. 语音 / 体验舱反馈** | 单例音频调度器（播新停旧、重按停止）配 3 柱动态声波；体验舱互动触发 `pet-bounce` 弹簧回弹与实时双语气泡 | 真实 `.wav` + 真实 8 帧立绘 |
| **4. 列表 / 索引** | 底部 10 套服装横向 Dock（桌面 10 列 / 平板 5 列 / 手机 2 列），当前态晴空蓝描边；5 张实机截图采用无障碍 `tablist` 支持方向键切换 | 完整展示全部 10 套服装与 5 张截图 |
| **5. 核心数据 / 展示** | 12 列非对称 Bento 情报方阵（`7+5`、`6+6`）+ 2×2 桌面生存特性卡 + 3 页签命令终端 | 数据与 `yukino-v2` 源码一致 |
| **6. 抽屉 / 弹层动效** | 实机截图点击放大 Lightbox 弹层与移动端胶囊下拉导航，支持遮罩点击、关闭按钮与 `ESC` 键退出并恢复焦点 | 完整键盘可达性 |
| **7. 按钮 / 表单 / 微反馈** | 全站统一胶囊圆角 CTA（晴空蓝 / 深海蓝 / 纯白），一键复制触发轻量 Toast 回执与成功语义图标 | 统一 `:focus-visible` 轮廓 |

## 3. 颜色 Token

| 角色 | Token 名 | 值 | 用途说明 |
|---|---|---|---|
| 主背景 | `--bg-canvas` | `#f2f7fd` | 浅晴空画布底色 |
| 表面容器 | `--bg-surface` | `#ffffff` | Bento 卡片、体验舱、展示台 |
| 次级表面 | `--bg-subtle` | `#eaf3fd` | 聚光舞台、激活底色 |
| 品牌主色 | `--brand-sky` | `#2582dc` | 千叶晴空蓝主按钮、选中描边 |
| 主色悬停 | `--brand-sky-hover` | `#1d6fc2` | 主按钮 Hover |
| 深海蓝 | `--brand-deep` | `#13223d` | 主文字、深色导航按钮、开源收尾卡 |
| 终端深底 | `--brand-deep-term` | `#0a1426` | PowerShell 命令终端 |
| 樱红点缀 | `--brand-rose` | `#e04b66` | 倾斜标牌、播放中态、台词左杠 |
| 主文字 | `--text-primary` | `#13223d` | 标题与核心正文 |
| 次要文字 | `--text-secondary` | `#526784` | 描述与元信息 |
| 边框 | `--border-default` | `rgba(19, 34, 61, 0.1)` | 卡片与控件细边 |
| 语义：成功 | `--status-success` | `#22b07d` | LIVE 呼吸点、复制成功 |
| 语义：警告 | `--status-warning` | `#d97706` | 注意提示 |
| 语义：错误 | `--status-error` | `#e04b66` | 播放/复制失败 |
| 语义：信息 | `--status-info` | `#2582dc` | 常规信息强调 |

## 4. 字体与字号阶梯
- **展示标题**：`"Noto Serif SC", "Source Han Serif SC", "STZhongsong", "SimSun", serif`
- **正文字体**：`"Noto Sans SC", "PingFang SC", "Microsoft YaHei", sans-serif`
- **等宽字体**：`"DM Mono", ui-monospace, SFMono-Regular, monospace`

## 5. 间距、圆角与阴影
- 间距基准：`4px / 8px`；桌面容器最大宽度：`1220px`。
- 圆角体系：胶囊按钮/导航 `999px`、卡片 `20~26px`、子项/气泡 `12~16px`。

## 6. 动效时长与缓动
- **微交互**：`160ms ~ 200ms ease`
- **体验舱 / 切装弹簧回弹**：`420ms cubic-bezier(0.22, 1.4, 0.36, 1)`，严格尊重 `@media (prefers-reduced-motion: reduce)`。
- **本页唯一主特效**：顶部悬浮玻璃胶囊导航条（`backdrop-filter: blur(14px)`）。

## 7. 组件选型与禁用项
- **基础组件**：原生语义 HTML + Tailwind CSS v4
- **图标库**：`lucide-react`（统一线性矢量 SVG）
- **禁用项**：禁止 emoji 充当正式图标、禁止 CSS 手绘复杂插画、禁止混用多套 UI 组件库外观、禁止堆叠多种玻璃模糊或霓虹发光特效。
