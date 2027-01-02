# Yukino v2 — 商业级桌面 AI 伴侣（Tauri 2）

> 以**桌宠本体**为核心的雪之下雪乃桌面伴侣重构版。  
> **Tauri 2（Rust 原生底层） + React 19 / TypeScript / Tailwind CSS / Motion + PixiJS 8 WebGL**，预留可插拔 `IPetRenderer` 接入 Live2D / VRM。  
> 与旧版 `.NET 8 WPF` 工程（`../Yukino`）**100% 数据与资产兼容**，可并存运行。

---

## 1. 功能总览

### P0 · 桌面生存底座
- **四窗口分离**：`pet`（透明置顶无阴影、无焦点工具窗）、`overlay`（`WS_EX_NOACTIVATE` 无焦点跟随浮层）、`quick-ask`（头顶输入胶囊）、`panel`（懒加载衣橱/对话/记忆/羁绊/设置，启动不弹出）。
- **像素级透明穿透**：透明区点击直达下层窗口，角色实体像素可交互；托盘 / `Alt+Shift+P` 一键全窗强制穿透（半透明 `0.45`）。
- **全屏防打扰**：每 1.5s `SHQueryUserNotificationState` + 前台窗口矩形比对；按设置淡出隐藏 / 半透明穿透 / 关闭；退出全屏自动恢复；锁屏与 Show Desktop 自动恢复/暂停。
- **系统托盘**：左键唤回并轻跳定位；右键完整菜单（唤回、显示/隐藏、强制穿透、语音开关、10 套换装、专注 5/15/25/45、衣橱、设置、开机自启、退出）。
- **多屏与 DPI 安全**：位置持久化，显示器拔除/分辨率变化自动钳位回主屏右下角；DPI 变化保持脚底锚点。
- **数据零破坏**：直读 `%LOCALAPPDATA%\YukinoAI\yukino.db`（5 张旧表，仅幂等 `ALTER TABLE` 补 `Status/Error`）；`settings.dat` 走 Win32 DPAPI（CurrentUser，无 entropy），保留旧 PascalCase 字段与未知字段，临时文件原子替换写盘；修复保存设置清空 `PetFormId` / `AutoSwitchForm` 的旧 Bug。
- **自适应双语气泡**：宽度 `150–300px`，指向三角，靠边自动翻转/钳位；纯日语 / 振假名 / 日中对照三态一键切换。

### P1 · 生命感、物理手感与交互
- **离线资产管线** `scripts/optimize-assets.mjs`：640 帧 → 10 套 WebP 图集 + 10 套 idle 快速图集 + 缩略图 + `manifest.json`（动态 `frameCount`/`fps`，兼容 8 帧与未来 24 帧）；56 条预录语音 + 30 条形态台词 → `voiceCatalog.json`（日语 / 振假名 / 中文）。
- **`IPetRenderer` 抽象 + `PixiSpriteRenderer`**：按服装 LRU 最多常驻 2 套；idle 图集优先换装（热态实测 ~36ms，缓存/悬停预取 <1ms），全动画图集后台流式热替换；严格保持 `384×416` 比例；克制的摸头星光 / 冬服微雪 / 专注微光粒子。
- **60fps 二阶弹簧阻尼物理**：拖拽倾角 `-14°~+14°`；松手 260ms 落地回弹 `1.0 → 0.93 → 1.02 → 1.0`；待机 3.8s 微呼吸 `1.000~1.012`；`prefers-reduced-motion` 自动降级。
- **全局视线追踪**：Rust 30Hz 广播光标向量，280px 半径内平滑注视微倾；停驻 2.2s 触发观察反应。
- **补齐旧版空壳动作**：`Surprise`（上跳 + 感叹粒子）、`Annoyed`（横震 + 背身 + 8s 冷却）、`Land`（回弹）、`HeadPat`（头顶来回摩擦累计进度 + 持续红晕星光）、`Observe`、`HairTuck`、`LookAway`、`Stopped`、`Pondering`、`Dozing` 均已接入真实编排与触发。
- **高频交互**：悬停 350ms 的 Hover Quick Dock（摸头 / 专注 / 衣橱 / 问一句 / 静音 / 穿透）；2×5 真实缩略图衣橱浮卡（自动换装开关、渲染模式切换、悬停预取）；`Ctrl+滚轮` `75%–200%` 无级缩放；左右屏幕边缘 18px 吸附“半身探头”（鼠标靠近 60px 探出，离开收回）。

