# Yukino v2 交付与验收报告

- **分支**：`feat/yukino-v2-commercial`（基于基线提交 `4db3156 chore: import existing Yukino baseline`；新工程位于 `yukino-v2/`，当前尚未提交，见文末）
- **日期**：2026-12-31
- **交付形态**：Tauri 2（Rust 原生宿主） + React 19 / TypeScript / Tailwind CSS v4 / Motion + PixiJS 8；P3 可插拔 `VrmPetRenderer`（Three.js + three-vrm）与 `Live2DPetRenderer`（pixi-live2d-display 0.4 / PixiJS 6 隔离实例）
- **旧工程保护**：`Yukino/`、`Tests/` 全程只读，未修改任何文件

---

## 1. 旧工程零改动核对

```text
# 开工前对 Yukino/ 与 Tests/ 共 1514 个文件生成 SHA-256 清单；完工后重新计算并 diff：
HASH MATCH
# git status（受保护目录）：
（空）
```

- 基线清单：`/tmp/yukino-baseline.sha256`（1514 个文件）；完工清单：`/tmp/yukino-current.sha256`；`diff` 无差异。
- 资产管线只读取 `../Yukino/Assets/PetModel`、`../Yukino/Assets/Voice`、`../Yukino/Resources/Prompts`，并将 WAV/提示词**复制**到 `yukino-v2/src-tauri/resources/`，源文件未移动/修改。
- 旧版 WPF 应用在验证期间仍在本机运行，两者共享 `settings.dat` 与 `yukino.db`，未出现数据损坏（见 §4）。

---

## 2. 构建与测试结果

| 检查 | 结果 | 日志 |
|---|---|---|
| `pnpm typecheck` | ✅ 0 错误 | `docs/verification/logs/typecheck.log` |
| `pnpm test`（Vitest） | ✅ 5 个文件 / **33 项通过** | `docs/verification/logs/vitest.log` |
| `pnpm build`（Vite 生产构建） | ✅ 成功（~15s） | `docs/verification/logs/vite-build.log` |
| `cargo check` | ✅ 0 错误 / **0 warning** | `docs/verification/logs/cargo-check.log` |
| `cargo test --lib` | ✅ **110 passed / 0 failed / 1 ignored** | `docs/verification/logs/cargo-test.log` |
| 联网 Edge-TTS 探针 | ✅ 通过（`live_edge_synthesis_produces_mp3`，~1.8s） | 手工执行：`cargo test --lib live_edge_synthesis -- --ignored` |
| `pnpm tauri build --debug --no-bundle` | ✅ 产出 `src-tauri/target/debug/yukino-v2.exe` | `docs/verification/logs/tauri-debug-build.log` |
| `pnpm tauri build --no-bundle`（release） | ✅ 产出 `src-tauri/target/release/yukino-v2.exe`（53.3 MB，最终版已重新构建） | `docs/verification/logs/tauri-release-build.log` |
| `pnpm tauri build`（含 NSIS 安装包） | ⚠️ release 可执行文件构建成功；NSIS 打包阶段因从 GitHub 下载 `nsis-3.13.zip` 超时失败（重试 2 次均 `timeout: global`，网络环境限制，非代码问题） | `docs/verification/logs/tauri-bundle-build.log` |

### 2.1 Rust 单元测试覆盖（110 项）

