export default {
  en: {
    translation: {
      'language-name': 'English',
      toolbar: {
        run: 'Run all code (ctrl+shift+enter)',
        upload: 'upload to gallery',
        clear: 'clear all',
        shuffle: 'show random sketch',
        random: 'make random change',
        screencap: 'save PNG & JS snapshot (ctrl+shift+s)',
        'save-code': 'Save JS code (Ctrl+Shift+S)',
        'clear-code': 'Clear code',
        'cannot-run': 'Live preview is unavailable. Code cannot run here.',
        'edit-only': 'You can still edit and save patches. To preview one, copy it into Hydra Web yourself.',
        'open-web': 'Open Hydra Web without sending code',
        'preview-unavailable': 'Preview unavailable. Save your code and reload Hydra.',
        'preview-too-large': 'This patch is too large to preview. Try running a smaller block.',
        'mic-synthetic': 'Audio input: Built-in synthetic signal (click to enable live microphone)',
        'mic-active': 'Audio input: Live microphone active (click to return to synthetic signal)',
        'cam-off': 'Camera source s0: Off (click to enable webcam on s0)',
        'cam-active': 'Camera source s0: Active (click to turn off webcam)',
        'ai-studio': 'Open Nimi AI Visual Patch Studio',
        'patch-library': 'Open Patch Library',
        'load-extension': 'load library or extension',
        'show-info': 'show info window',
        'hide-info': 'hide info window',
      },
      info: {
        title: 'hydra',
        subtitle: 'live coding video synth',
        description:
          'Hydra is live code-able video synth and coding environment that runs directly in the browser. It is free and open-source and made for beginners and experts alike.',
        'get-started-title': 'To get started:',
        'get-started-list': [
          'Close this window',
          'Change some numbers',
          'Type Ctrl + Shift + Enter',
        ],
        'edit-only-list': [
          'Edit the current patch or shuffle to another example.',
          'Save a named draft in Patches, or press Ctrl+Shift+S to save a JavaScript file.',
          'Open Hydra Web and paste your code there to run it. Opening the link leaves your draft here.',
        ],
        'description-detailed':
          'Hydra is written in JavaScript and compiles to WebGL under the hood. The syntax is inspired by analog modular synthesis, in which chaining or patching a set of transformations together generates a visual result.',
        uses: 'Hydra can be used:',
        'uses-list': import.meta.env.MODE === 'web-release' ? [
          'Run a self-contained patch with Hydra, built-in audio signals (a.fft) and p5.js. Each run starts a fresh preview.',
          'Save your code with Ctrl+Shift+S. This web preview has no PNG capture, microphone, camera or external scripts.',
        ] : [
          'to mix and add effects to camera feeds, screenshares, live streams, and videos',
          'to create generative and audio-reactive visuals, and share them online with others',
          'in combination with other javascript libraries such as P5.js, Tone.js, THREE.js, or gibber',
          'to add interactive video effects to a website',
          'to experiment with and learn about video feedback, fractals, and pixel operations',
          'to stream video between browsers and live-jam with others online',
        ],
        author: 'Created by <a {{author}}>olivia.</a>',
        'more-info':
          'For more information and instructions, see: <a {{docs}}>the interactive documentation</a>, <a {{functions}}>a list of hydra functions</a>, <a {{garden}}>the community database of projects and tutorials</a>, <a {{gallery}}>a gallery of user-generated sketches</a>, and <a {{repo}}>the source code on github</a>,',
        'more-info-forums':
          'There is also an active <a {{discord}}>Discord server</a> and <a {{facebook}}>facebook group</a> for hydra users+contributors.',
        support:
          'If you enjoy using Hydra, please consider  <a {{open-collective}} >supporting continued development <3 </a>.',
      },
      extensions: {
        'about-extensions': 'Show community extensions for hydra-synth.',
        'offline-notice':
          'Could not load remote community extensions. Check your internet connection or continue using built-in Hydra synthesis offline.',
        'show-example': 'Load and run {{extension-name}} example.',
        'show-library': 'Add code for loading {{extension-name}} to the top of the current sketch.',
        'show-docs': 'Documentation of usage for {{extension-name}}',
      },
    },
  },
  zh: {
    translation: {
      'language-name': '中文',
      toolbar: {
        run: '运行全部代码 (Ctrl+Shift+Enter)',
        upload: '分享到画廊',
        clear: '清空画布与代码',
        shuffle: '切换随机示例',
        random: '随机变异参数',
        screencap: '保存 PNG 画面与 JS 代码 (Ctrl+Shift+S)',
        'save-code': '保存 JS 代码 (Ctrl+Shift+S)',
        'clear-code': '清空代码',
        'cannot-run': '实时预览不可用，无法在这里运行代码。',
        'edit-only': '仍可编辑和保存补丁。如需预览，请手动复制代码到 Hydra 网页版。',
        'open-web': '打开 Hydra 网页版（不会发送代码）',
        'preview-unavailable': '预览暂不可用，请保存代码后重新加载 Hydra。',
        'preview-too-large': '补丁过大，无法预览。请尝试运行较小的代码块。',
        'mic-synthetic': '音频输入：内置合成信号（点击启用实时麦克风）',
        'mic-active': '音频输入：实时麦克风已启用（点击切回合成信号）',
        'cam-off': '摄像头源 s0：关闭（点击启用摄像头至 s0）',
        'cam-active': '摄像头源 s0：已启用（点击关闭摄像头）',
        'ai-studio': '打开 Nimi AI 视觉补丁工作室',
        'patch-library': '打开补丁库',
        'load-extension': '加载扩展或外部库',
        'show-info': '显示说明窗口',
        'hide-info': '隐藏说明窗口',
      },
      info: {
        title: 'hydra',
        subtitle: '实时编程视频合成器',
        description:
          'Hydra 是一个可直接在浏览器中运行的开源实时编程视频合成器与创作环境，兼顾初学者与专业视觉艺术家。',
        'get-started-title': '快速开始：',
        'get-started-list': [
          '关闭此说明窗口',
          '修改编辑器中的任意数值',
          '按下 Ctrl + Shift + Enter 运行效果',
        ],
        'edit-only-list': [
          '编辑当前补丁，或切换随机示例。',
          '在补丁库中为草稿命名并保存，或按 Ctrl+Shift+S 保存 JavaScript 文件。',
          '打开 Hydra 网页版，手动粘贴代码后运行。打开链接时，草稿会留在这里。',
        ],
        'description-detailed':
          'Hydra 基于 JavaScript 编写并在底层实时编译为 WebGL 着色器。其语法灵感来自模拟模块化视频合成器，通过串联振荡器、噪声、色彩与调制变换生成动态视觉画面。',
        uses: 'Hydra 可用于：',
        'uses-list': import.meta.env.MODE === 'web-release' ? [
          '使用 Hydra、内置音频信号（a.fft）和 p5.js 创作。每次运行都会重置预览，请选取可以独立执行的代码。',
          '按 Ctrl+Shift+S 保存代码。网页版预览不支持 PNG 截图、麦克风、摄像头或外部脚本。',
        ] : [
          '为摄像头、屏幕共享、视频流和本地视频添加实时特效',
          '创作生成艺术与音频响应视觉画面',
          '与 P5.js、Tone.js、THREE.js 等 JavaScript 库组合创作',
          '探索视频反馈、分形与像素级着色器变换',
          '使用 Nimi AI 视觉补丁工作室通过自然语言生成、混音或解析补丁',
        ],
        author: '由 <a {{author}}>olivia.</a> 原创',
        'more-info':
          '更多文档与教程请参见：<a {{docs}}>交互式文档</a>、<a {{functions}}>Hydra 函数列表</a>、<a {{garden}}>社区作品与教程库</a>、<a {{gallery}}>用户作品画廊</a>以及 <a {{repo}}>GitHub 源码</a>。',
        'more-info-forums':
          '社区讨论请访问 <a {{discord}}>Discord 服务器</a> 与 <a {{facebook}}>Facebook 社群</a>。',
        support:
          '如果你喜欢 Hydra，欢迎前往 <a {{open-collective}}>Open Collective</a> 支持上游项目持续开发。',
      },
      extensions: {
        'about-extensions': '浏览 hydra-synth 社区扩展（需要联网加载远程目录）。',
        'offline-notice':
          '无法加载远程社区扩展目录，请检查网络连接；所有内置 Hydra 合成器功能仍可完全离线使用。',
        'show-example': '加载并运行 {{extension-name}} 示例。',
        'show-library': '在当前代码顶部添加 {{extension-name}} 加载语句。',
        'show-docs': '查看 {{extension-name}} 文档',
      },
    },
  },
}