### P2 · 商业级音频与轻量陪伴
- **Rust `rodio` 0.23 统一音频引擎**：预录 WAV 与 TTS MP3 共用单一调度器；切换 80ms 线性淡出无爆音；自定义 `RmsSource` 以 **60Hz RMS 包络**驱动气泡声波与 P3 口型。
- **双引擎 TTS**：本地 `GPT-SoVITS`（`127.0.0.1:9880` 自动拉起 / 健康检查 / 标点韵律 / `FormVoiceCache` 旧命名兼容）+ 开箱即用 `Edge-TTS`（`ja-JP-NanamiNeural`，msedge-tts 0.4 / Sec-MS-GEC v2，MP3 本地转 WAV 缓存）。
- **流式分句朗读**：LLM 流式按 `。？！\n` 分句，并发合成、严格顺序播放，显著降低首音延迟；停止时 80ms 淡出并保留已生成文本。
- **不开大窗的 AI**：`Alt+Space` 头顶微型直聊（流式气泡 + 停止 + 振假名/双语）；`Ctrl+Shift+Y` 读取选词/剪贴板 → 零上下文常体日语翻译（一键复制 + 朗读）。
- **专注陪伴 2.0**：5/15/25/45 分钟预设 + 1–240 分钟自定义；脚底细环进度；完成写入 `RelationshipEvents` 并按分钟累计四维关系分与阶段。
- **本地环境感知（默认关闭）**：纯本地前台进程分类；深夜编码 / 久未互动归来提醒；严格 ≥45 分钟冷却与 02:00–06:59 免打扰。

### P3 · 可插拔 Live2D / VRM 渲染
- `VrmPetRenderer`：Three.js 0.188 + `@pixiv/three-vrm` 3.7；原生字节读取 `.vrm`（无 CORS 问题）；60fps 骨骼/弹簧物理、30Hz 眼球与头部跟随、60Hz RMS 口型（`aa` BlendShape）、隐藏/全屏/锁屏暂停。
- `Live2DPetRenderer`：`pixi-live2d-display` 0.4（独立 PixiJS 6 实例，与 PixiJS 8 立绘渲染器隔离）；Cubism 4 模型、`ParamMouthOpenY` 口型、`focus()` 视线、头部参数、物理；需用户提供官方 Cubism Core。
- 设置与衣橱一键切换；模型缺失/损坏/缺少 Core 时给出明确提示并自动回退 2D 立绘，不崩溃。

---

## 2. 环境要求

| 依赖 | 版本 | 说明 |
|---|---|---|
| Windows | 10 / 11 x64 | 需要 WebView2 Runtime（Win11 自带） |
| Node.js | ≥ 20.19 | 本机验证 20.20.2 |
| pnpm | ≥ 10 | 本机验证 10.34.5 |
| Rust | ≥ 1.94（stable） | Tauri 2.13 / dialog 2.9 要求；本机验证 1.101 |
| MSVC Build Tools | VS 2022 + Windows SDK | `Microsoft.VisualStudio.Workload.VCTools` |

> 本机安装 Rust 若遇网络缓慢，可使用镜像：  
> `RUSTUP_DIST_SERVER=https://rsproxy.cn RUSTUP_UPDATE_ROOT=https://rsproxy.cn/rustup rustup toolchain install stable --profile minimal`  
> Cargo 镜像配置见 `yukino-v2/.cargo/config.toml`（仅本仓库生效）。

---

## 3. 快速开始

```powershell
cd D:\project\github\Yukino\yukino-v2
pnpm install                 # 同时复制 kuromoji 浏览器版与词典、生成应用图标
pnpm assets                  # 从 ../Yukino/Assets 生成 WebP 图集、缩略图、voiceCatalog.json 与提示词镜像
pnpm typecheck               # TypeScript 严格模式检查
pnpm test                    # 前端单元测试（Vitest）
pnpm tauri dev               # 开发运行
pnpm tauri build --debug --no-bundle   # 快速产出独立调试可执行文件
pnpm tauri build             # 发布构建 + NSIS 安装包（currentUser；首次打包需联网下载 NSIS 工具链）
```

> 若网络无法访问 GitHub Release，可使用 `pnpm tauri build --no-bundle` 直接生成 `src-tauri/target/release/yukino-v2.exe`。

Rust 侧测试：

```powershell
cd src-tauri
cargo test --lib             # 108 项单元测试（DPAPI 真实加密、旧库迁移、SSE、物理/状态机等）
cargo test --lib live_edge_synthesis -- --ignored   # 联网验证 Edge-TTS
```

---

## 4. 数据与安全