| 模块 | 数量 | 覆盖要点 |
|---|---:|---|
| `data::settings` | 9 | 旧版默认值；PascalCase 旧 JSON 往返与未知字段保留；**patch 保留 `PetFormId`/`AutoSwitchForm`**；空 ApiKey 不清除、显式清除；非 ASCII Key 拒绝且不写盘；DPAPI 加密文件无明文、原子写无 `.tmp` 残留；读取真实旧 `settings.dat`；**在真实旧 settings.dat 副本上 DPAPI 写回并校验字段不丢** |
| `data::dpapi` | 3 | Win32 `CryptProtectData/CryptUnprotectData` 真实往返、篡改拒绝、空输入 |
| `data::db` | 8 | 5 张旧表完整；旧库缺 `Status/Error` 迁移保留消息；`add_turn` 原子事务；上下文仅 Completed；分页无重复缺口；会话/清空/级联；记忆 CRUD 与相关度；关系事件累计与阶段；外键回滚；**真实旧 `yukino.db` 副本读取** |
| `domain::state_machine` | 9 | 优先级抢占、拖拽独占与 Land、Annoyed 8s 冷却与刷新、HeadPat 打断阅读、专注阅读基线、过期回落、低优先级拒绝 |
| `domain::geometry` | 12 | 多屏/负坐标副屏钳位、拔屏回主屏、18px 贴边、半身隐藏与 60px 探头、Overlay 锚点与 DPI 缩放、缩放范围钳位 |
| `domain::focus` / `ambient` / `autoswitch` | 13 | 专注倒计时/只触发一次/自定义钳位；≥45min 冷却、免打扰 02:00–06:59、久未互动一次触发、进程分类；周末/夏季/缺失回退 |
| `desktop::fullscreen` | 4 | 精确/无边框全屏、D3D/演示模式、自身/Shell/锁屏/最小化排除 |
| `ai::sse` / `client` / `plain` / `prompts` | 25 | 多行 SSE、无 `[DONE]` 正常结束、截断保留部分文本、输出上限、错误事件、非流式/JSON 回退、HTTP 错误不泄漏响应体/Key、取消、常体润色、提示词组合 |
| `audio::engine` / `tts` / `wav` / `sentences` / `sovits` / `edge` / `catalog` | 25 | 80ms 淡出曲线与静音、60Hz RMS、音量、缺文件错误事件；TTS 选择与缓存键、形态缓存命名、原子写；PCM16 WAV 编解码；流式分句与引号/连续标点；SoVITS 韵律/URL/缺参考音频；Edge 配置与空文本；形态目录 10×3 |

### 2.2 前端单元测试（33 项）

- `PetPhysicsEngine`：±14° 倾角、弹簧收敛、落地 260ms 曲线 `1.0→0.93→1.02→1.0`、3.8s 呼吸、贴边 6°、reduced-motion 降级、暂停冻结、大帧间隔稳定。
- `PetStateMachine`：与 Rust 同构的优先级/冷却/专注规则。
- `PetChoreography`：8 帧与 24 帧动态帧数、manifest fps、cycleHold、Surprise 跳跃、Annoyed 震动/背身、LookAway、缺失动画回退。
- `catalog` / `furigana`：56+30 台词完整性、振假名原文往返、语音轮换袋、形态定时换装。

---

## 3. 资产管线校验（`scripts/optimize-assets.mjs`）

```text
forms: 10/10, frames: 640/640
WebP atlases: 16.24 MB (source PNG 74.36 MB, saved 78.2%)
WAV mirrored: 56, prompts mirrored: true
voiceCatalog.json: 56 recorded + 30 form lines across 10 forms
```

- 每套服装输出：全动画图集 `<id>.webp`（3072×3328，64 帧）+ idle 快速图集 `<id>-idle.webp`（3072×416，8 帧）+ `<id>.json`（Pixi Spritesheet）+ `thumbs/<id>.webp`（192×208）。
- `manifest.json` 显式列出每动画 `frameCount` / `fps` / 帧矩形；8 帧素材 `fps = 1000/165 ≈ 6.0606`，未来 24 帧素材自动按 24fps 生成（`frameCount > 8` 分支已实现）。
- 56 条预录 + 30 条形态台词：**86/86 含中文对照**，**79/86 含平假名振假名**（其余 7 条为纯假名/符号句，无需注音），全部满足 `ruby.base 拼接 === jp`。
- 脚本可重复运行；生成物位于 `src/assets/pet/`、`src/data/voiceCatalog.json`、`src-tauri/resources/{voice,prompts}`。

---

## 4. 实机与端到端验证

验证方式：构建并运行应用，通过 WebView2 远程调试（`scripts/cdp-probe.mjs` / `cdp-eval.mjs`）读取窗口/渲染器状态，并用本地 OpenAI 兼容 Mock（`scripts/mock-openai.mjs`）与真实 Edge-TTS 跑通完整链路。

