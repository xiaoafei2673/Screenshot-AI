# Screenshot AI

Screenshot AI 是一款 Windows 截图学习助手。可以框选题目后提问，也可以用快捷键直接截取整屏并让 AI 讲解。阅读网页或 PDF 时，还可以选中文字翻译和追问。

## 安装与配置

1. 下载 Windows x64 安装包并运行。安装包未做代码签名。[下载 0.1.6 安装包](https://github.com/xiaoafei2673/Screenshot-AI/releases/download/v0.1.6/Screenshot-AI-0.1.6-x64-Setup.exe)
2. 打开 Screenshot AI。启动后可在 Windows 系统托盘找到它，双击图标可打开设置。
3. 在「AI 模型」里填写自己的 API Key。默认 API Base URL 为 `https://api.openai.com/v1`，模型为 `gpt-5-mini`。自定义模型需要支持 Responses API 和图像输入，才能使用截图问答。
4. 点击「测试模型」检查配置。切换模式和主题时立即生效，模型配置也会自动保存。

## 三种工作模式

| 模式 | 用法 |
| --- | --- |
| 正常模式 | 按 `Ctrl + Alt + A`，拖动鼠标框选屏幕区域，再输入问题并发送。截图时按 `Esc` 可以取消。 |
| 学习模式 | 按 `Ctrl + Alt + A`，截取鼠标所在显示器的完整画面，并自动发送讲解请求。 |
| 翻译模式 | 在网页或带文字层的 PDF 中选中文字，点击选区旁的「翻译」。默认译成简体中文，可切换目标语言、复制译文或继续追问。 |

截图快捷键可在设置中修改。发送提问后，截图或选中文字会提交到设置中的模型服务。API Key 在本机加密保存。

## 卸载

在安装版中打开「设置 → 系统 → 卸载」，确认后应用会启动卸载程序并退出。

## 本地开发

在 Windows 上使用 Node.js 22.18 或更新版本。在项目目录运行以下命令。

```powershell
npm ci
npm run dev
```

`npm test` 运行单元测试，`npm run dist` 在 `release/` 目录生成安装包。更多构建与验证说明见[开发文档](DEVELOPMENT.md)。