- **数据目录**：`%LOCALAPPDATA%\YukinoAI\`
  - `yukino.db`：旧版 5 表原样保留；启动执行幂等迁移（`ChatMessages.Status/Error`）。
  - `settings.dat`：DPAPI（CurrentUser，无 entropy）加密；JSON PascalCase 字段与旧版字节级互通；未知字段经 `extra` 无损保留。
  - `FormVoiceCache\form_v2_{formId}_{i}.wav`：形态专属语音缓存（SoVITS WAV 直存；Edge-TTS MP3 本地转 PCM16 WAV，旧版可直接复用）。
  - `TtsCache\`：普通 TTS 缓存（`edge-*.mp3` / `sovits-*.wav`）。
  - `Live2D\<name>\`：导入的 Live2D 模型副本（供 asset 协议加载）。
- **日志脱敏**：不记录 API Key、用户输入与回复正文；错误信息不回显上游响应体；前端广播设置时对非 `panel` 窗口隐去 `ApiKey`。
- **设置补丁语义**：`patch_settings` 只合并显式提供的字段；空 `ApiKey` 不会清除已保存 Key（需显式 `__clearApiKey: true`）；`PetFormId` / `AutoSwitchForm` 在无关保存中永不丢失。

---

## 5. 资产管线

`scripts/optimize-assets.mjs`（可重复运行，源文件只读）：

- 10 套服装 × 64 帧（384×416）→ `src/assets/pet/forms/<id>.webp`（全动画图集）+ `<id>-idle.webp`（idle 快速图集）+ `<id>.json`（Pixi Spritesheet）+ `thumbs/<id>.webp`。
- `src/assets/pet/manifest.json`：每动画 `frameCount` / `fps` / 显式帧矩形；8 帧素材 `fps = 1000 / frameIntervalMs`，`>8` 帧自动按 24fps 处理。
- `src/data/voiceCatalog.json`：56 条预录（含 `file/action/jp/ruby/cn/durationMs`）+ 10 形态 × 3 条形态台词（kuromoji 平假名振假名 + 中文对照）。
- 镜像 `src-tauri/resources/voice/*.wav` 与 `src-tauri/resources/prompts/**/*.md` 供打包。
- 当前产物：全动画图集 **16.24 MB**（源 PNG 74.36 MB，压缩 78.2%）；10 形态 / 640 帧 / 56 语音 / 30 形态台词全部校验通过。

---

## 6. 目录结构

```text
yukino-v2/
├─ scripts/
│  ├─ optimize-assets.mjs     # WebP 图集 + voiceCatalog + 资源镜像
│  ├─ catalog-i18n.mjs        # 86 条台词中文翻译与形态文案
│  ├─ copy-kuromoji.mjs       # 复制 kuromoji 浏览器版 + 词典
│  ├─ gen-icons.mjs           # 生成 ico/png 图标
│  ├─ cdp-probe.mjs / cdp-eval.mjs / mock-openai.mjs  # 验证工具（非打包）
├─ src/
│  ├─ engine/                 # IPetRenderer、PixiSpriteRenderer、Live2D/VRM、物理、状态机、编排
│  ├─ windows/pet|overlay|quick-ask|panel/
│  ├─ components/             # RubyText、ToastHost、Toggle、Slider、ConfirmInline、Waveform
│  ├─ lib/                    # IPC 契约、tauri 封装、kuromoji 振假名
│  ├─ data/                   # catalog 读取、voiceCatalog.json
│  └─ assets/pet/             # 生成的图集与 manifest
├─ src-tauri/
│  ├─ src/desktop/            # win32、全屏、拖拽/贴边、光标循环、托盘、热键、剪贴板
│  ├─ src/audio/              # rodio 引擎、RMS Source、双 TTS、分句、语音队列、WAV 工具
│  ├─ src/ai/                 # SSE 解码、OpenAI 客户端、提示词、常体润色、对话编排
│  ├─ src/data/               # SQLite 兼容层、DPAPI、设置原子存储
│  ├─ src/domain/             # 纯逻辑：状态机、几何/多屏、专注、环境感知、自动换装
│  ├─ resources/              # 语音 WAV 与人格提示词（构建时镜像）
│  └─ tauri.conf.json         # 4 窗口（延迟创建）、资源、assetProtocol 范围
└─ docs/verification/         # 实机截图与验证记录
```

---

## 7. 已知限制与说明

- **Live2D Cubism Core** 为 Live2D 公司专有运行时，仓库不捆绑；需按 `public/live2d/README.txt` 自行放置并核对授权。缺失时自动提示并回退立绘。
- **GPT-SoVITS** 本地 `voice/` 目录未随仓库分发；默认 `TtsProvider=auto` 时自动使用 Edge-TTS，检测到本地服务与参考音频后优先 SoVITS。
- **Edge-TTS** 依赖微软在线朗读服务；网络不可用时语音会优雅降级为仅字幕气泡，文字对话不受影响。
- 仓库不包含 VRM 示例模型；`VrmPetRenderer` 通过本地字节读取加载用户选择的 `.vrm` 文件。
- 本机验证时旧版 WPF 应用可能同时在运行，两者共享 `settings.dat` 与 `yukino.db`；旧版写入的形态选择可被 v2 直接读取（反之亦然，v2 新增字段旧版会忽略）。