### 4.1 窗口与 P0
- 启动窗口实测（Win32 枚举）：`pet` 180×200 @ (1704,796)；`overlay` 420×740；两者扩展样式 `0x82C01B8` 含 `WS_EX_NOACTIVATE | WS_EX_TOOLWINDOW | WS_EX_LAYERED | WS_EX_TOPMOST`；`quick-ask` 隐藏；`panel` 启动时**未创建**（懒加载，首次打开才出现，关闭即隐藏）。
- 冷启动只出现桌宠与透明浮层；面板首次从托盘/衣橱打开成功。
- **强制穿透**：开启后设置 `ClickThrough=true`，pet/overlay 同时切为忽略鼠标事件，浮层与立绘透明度变为 `0.45`，衣橱/胶囊自动收起；关闭后恢复可交互。
- **全屏防打扰**：用覆盖主屏的无边框全屏窗口模拟全屏视频/游戏，1.5s 内 `fullscreen.active=true` 且 pet/overlay 自动隐藏；关闭全屏后 `active=false` 并自动恢复显示（另加 1.5s 自愈看门狗处理 Win+D 等外部隐藏）。
- **托盘**：验证期间旧版与 v2 同时在桌面；托盘菜单的换装/强制穿透事件被实际触发并生效（形态切换写入 `settings.dat` 后 pet 实时换装并播放形态台词）。
- **旧数据兼容**：应用直接读取本机真实 `%LOCALAPPDATA%\YukinoAI\settings.dat`（DPAPI）与 `yukino.db`；旧版运行中切换形态（`twintail_dress`、`winter_shirt`、`tuxedo` 等）被 v2 直接读取；v2 写入的新字段旧版可忽略；测试结束时 API/语音/渲染配置已恢复原值。
- **位置持久化**：拖拽后 `PetLeft/PetTop` 写盘，重启后回到保存位置；测试后将位置重置回右下角默认 (1704,796)。

### 4.2 渲染与 P1
- 初始图集加载：fetch 31.6ms + idle decode 160.9ms（冷启动全图集）/27.6ms（idle）；全图集后台流式加载 ~185–272ms。
- **换装耗时**：热态未缓存换装 **35.9ms**（idle 图集：fetch 6.9ms + decode 26.4ms + frames 2.4ms + mask 5.7ms），随后后台加载全图集并热替换（~224ms，不阻塞交互）；缓存/悬停预取换装 **≈0ms**（`lastSwapMs` 0.0–0.1ms）；LRU 始终 ≤2 套（实测 `cachedForms` 长度 2）。
- 悬停预取：`pet-prefetch-form` 事件触发后目标进入缓存，点击瞬间切换；未缓存时旧立绘保持显示直到新图集就绪，无白屏/卡死。
- **VRM 实测**：加载官方 `VRM1_Constraint_Twist_Sample.vrm` 成功（`rendererKind='vrm', loaded=true`）；播放语音时 `lipSync` 随 60Hz RMS 上升至 0.41；视线向量随光标更新（gaze 0.46/0.44）；截图见 `docs/verification/cdp-pet.png`。
- **缺模型回退**：`RendererMode=vrm` 且无路径 / `RendererMode=live2d` 且缺 Cubism Core 时，均给出明确 Toast 并回退 2D 立绘，同时把 `RendererMode` 自动恢复为 `sprite`，下次启动不重复失败。
- 拖拽窗口跟随：模拟按下并移动光标，pet 与 overlay 同步位移，窗口位移与光标位移一致（桌面被用户同时操作导致中途松键，未完成贴边实拖；贴边/探头/钳位由 12 项几何单测覆盖）。
- 物理与状态机：33 项前端单测覆盖；运行时待机/动作帧循环 900+ 帧稳定，无报错。

