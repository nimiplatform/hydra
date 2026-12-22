# Hydra 视频合成器

Hydra 视频合成器是面向 Nimi Desktop 与托管 Web 适配的实时编程 WebGL 模块化视频合成器。你可以在全屏 GPU 画布上直接串联 `osc`、`noise`、`voronoi`、`shape`、`gradient`、摄像头与音频 FFT 响应输入，使用 Nimi AI 视觉补丁导演将自然语言氛围实时转化为可运行的 Hydra 代码，并在 Nimi PC 补丁库中管理命名视觉补丁。

## 快速上手

1. 打开 Hydra 视频合成器即可立即开始创作，访客预览无需登录。全屏 WebGL 画布会自动运行动态示例补丁，半透明 CodeMirror 编辑器直接浮于画布上方。
2. 直接修改代码中的参数，按 `Ctrl+Shift+Enter`（或点击右上角运行按钮）即可实时求值全部代码；`Ctrl+Enter` 运行当前行，`Alt+Enter` 运行当前代码块。随时可使用随机示例、随机变异（骰子）和本地截图/代码导出（`Ctrl+Shift+S`）。
3. 点击右上角工具栏中的 **AI Studio** 打开可折叠的 Nimi AI 视觉补丁工作室。输入画面氛围描述（例如“赛博朋克霓虹雨波纹轻柔脉动”），流式生成可运行的 Hydra JS 代码后，点击 **应用并实时运行**（或 **插入**）即可立即生效；也可对当前编辑器代码执行 **混音改写** 或 **逐行解析**。
4. 点击右上角 **Patches** 打开补丁库，在本地访客草稿或已连接的 Nimi PC 补丁库中保存、加载与删除命名补丁。

## 模型与配置

所有 AI 路由与模型凭据均由 Nimi PC 上的 Nimi Center 统一管理，Hydra 不会向你索要第三方 API Key。

- **AI 视觉补丁导演（`synth`，AI 功能必需）：** 根据自然语言氛围或音乐情绪流式生成可运行的 Hydra JS 着色器链，改写当前补丁，或逐行解释 Hydra 变换链路。

## 数据与存储

- **本地补丁（连接 Nimi 之前）：** 全部 WebGL 实时合成、内置示例、音频/摄像头输入、本地 PNG/JS 导出以及本地补丁均完全在本地浏览器运行（`localStorage`），无需登录。
- **Nimi PC 补丁库（连接 Nimi 后）：** 使用当前已连接 Nimi 账号下的 Runtime 托管存储（`scope.client.storage`，路径 `hydra/v1/patches.json`，超出 JSON 体积阈值时自动溢出至 Runtime `assets`）。仅在写入得到 Runtime 确认后才显示已保存到 Nimi PC。
- **按需保存至 Nimi PC：** 本地浏览器补丁绝不会静默合并至已连接的 Nimi PC 账号，登录时也不会弹出强制导入提示；你可以在需要时手动将当前代码或任意本地补丁保存到 Nimi PC 补丁库。
- **断开连接、撤销授权或登出：** 正在进行的 AI 流会立即中止。临时断连会保留当前编辑器代码、WebGL 画布与本地补丁；仅在显式登出或授权撤销时清空内存中的 Nimi PC 补丁库缓存。

## 已知限制

- **需要 WebGL 支持：** 实时视频合成依赖宿主渲染器的 WebGL 能力。
- **摄像头与麦克风权限：** Hydra 默认使用内置合成音频与视觉信号，启动时绝不会请求摄像头或麦克风权限。仅在你主动点击工具栏中的麦克风/摄像头切换按钮或显式运行 `s0.initCam()` 时，才会向宿主请求对应媒体权限。
- **社区扩展列表需联网：** 从 GitHub 拉取的社区扩展目录需要联网访问；所有核心合成、内置示例、本地 P5.js 支持以及 Nimi AI/存储功能均不依赖外部 CDN。
- **桌面端与 Web 端存储分区独立：** Nimi Desktop（`managed-web`）与托管 Web（`web`）使用各自的 Runtime 存储分区，可通过 `Ctrl+Shift+S` 导出 `.js` 文件手动迁移单个补丁。

## 帮助与源码

- Nimi 适配仓库：https://github.com/nimiplatform/hydra
- 上游 Hydra 项目（AGPL-3.0）：https://github.com/hydra-synth/hydra
- Hydra 文档与 API 参考：https://hydra.ojack.xyz/docs
- 问题反馈与支持：https://github.com/nimiplatform/hydra/issues