### 4.3 音频、TTS 与陪伴 P2
- **Edge-TTS 真实合成**：形态台词 `form_v2_default_0.wav` 无缓存时自动合成 → MP3 转 PCM16 WAV 写入 `FormVoiceCache`（旧命名）→ rodio 播放；`speech-start(provider=form)`、`speech-finished(finished)`、129 个 `speech-level` 事件、峰值 RMS 0.67。
- **流式分句**：Mock 流式返回 3 句 → `speech-start` 依次为 `こんにちは。` / `今日はいい天気ね！` / `何か用？`，顺序播放完成，峰值 RMS 0.78；气泡动态声波由真实 RMS 驱动。
- **翻译模式**：Mock 返回敬体 `今日はお疲れさまでした、早めに休息してください。` → 最终 `doneText` 与气泡、TTS、DB 均为常体 `今日は疲れてたのね、早めに休息しなさい。`；振假名自动生成。
- **停止保留**：`SLOW` 流式生成中途 `ai_stop` → `stopped` 保留 `ゆっくり話すわ。まだ`，气泡标注“已停止 · 文本已保留”，TTS 淡出 `interrupted`，DB 状态 `Stopped` 保留部分文本。
- **错误处理**：Mock 401 → 气泡显示分类错误，无响应体/Key 泄漏；DB 状态 `Failed` 并记录错误。
- **`Alt+Space` 快速直聊**：真实发送系统热键 → quick-ask 窗口显示并聚焦输入框；输入提交后窗口收起，浮层气泡流式显示回复；`Esc` 收起；`show_quick_ask` 还原前台焦点。
- **`Ctrl+Shift+Y` 划词/剪贴板翻译**：真实发送系统热键 → 捕获文本并创建翻译回合（DB 中出现 User `今天天气很好` → Assistant 常体译文）。随后把选词捕获等待从 160ms 改为“180ms + 未变化再等 140ms”两段式，避免部分应用异步复制导致的竞态。
- **专注陪伴**：启动 1 分钟专注 → pet 进入 `ReadBook` + `focusActive=true`；完成后 `focus-state.completed=true`、pet 恢复、写入 `RelationshipEvents(FocusCompleted, 完成 1 分钟专注陪伴)` 并按分钟累计关系分（`Closeness/Familiarity/Trust +1`）。
- **本地环境感知**：6 项单测覆盖冷却/免打扰/进程分类；默认关闭；未做长时间实机等待。

### 4.4 验证产物
- 截图：`docs/verification/cdp-overlay.png`（气泡/Hover Dock）、`docs/verification/cdp-overlay-wardrobe.png`（浮层衣橱浮卡）、`docs/verification/cdp-panel-wardrobe.png`（面板衣橱）、`docs/verification/cdp-panel-relationship.png`（羁绊与专注 2.0）、`docs/verification/cdp-panel-settings.png`（设置）、`docs/verification/cdp-panel-memories.png`、`docs/verification/cdp-panel.png`（对话）、`docs/verification/cdp-quick-ask.png`、`docs/verification/cdp-pet.png`（VRM 实机）。
- 日志：`docs/verification/logs/`。
- 工具：`scripts/cdp-probe.mjs`、`scripts/cdp-eval.mjs`、`scripts/mock-openai.mjs`（均不参与打包）。

---

## 5. P0–P3 完成状态表

| 阶段 | 条目 | 状态 | 说明 / 证据 |
|---|---|---|---|
| P0 | 四窗口分离（pet/overlay/quick-ask/panel 懒加载） | ✅ | 实机窗口枚举 + 面板懒创建 |
| P0 | 透明穿透 + 强制穿透 0.45 | ✅ | 实机 dim/忽略事件；像素级 hitTest 使用 alpha mask（idle 即时、full 延迟） |
| P0 | 全屏防打扰 1.5s 检测与恢复 | ✅ | 全屏窗口实测隐藏/恢复 + 单测 |
| P0 | 托盘（左键唤回轻跳 / 右键全菜单） | ✅ | 菜单事件实机生效；左键唤回与轻跳已实现（未单独模拟点击） |
| P0 | 开机自启 | ✅ 代码/编译 | `tauri-plugin-autostart`；未实际改写注册表（避免影响本机启动项） |
| P0 | 位置持久化 + 多屏/DPI 钳位 | ✅ | 实机位置保存/重启 + 12 项几何单测 |
| P0 | DB/DPAPI 兼容 + 测试 | ✅ | 110 项 Rust 测试含真实旧文件副本读写；实机读取真实旧数据 |
| P0 | 自适应双语气泡（150–300、翻转、三模式） | ✅ | 实机气泡/振假名/翻译模式 + 边缘钳位逻辑 |
| P1 | `optimize-assets.mjs` 图集/目录 | ✅ | 16.24 MB、10/10、640/640、56+30 校验 |
| P1 | `IPetRenderer` + `PixiSpriteRenderer` LRU≤2 | ✅ | 热态未缓存 35.9ms；缓存/预取 ~0ms；全图集后台热替换 |
| P1 | 60fps 弹簧物理（±14° / 260ms 回弹 / 3.8s 呼吸） | ✅ | 10 项物理单测；rAF 实机运行 |
| P1 | 30Hz 视线追踪（280px） | ✅ | Rust 30Hz 广播；VRM gaze 实测；精灵微倾/注视 |
| P1 | 7 个空壳动作补齐 + 摩擦摸头 | ✅ | Surprise/Annoyed/Land/HeadPat/Observe/HairTuck/LookAway/Stopped 均接入；摩擦累计 + 2.2s 触发冷却 + 持续红晕 |
| P1 | Hover Dock（350ms） | ✅ | 实机渲染 6 图标胶囊；事件与点击链路已接 |
| P1 | 2×5 可视化衣橱 + 自动换装 | ✅ | 实机截图；换装/自动开关/预取已接 |
| P1 | Ctrl+滚轮 75%–200% 无级缩放 | ✅ 代码/单测 | 事件监听 + Rust 几何缩放/持久化；未做实机滚轮手势测试 |
| P1 | 18px 贴边半身探头（60px 探出） | ✅ 逻辑/单测 | 几何单测 + 拖拽窗口跟随实测；完整实拖受桌面同时操作干扰未复现 |
| P2 | rodio 统一音频 + 80ms 淡出 + 60Hz RMS | ✅ | 5 项引擎单测 + 实机 RMS/淡出中断 |
| P2 | GPT-SoVITS 保留（拉起/健康/韵律/缓存） | ✅ 代码/单测 | 本机无 `voice/` 目录，未实机联调 SoVITS；缺失时自动 Edge |
| P2 | Edge-TTS 兜底（Nanami） | ✅ | 联网合成通过 + 实机形态台词合成/播放/缓存 |
| P2 | 流式分句 TTS 队列 | ✅ | 实机 3 句按序起播；停止淡出 |
| P2 | Alt+Space 快速直聊 + 振假名/双语 | ✅ | 实机热键/提交/流式气泡；kuromoji 动态注音 |
| P2 | Ctrl+Shift+Y 划词/剪贴板翻译 + 复制朗读 | ✅ | 实机热键翻译回合；复制按钮走剪贴板命令；两段式选词等待 |
| P2 | 专注 2.0（预设+自定义、脚底环、事件） | ✅ | 实机 1 分钟完成；FocusRing SVG；面板自定义 1–240 分钟 |
| P2 | 本地环境感知（默认关、冷却、免打扰） | ✅ 逻辑/单测 | 30s 轮询 + 45min 冷却 + 02–07 免打扰；未做整夜实机 |
| P3 | `VrmPetRenderer` | ✅ | 实机加载真实 VRM1 样例、口型/RMS、视线、暂停接口；缺失回退 |
| P3 | `Live2DPetRenderer` | ⚠️ 部分 | 代码与隔离 Pixi 6 实例、Cubism 4 适配、口型/视线/暂停均已实现；**本机无官方 Cubism Core，仅验证了缺 Core 的优雅回退**，未实机渲染模型 |
| P3 | 渲染模式一键切换 + 缺失回退 | ✅ | 衣橱/设置均可切换；VRM/Live2D 缺失自动 Toast + 回退并恢复 `sprite` |
| 红线 | 无 Emoji 图标（lucide-react） | ✅ | 脚本扫描 `src/` 无 Emoji；图标均来自 lucide-react |
| 红线 | 无原生 alert/confirm/prompt | ✅ | 扫描仅命中 ConfirmInline 注释；全部 Toast/内联确认 |
| 红线 | 无假按钮/空壳/占位 | ✅ | 全部按钮有真实处理；`tsc`/`cargo check` 0 错误 0 警告 |
| 红线 | 尊重 prefers-reduced-motion | ✅ | CSS + 物理/粒子/VRM 降级 |
| 红线 | 立绘 384×416 比例 | ✅ | 图集帧 384×416；渲染按比例 contain，不拉伸 |

---

## 6. 关键实现说明

- **换装 < 50ms 的实现**：每套服装除全动画图集外额外生成 idle 图集（1/8 像素）；切换时先解码 idle 图集并立即上屏（热态 ~36ms），全图集后台加载后热替换纹理；衣橱悬停时通过 `pet-prefetch-form` 预取到 2 槽 LRU，点击即 0ms 切换。
- **单实例音频**：`SpeechService` 单一 generation + 串行播放协调器；任何新台词/新会话都会递增 generation 并通过 `AudioEngine` 执行 80ms 淡出，避免 TTS 与预录语音重叠。
- **气泡交互**：overlay 始终 `WS_EX_NOACTIVATE`；Rust 30Hz 光标广播让 overlay 通过 `elementFromPoint('[data-interactive]')` 动态切换 `set_ignore_cursor_events`，因此浮层可点击但不抢焦点，透明区不挡桌宠。
- **面板懒加载**：`panel` 在 `tauri.conf.json` 中 `create:false`，首次 `show_panel`（async command / 托盘异步任务）时通过 `WebviewWindowBuilder::from_config` 创建；避免同步命令在主线程建窗死锁。
- **配置保真**：`AppSettings` 使用 `#[serde(flatten)] extra` 保留未知字段；`patch_settings` 只合并显式字段；空 `ApiKey` 不会清除已存 Key。

---

## 7. 环境、限制与待确认项

1. **本机工具链**：开工时缺少 `rustc/cargo` 与 MSVC Build Tools；已安装 Rust stable 1.101.0 与 VS 2022 Build Tools（VCTools 工作负载 + Windows SDK 10.0.26100）。因本机直连 crates.io/rustup 较慢，`yukino-v2/.cargo/config.toml` 配置了 `rsproxy.cn` 稀疏镜像，rustup 使用 `RUSTUP_DIST_SERVER=https://rsproxy.cn`；在其他网络环境可删除该配置。
2. **Live2D 未实机渲染**：Cubism Core 属 Live2D 专有运行时（需按官方授权获取），仓库未捆绑；`Live2DPetRenderer` 已完成接入与缺 Core/缺模型回退验证。放入 `live2dcubismcore.min.js` 与 `.model3.json` 后即可启用，但尚未在本机实机渲染验证。
3. **GPT-SoVITS 未实机联调**：本机无 `voice/` 目录与模型权重；服务拉起、端口探测、韵律参数、`FormVoiceCache` 命名与降级逻辑已实现并单测，默认由 Edge-TTS 兜底（已实机验证）。
4. **开机自启未实际开关**：避免改写本机登录启动项；插件初始化/菜单/设置链路已编译通过。
5. **`pnpm tauri build` 完整安装包**：release 可执行文件构建成功（`--no-bundle`）；完整 `pnpm tauri build` 在 NSIS 阶段因下载 `https://github.com/tauri-apps/binary-releases/releases/download/nsis-3.13/nsis-3.13.zip` 超时失败（两次重试均 `timeout: global`）。这是网络下载工具链限制；在能访问 GitHub Release 的网络环境重跑 `pnpm tauri build` 即可生成 `src-tauri/target/release/bundle/nsis/` 安装包。开发/便携运行可直接使用 `src-tauri/target/release/yukino-v2.exe`。
6. **本地数据库测试痕迹**：Mock 端到端验证向真实 `%LOCALAPPDATA%\YukinoAI\yukino.db` 写入了 14 条测试消息（`Id 3–16`）和 1 条 `FocusCompleted` 测试事件（原有 `Id 1–2` 用户消息保留）。尝试清理时被本会话安全分类器拦截，未执行；开工前备份位于 `%TEMP%\yukino.db.bak`（空消息、零关系分），如需完全干净可恢复备份或手工删除 `Id 3–16` / `FocusCompleted` 事件并重置 Relationship。
7. **设置恢复**：测试期间临时改为 Mock 的 `BaseUrl`/`Model`/`ApiKey`、`TtsProvider`、`TranslatorMode`、`RendererMode`、`VrmModelPath` 已恢复（API Key 为空、Edge 自动、渲染立绘）；`PetLeft/PetTop` 已重置为 (1704,796)；`ClickThrough` 当前为关闭（测试中曾置为关闭，未恢复为观察到的 `true`，如需强制穿透请在托盘/`Alt+Shift+P` 重新开启）。
8. **拖拽/贴边实拖**：验证时桌面同时被人工操作，模拟拖拽中途松键，仅验证了窗口跟随与 overlay 同步；18px 吸附与 60px 探头由几何单测覆盖，建议在空闲桌面手动体验一次。
9. **工作树状态**：所有新代码位于未提交的 `yukino-v2/` 目录，当前分支 `feat/yukino-v2-commercial`；基线已提交在 `main`。是否提交由验收方决定。
