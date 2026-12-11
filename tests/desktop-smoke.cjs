const assert = require('node:assert/strict')
const { execFile } = require('node:child_process')
const { mkdir, mkdtemp, readFile, rm, writeFile } = require('node:fs/promises')
const { tmpdir } = require('node:os')
const { basename, dirname, join, resolve } = require('node:path')
const { pathToFileURL } = require('node:url')
const { promisify } = require('node:util')
const { _electron: electron, chromium } = require('playwright-core')

const powershell = (command) => promisify(execFile)('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', command], { windowsHide: true })

async function moveMouse(from, to = from, windowHandle, moveOnly = false) {
  const coordinates = from ? `
$x = ${from.x}
$y = ${from.y}` : `
$rect = New-Object TestMouse+Rect
if (-not [TestMouse]::GetWindowRect($handle, [ref]$rect)) { throw 'Cannot locate the translation button' }
$x = [int](($rect.left + $rect.right) / 2)
$y = [int](($rect.top + $rect.bottom) / 2)`
  const checkWindow = windowHandle ? `
$hit = [TestMouse]::GetAncestor([TestMouse]::WindowFromPoint([TestMouse+Point]::new($x,$y)),2)
$root = [TestMouse]::GetAncestor($handle,2)
if ($hit -ne $root) {
  $owner = [uint32]0
  [TestMouse]::GetWindowThreadProcessId($hit,[ref]$owner) | Out-Null
  throw "Another window is at ($x,$y). Expected $root; found $hit (process $((Get-Process -Id $owner -ErrorAction SilentlyContinue).ProcessName))"
}` : ''
  const dx = to ? to.x - from.x : 0
  const dy = to ? to.y - from.y : 0
  await powershell(`Add-Type -TypeDefinition @'
using System.Runtime.InteropServices;
public static class TestMouse {
  [StructLayout(LayoutKind.Sequential)] public struct Point { public int x,y; public Point(int x,int y) { this.x=x; this.y=y; } }
  [StructLayout(LayoutKind.Sequential)] public struct Rect { public int left,top,right,bottom; }
  [DllImport("user32.dll")] public static extern bool GetWindowRect(System.IntPtr window, out Rect rect);
  [DllImport("user32.dll")] public static extern System.IntPtr WindowFromPoint(Point point);
  [DllImport("user32.dll")] public static extern System.IntPtr GetAncestor(System.IntPtr window, uint flags);
  [DllImport("user32.dll")] public static extern uint GetWindowThreadProcessId(System.IntPtr window, out uint pid);
  [DllImport("user32.dll")] public static extern System.IntPtr SetThreadDpiAwarenessContext(System.IntPtr context);
  [DllImport("user32.dll")] public static extern bool SetCursorPos(int x, int y);
  [DllImport("user32.dll")] public static extern void mouse_event(uint flags, uint x, uint y, uint data, System.UIntPtr extra);
}
'@
[TestMouse]::SetThreadDpiAwarenessContext([IntPtr](-4)) | Out-Null
$handle = [IntPtr]([long]${windowHandle ?? 0})
${coordinates}
[TestMouse]::SetCursorPos($x,$y) | Out-Null
${checkWindow}
${moveOnly ? 'exit 0' : ''}
Start-Sleep -Milliseconds 100
[TestMouse]::mouse_event(2,0,0,0,[UIntPtr]::Zero)
for ($i=1; $i -le 12; $i++) {
  [TestMouse]::SetCursorPos([Math]::Round($x+(${dx})*$i/12),[Math]::Round($y+(${dy})*$i/12)) | Out-Null
  Start-Sleep -Milliseconds 18
}
[TestMouse]::mouse_event(4,0,0,0,[UIntPtr]::Zero)`)
}

async function activateEdge(title) {
  const { stdout } = await powershell(`$deadline = (Get-Date).AddSeconds(5); do { $window = Get-Process msedge -ErrorAction SilentlyContinue | Where-Object { $_.MainWindowTitle -like '*${title}*' } | Select-Object -First 1; if ($window -and (New-Object -ComObject WScript.Shell).AppActivate($window.Id)) { $window.MainWindowHandle.ToInt64(); exit 0 }; Start-Sleep -Milliseconds 100 } until ((Get-Date) -ge $deadline); exit 1`)
  return stdout.trim()
}

function readingPdf() {
  const text = 'BT /F1 30 Tf 46 155 Td (Practice makes perfect.) Tj ET\n'
  const objects = [
    '<< /Type /Catalog /Pages 2 0 R >>', '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 480 250] /Resources << /Font << /F1 4 0 R >> >> /Contents 5 0 R >>',
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>', `<< /Length ${text.length} >>\nstream\n${text}endstream`,
  ]
  let pdf = '%PDF-1.4\n'
  const offsets = []
  for (const [index, object] of objects.entries()) {
    offsets.push(pdf.length)
    pdf += `${index + 1} 0 obj\n${object}\nendobj\n`
  }
  return `${pdf}xref\n0 6\n0000000000 65535 f \n${offsets.map((offset) => `${String(offset).padStart(10, '0')} 00000 n \n`).join('')}trailer\n<< /Size 6 /Root 1 0 R >>\nstartxref\n${pdf.length}\n%%EOF\n`
}

async function run() {
  const root = resolve(__dirname, '..')
  const { version } = require(join(root, 'package.json'))
  const [major, minor, patch] = version.split('.').map(Number)
  const nextVersion = `${major}.${minor}.${patch + 1}`
  const releaseDir = process.env.SCREENSHOT_AI_PACKAGED_DIR ?? join(root, 'release')
  const appRoot = process.argv.includes('--packaged') ? resolve(releaseDir, 'win-unpacked', 'resources', 'app.asar') : root
  const tempRoot = resolve(tmpdir())
  const profile = await mkdtemp(join(tempRoot, 'screenshot-ai-smoke-'))
  const entry = join(profile, 'start.cjs')
  const fakeKey = 'synthetic-desktop-test-key'
  let application
  let browser

  try {
    await writeFile(join(profile, 'settings.json'), JSON.stringify({ shortcut: 'Ctrl+Alt+K', mode: 'translate', theme: 'dark' }))
    await writeFile(entry, `
      const { app, Menu } = require('electron')
      const originalBuildMenu = Menu.buildFromTemplate.bind(Menu)
      Menu.buildFromTemplate = (items) => {
        const openChat = items.find((item) => item.label === '打开对话')
        if (openChat) globalThis.openChatFromTray = openChat.click
        return originalBuildMenu(items)
      }
      app.setPath('userData', ${JSON.stringify(profile)})
      app.setAppPath(${JSON.stringify(appRoot)})
      const { version } = require(${JSON.stringify(join(root, 'package.json'))})
      app.getVersion = () => version
      require(${JSON.stringify(join(appRoot, 'out', 'main', 'index.js'))})
    `)
    application = await electron.launch({ executablePath: require('electron'), args: [entry], timeout: 20_000 })
    let chat
    for (let attempt = 0; attempt < 200 && !chat; attempt++) {
      chat = application.windows().find((page) => page.url().endsWith('#chat'))
      if (!chat) await new Promise((ready) => setTimeout(ready, 50))
    }
    assert.ok(chat, 'A profile without an API key opens the Q&A window on startup')
    await chat.getByRole('button', { name: '截图提问', exact: true }).waitFor()
    await chat.getByRole('button', { name: '配置 API Key 后即可使用' }).waitFor()
    assert.equal(application.windows().some((page) => page.url().endsWith('#settings')), false)
    const settingsButton = chat.getByRole('button', { name: '打开设置', exact: true })
    assert.equal(await settingsButton.locator('svg.lucide-settings').count(), 1)
    const settingsOpened = application.waitForEvent('window', { predicate: (page) => page.url().endsWith('#settings'), timeout: 12_000 })
    await settingsButton.click()
    const settings = await settingsOpened
    await settings.getByRole('heading', { name: '设置' }).waitFor()
    assert.equal(await settings.getByText('联网搜索', { exact: true }).count(), 0)
    console.log('PASS startup opens Q&A without credentials, and the settings gear opens settings')
    const translationSwitch = settings.getByRole('switch', { name: '划词翻译' })
    await settings.getByRole('button', { name: '截图提问', exact: true }).waitFor()
    assert.equal(await translationSwitch.getAttribute('aria-checked'), 'true')
    assert.equal(await settings.getByRole('button', { name: '截图提问', exact: true }).getAttribute('aria-pressed'), 'true')
    assert.equal(await application.evaluate(({ globalShortcut }) => globalShortcut.isRegistered('Ctrl+Alt+K')), true)
    await translationSwitch.click()
    await settings.getByRole('switch', { name: '划词翻译', checked: false }).waitFor()
    assert.equal(JSON.parse(await readFile(join(profile, 'settings.json'), 'utf8')).translationEnabled, false)
    console.log('PASS legacy translation mode migrates to an independent switch with capture available')
    assert.equal(await settings.getByRole('button', { name: '蓝莓奶油' }).getAttribute('aria-pressed'), 'true')
    assert.equal(await settings.getByRole('button', { name: '保存设置' }).count(), 0)
    await settings.getByRole('button', { name: '最大化' }).click()
    await settings.getByRole('button', { name: '还原窗口' }).click()
    await settings.getByRole('button', { name: '最大化' }).waitFor()
    const settingsScroll = settings.locator('.settings-scroll')
    const settingsLayout = () => settingsScroll.evaluate((scroller) => ({
      scrollTop: scroller.scrollTop,
      scrollHeight: scroller.scrollHeight,
      clientWidth: scroller.clientWidth,
      bounds: Array.from(scroller.querySelectorAll('h1, .settings-section, .theme-control'),
        (element) => element.getBoundingClientRect().toJSON()),
    }))
    const themeOptions = [
      { name: '蓝莓奶油', theme: 'glacier', accent: '#3564bf' },
      { name: '薄荷晨雾', theme: 'mint', accent: '#2f8070' },
      { name: '夏日汽水', theme: 'lilac', accent: '#08777b' },
      { name: '云雾白', theme: 'cloud', accent: '#40464f' },
    ]
    const selectTheme = async ({ name, theme, accent }) => {
      await settings.getByRole('button', { name, exact: true }).click()
      await settings.getByRole('button', { name, exact: true, pressed: true }).waitFor()
      await settings.waitForFunction(({ theme, accent }) => document.documentElement.dataset.theme === theme &&
        getComputedStyle(document.documentElement).getPropertyValue('--accent').trim() === accent, { theme, accent })
      assert.equal(JSON.parse(await readFile(join(profile, 'settings.json'), 'utf8')).theme, theme)
    }
    const standardLayout = await settingsLayout()
    for (const option of themeOptions.slice(1)) {
      await selectTheme(option)
      assert.deepEqual(await settingsLayout(), standardLayout, `Settings shifted under the ${option.theme} theme`)
    }
    const settingsBrowserWindow = await application.browserWindow(settings)
    const settingsSize = await settingsBrowserWindow.evaluate((window) => window.getSize())
    const [narrowWidth, narrowHeight] = [Math.min(settingsSize[0], 480), Math.min(settingsSize[1], 540)]
    await settingsBrowserWindow.evaluate((window, dimensions) => window.setSize(...dimensions), [narrowWidth, narrowHeight])
    await settings.waitForFunction(({ width, height }) => innerWidth <= width && innerHeight <= height,
      { width: narrowWidth, height: narrowHeight })
    await settingsScroll.evaluate((scroller) => { scroller.scrollTop = 60 })
    const narrowLayout = await settingsLayout()
    assert.ok(narrowLayout.scrollTop > 0)
    for (const option of themeOptions) {
      await selectTheme(option)
      assert.deepEqual(await settingsLayout(), narrowLayout, `Scrolled settings shifted under the ${option.theme} theme`)
    }
    await settingsBrowserWindow.evaluate((window, dimensions) => window.setSize(...dimensions), settingsSize)
    await settingsScroll.evaluate((scroller) => { scroller.scrollTop = 0 })
    console.log('PASS settings positions and scroll offset stay fixed when changing themes at both window sizes')
    await settings.getByRole('button', { name: '测试模型' }).click()
    await settings.getByText('请先填写 API Key。', { exact: true }).waitFor()
    await settings.getByLabel('API Key', { exact: true }).fill(fakeKey)
    await settings.getByRole('button', { name: '查看输入的密钥' }).click()
    assert.equal(await settings.getByLabel('API Key', { exact: true }).getAttribute('type'), 'text')
    await settings.getByText('模型配置已生效', { exact: true }).waitFor()
    await settings.getByLabel('模型名称').focus()
    await settings.locator('#api-key[type=password]').waitFor()
    assert.equal(await settings.getByLabel('API Key', { exact: true }).getAttribute('type'), 'password')
    const stored = await readFile(join(profile, 'settings.json'), 'utf8')
    assert.ok(JSON.parse(stored).encryptedKey)
    assert.ok(!stored.includes(fakeKey))
    await application.evaluate(() => {
      globalThis.modelTests = []
      globalThis.fetch = async (url, options) => {
        globalThis.modelTests.push({ url: String(url), body: JSON.parse(options.body) })
        if (globalThis.modelTests.length === 2) return new Response('{"error":{"message":"synthetic unauthorized response"}}', {
          status: 401, headers: { 'content-type': 'application/json' },
        })
        return new Response('data: {"type":"response.output_text.delta","delta":"蓝色"}\n\ndata: {"type":"response.completed"}\n\n', {
          headers: { 'content-type': 'text/event-stream' },
        })
      }
    })
    await settings.getByRole('button', { name: '测试模型' }).click()
    await settings.getByText('测试成功，模型已返回图像问答结果。', { exact: true }).waitFor()
    const [modelTest] = await application.evaluate(() => globalThis.modelTests)
    assert.equal(modelTest.url, 'https://api.openai.com/v1/responses')
    assert.equal(modelTest.body.model, 'gpt-5-mini')
    assert.equal(modelTest.body.store, false)
    assert.equal(modelTest.body.tools, undefined)
    assert.equal(modelTest.body.input[0].content[0].type, 'input_image')
    assert.ok(modelTest.body.input[0].content[0].image_url.startsWith('data:image/png;base64,'))
    await settings.getByRole('button', { name: '测试模型' }).click()
    await settings.getByText('API Key 无效，请在设置中更新。', { exact: true }).waitFor()
    console.log('PASS instant persisted themes, automatic encrypted credentials, and model image test success and failure')

    await application.evaluate(({ shell }) => {
      globalThis.latestTag = 'v0.1.9'
      globalThis.fetch = async () => {
        if (!globalThis.latestTag) throw new Error('Simulated offline connection')
        const version = globalThis.latestTag.slice(1)
        const name = `Screenshot-AI-${version}-x64-Setup.exe`
        return Response.json({ tag_name: globalThis.latestTag,
          assets: [{ name, digest: `sha256:${'1'.repeat(64)}`, size: 1024,
            browser_download_url: `https://github.com/xiaoafei2673/Screenshot-AI/releases/download/${globalThis.latestTag}/${name}` }] })
      }
      shell.openExternal = async (url) => { globalThis.openedUpdate = url }
    })
    await settings.getByText(`当前版本 v${version}`, { exact: true }).waitFor()
    const updateButton = settings.getByRole('button', { name: '检查更新', exact: true })
    await updateButton.click()
    await settings.getByText('当前已是最新版本。', { exact: true }).waitFor()
    await application.evaluate((_electron, tag) => { globalThis.latestTag = tag }, `v${nextVersion}`)
    await updateButton.click()
    await settings.getByText(`发现新版本 v${nextVersion}`, { exact: true }).waitFor()
    await settings.getByRole('button', { name: '下载安装包' }).click()
    assert.equal(await application.evaluate(async () => {
      for (let attempt = 0; !globalThis.openedUpdate && attempt < 60; attempt++) await new Promise((ready) => setTimeout(ready, 50))
      return globalThis.openedUpdate
    }),
      `https://github.com/xiaoafei2673/Screenshot-AI/releases/download/v${nextVersion}/Screenshot-AI-${nextVersion}-x64-Setup.exe`)
    await application.evaluate(() => { globalThis.latestTag = undefined })
    await updateButton.click()
    await settings.getByText('无法检查更新，请检查网络后重试。', { exact: true }).waitFor()
    console.log('PASS updates show current, available download, and network failure states')

    async function setMode(label, mode) {
      await (await application.browserWindow(settings)).evaluate((window) => window.show())
      const button = settings.getByRole('button', { name: label, exact: true })
      await button.click()
      await settings.locator('button[aria-pressed="true"]').filter({ hasText: label }).waitFor()
      assert.equal(JSON.parse(await readFile(join(profile, 'settings.json'), 'utf8')).mode, mode)
    }
    const modelInput = settings.getByLabel('模型名称')
    const savedModel = await modelInput.inputValue()
    await setMode('学习模式', 'study')
    await modelInput.fill('')
    await setMode('截图提问', 'normal')
    assert.equal(await modelInput.inputValue(), '')
    assert.equal(JSON.parse(await readFile(join(profile, 'settings.json'), 'utf8')).model, savedModel)
    await modelInput.fill(savedModel)
    console.log('PASS switching from study to normal takes effect immediately without saving other changes')
    assert.equal(await settings.getByRole('button', { name: '框选截图', exact: true }).count(), 0)
    for (const [label, count] of [['截图模式', 1], ['界面外观', 3]]) {
      const inactiveButtons = settings.getByRole('group', { name: label }).locator('button[aria-pressed="false"]')
      assert.equal(await inactiveButtons.count(), count)
      assert.deepEqual(await inactiveButtons.evaluateAll((buttons) => buttons.map((button) => getComputedStyle(button).boxShadow)), Array(count).fill('none'))
    }

    await application.evaluate(() => {
      globalThis.smokeRequests = []
      globalThis.fetch = async (_url, options) => {
        const requests = globalThis.smokeRequests
        requests.push(JSON.parse(options.body))
        if (requests.length === 1) return new Response('{"error":{"message":"synthetic failure"}}', {
          status: 503, headers: { 'content-type': 'application/json' },
        })
        if (requests.length === 4) return new Promise((_, reject) => {
          if (options.signal.aborted) { reject(options.signal.reason); return }
          options.signal.addEventListener('abort', () => reject(options.signal.reason), { once: true })
        })
        const isText = requests.at(-1).input[0].content[0].type === 'input_text'
        const last = requests.at(-1).input.at(-1).content
        const isStudy = Array.isArray(last) && last.at(-1).text?.startsWith('请讲解屏幕里的')
        const encodeEvents = (events) => events.map((event) => `data: ${JSON.stringify(event)}\n\n`).join('')
        const headers = { 'content-type': 'text/event-stream' }
        if (Array.isArray(last) && last.at(-1).text === '单独的问题') {
          const url = 'https://example.org/releases'
          const text = `这是参考结果，见 [发布记录](${url})。\n\n\`\`\`js\nconst x = 1\n\`\`\``
          const citation = { type: 'url_citation', url, title: '版本发布页' }
          const output = [{ type: 'message', content: [{ type: 'output_text', text, annotations: [citation] }] }]
          const encoder = new TextEncoder()
          return new Response(new ReadableStream({ start(controller) {
            controller.enqueue(encoder.encode(encodeEvents([{ type: 'response.web_search_call.searching', item_id: 'ws_test' }])))
            globalThis.finishWebSearch = () => {
              controller.enqueue(encoder.encode(encodeEvents([
                { type: 'response.web_search_call.completed', item_id: 'ws_test' },
                { type: 'response.output_text.delta', delta: text },
                { type: 'response.completed', response: { output } },
              ])))
              controller.close()
            }
          } }), { headers })
        }
        const events = isText ? [
          { type: 'response.output_text.delta', delta: '熟能生巧。' }, { type: 'response.completed' },
        ] : [
          { type: 'response.output_text.delta', delta: isStudy ? '学习模式讲解 $x^2$。\n\n' : '这是一个公式 $x^2$。\n\n' },
          { type: 'response.output_text.delta', delta: '```js\nconst x = 1\n```' },
          { type: 'response.completed' },
        ]
        return new Response(encodeEvents(events), { headers })
      }
    })

    async function openCapture(trigger) {
      await trigger()
      for (let attempt = 0; attempt < 180; attempt++) {
        const visible = await application.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().some((window) =>
          window.webContents.getURL().endsWith('#capture') && window.isVisible()))
        const overlay = visible && application.windows().find((page) => page.url().endsWith('#capture'))
        if (overlay) {
          await overlay.waitForFunction(() => document.querySelector('.screen-image')?.naturalWidth > 0)
          return overlay
        }
        await new Promise((ready) => setTimeout(ready, 50))
      }
      throw new Error('Screenshot overlay is not visible')
    }

    async function sendShortcut() {
      await powershell("Add-Type -AssemblyName System.Windows.Forms; [System.Windows.Forms.SendKeys]::SendWait('^%k')")
    }

    const cancelled = await openCapture(sendShortcut)
    await cancelled.keyboard.press('Escape')
    await cancelled.locator('.screen-image').waitFor({ state: 'detached' })
    assert.equal(await application.evaluate(() => globalThis.smokeRequests.length), 0)
    console.log('PASS capture cancellation before sending')

    const overlay = await openCapture(sendShortcut)
    assert.equal(overlay, cancelled)
    const size = await overlay.evaluate(() => ({
      width: document.querySelector('.screen-image').naturalWidth,
      height: document.querySelector('.screen-image').naturalHeight,
      viewportWidth: window.innerWidth,
      viewportHeight: window.innerHeight,
    }))
    await overlay.mouse.move(140, 150)
    await overlay.mouse.down()
    await overlay.mouse.move(360, 270, { steps: 5 })
    await overlay.mouse.up()
    const expectedWidth = Math.ceil(360 * size.width / size.viewportWidth) - Math.floor(140 * size.width / size.viewportWidth)
    const expectedHeight = Math.ceil(270 * size.height / size.viewportHeight) - Math.floor(150 * size.height / size.viewportHeight)
    await chat.getByRole('button', { name: '查看截图' }).click()
    await chat.getByText(`${expectedWidth} × ${expectedHeight} 像素`).waitFor()
    await chat.getByRole('button', { name: '关闭预览' }).click()
    await overlay.locator('.screen-image').waitFor({ state: 'detached' })
    assert.equal(await application.evaluate(() => globalThis.smokeRequests.length), 0)
    console.log('PASS global shortcut, real desktop capture, exact crop and float preview')

    const draftBeforeSwitch = chat.getByRole('textbox', { name: '输入你的问题' })
    await draftBeforeSwitch.fill('切换时保留的草稿')
    const openSettings = chat.getByRole('button', { name: '打开设置', exact: true })
    await openSettings.hover()
    assert.equal(await openSettings.evaluate((button) => getComputedStyle(button).backgroundColor), 'rgba(0, 0, 0, 0)')
    await openSettings.click()
    const nativeSettingsWindow = await application.browserWindow(settings)
    const returnedWindow = await application.browserWindow(chat)
    async function waitVisible(nativeWindow) {
      return nativeWindow.evaluate(async (window) => {
        for (let attempt = 0; !window.isVisible() && attempt < 60; attempt++) await new Promise((ready) => setTimeout(ready, 50))
        return window.isVisible()
      })
    }
    assert.equal(await waitVisible(nativeSettingsWindow), true)
    await settings.getByRole('button', { name: '返回问答', exact: true }).click()
    assert.equal(await waitVisible(returnedWindow), true)
    await chat.getByRole('button', { name: '查看截图' }).waitFor()
    assert.equal(await draftBeforeSwitch.inputValue(), '切换时保留的草稿')
    await draftBeforeSwitch.fill('')
    console.log('PASS title buttons switch between settings and the original conversation, preserving the draft')

    await chat.getByRole('button', { name: '解释这张图' }).click()
    await chat.getByText('模型服务请求失败，请稍后重试。').waitFor()
    await chat.getByRole('button', { name: '重试' }).click()
    await chat.locator('.katex').first().waitFor()
    await chat.locator('pre code').first().waitFor()
    await chat.getByRole('button', { name: '停止生成' }).waitFor({ state: 'hidden' })
    assert.equal(await chat.locator('.question-with-image').getByText('请解释这张图。').count(), 1)
    const input = chat.getByRole('textbox', { name: '输入你的问题' })
    await input.fill('为什么？')
    await input.press('Enter')
    await chat.locator('pre code').nth(1).waitFor()
    await chat.getByRole('button', { name: '停止生成' }).waitFor({ state: 'hidden' })
    assert.equal(await chat.locator('.question-with-image').count(), 1)
    const requests = await application.evaluate(() => globalThis.smokeRequests)
    assert.ok(requests[0].input[0].content[0].image_url.startsWith('data:image/png;base64,'))
    assert.deepEqual(requests[0], requests[1])
    assert.equal(requests[2].input[0].content[0].image_url, requests[0].input[0].content[0].image_url)
    assert.equal(requests[2].input[1].role, 'assistant')
    assert.equal(requests[2].input[2].content, '为什么？')
    console.log('PASS simulated provider, streaming, Markdown, math, retry and image follow-up')

    await input.fill('停止这次生成')
    await input.press('Enter')
    await chat.getByRole('button', { name: '停止生成' }).click()
    await chat.getByText('已停止生成。').waitFor()

    async function cropAgain(trigger) {
      const next = await openCapture(trigger)
      await next.mouse.move(180, 200)
      await next.mouse.down()
      await next.mouse.move(310, 290, { steps: 5 })
      await next.mouse.up()
      await next.locator('.screen-image').waitFor({ state: 'detached' })
    }

    await cropAgain(sendShortcut)
    await chat.getByRole('button', { name: '移除第 1 张截图' }).waitFor()
    assert.equal(await chat.locator('.question-with-image').count(), 2)
    assert.equal(await application.evaluate(() => globalThis.smokeRequests.length), 4)
    await input.fill('对比这两张图')
    await input.press('Enter')
    await chat.locator('pre code').nth(2).waitFor()
    await chat.getByRole('button', { name: '停止生成' }).waitFor({ state: 'hidden' })
    const comparison = await application.evaluate(() => globalThis.smokeRequests[4].input)
    assert.equal(comparison[0].content[0].image_url, requests[0].input[0].content[0].image_url)
    assert.equal(comparison[2].content, '为什么？')
    assert.equal(comparison[4].content[0].type, 'input_image')
    assert.notEqual(comparison[4].content[0].image_url, comparison[0].content[0].image_url)
    assert.equal(comparison[4].content[1].text, '对比这两张图')
    console.log('PASS repeated screenshot stays in the same conversation and keeps both images in order')

    await chat.getByRole('button', { name: '新对话' }).click()
    await chat.getByRole('button', { name: '截图提问', exact: true }).waitFor()
    assert.ok(await input.isEnabled())
    assert.equal(await chat.locator('.turn').count(), 0)

    const emptyCapture = chat.getByRole('button', { name: '截图提问', exact: true })
    assert.equal(await chat.locator('kbd.composer-shortcut').textContent(), '/')
    await input.fill('定位时保留草稿')
    await input.blur()
    assert.equal(await chat.evaluate(() => document.activeElement === document.body), true)
    await chat.keyboard.press('/')
    assert.equal(await input.evaluate((element) => element === document.activeElement), true)
    assert.equal(await input.inputValue(), '定位时保留草稿')
    await input.fill('')

    await emptyCapture.focus()
    await chat.keyboard.press('Control+l')
    assert.equal(await emptyCapture.evaluate((element) => element === document.activeElement), true)
    await emptyCapture.dispatchEvent('keydown', { key: '、', code: 'Slash', bubbles: true, cancelable: true })
    assert.equal(await input.evaluate((element) => element === document.activeElement), true)
    await emptyCapture.focus()
    await emptyCapture.dispatchEvent('keydown', { key: 'Process', code: 'Slash', keyCode: 229, bubbles: true, cancelable: true })
    assert.equal(await input.evaluate((element) => element === document.activeElement), true)
    await emptyCapture.focus()
    await chat.keyboard.press('/')
    assert.equal(await input.evaluate((element) => element === document.activeElement), true)
    assert.equal(await input.inputValue(), '')
    await chat.keyboard.press('/')
    assert.equal(await input.inputValue(), '/')
    const consumedChinesePunctuation = await input.evaluate((element) => !element.dispatchEvent(new KeyboardEvent('keydown', {
      key: '、', code: 'Slash', bubbles: true, cancelable: true,
    })))
    assert.equal(consumedChinesePunctuation, false)
    await chat.getByRole('button', { name: '历史对话', exact: true }).click()
    const shortcutSearch = chat.getByRole('textbox', { name: '搜索对话' })
    await shortcutSearch.press('/')
    assert.equal(await shortcutSearch.inputValue(), '/')
    await chat.getByRole('button', { name: '关闭历史对话' }).focus()
    await chat.keyboard.press('/')
    await shortcutSearch.waitFor({ state: 'detached' })
    assert.equal(await input.evaluate((element) => element === document.activeElement), true)
    assert.equal(await input.inputValue(), '/')
    console.log('PASS Slash with page focus reaches the composer and preserves draft and editable-field punctuation')

    await chat.getByRole('button', { name: '历史对话', exact: true }).click()
    await shortcutSearch.waitFor({ state: 'visible' })
    await chat.keyboard.press('Escape')
    await shortcutSearch.waitFor({ state: 'detached' })
    const nativeChat = await application.browserWindow(chat)
    assert.equal(await nativeChat.evaluate((window) => window.isVisible()), true)
    await input.press('Escape')
    assert.equal(await nativeChat.evaluate(async (window) => {
      for (let attempt = 0; window.isVisible() && attempt < 60; attempt++) {
        await new Promise((ready) => setTimeout(ready, 50))
      }
      return window.isVisible()
    }), false)
    assert.equal(chat.isClosed(), false)
    await application.evaluate(() => globalThis.openChatFromTray())
    assert.equal(await input.inputValue(), '/')
    console.log('PASS Escape closes history first, then hides the window without losing the draft')

    await input.fill('不用截图的第一问')
    await chat.getByRole('button', { name: '发送问题' }).click()
    await chat.locator('.assistant-answer pre code').waitFor()
    await chat.getByRole('button', { name: '停止生成' }).waitFor({ state: 'hidden' })
    assert.deepEqual(await application.evaluate(() => globalThis.smokeRequests[5].input), [
      { role: 'user', content: '不用截图的第一问' },
    ])
    assert.equal(await chat.getByRole('button', { name: '查看截图' }).count(), 0)
    console.log('PASS new conversations accept text without taking a screenshot')

    await chat.getByRole('button', { name: '历史对话', exact: true }).click()
    const removeTextChat = chat.getByRole('button', { name: '删除对话「不用截图的第一问」' })
    const deleteConfirmation = chat.getByRole('dialog', { name: '删除这条对话？' })
    const cancelDelete = deleteConfirmation.getByRole('button', { name: '取消', exact: true })
    await removeTextChat.click()
    await deleteConfirmation.waitFor()
    assert.equal(await cancelDelete.evaluate((button) => document.activeElement === button), true)
    await cancelDelete.press('Enter')
    await deleteConfirmation.waitFor({ state: 'hidden' })
    await removeTextChat.waitFor({ state: 'visible' })
    await removeTextChat.click()
    await cancelDelete.press('Escape')
    await deleteConfirmation.waitFor({ state: 'hidden' })
    await removeTextChat.waitFor({ state: 'visible' })
    await removeTextChat.click()
    await deleteConfirmation.getByRole('button', { name: '删除对话', exact: true }).click()
    await deleteConfirmation.waitFor({ state: 'hidden' })
    await removeTextChat.waitFor({ state: 'detached' })
    await chat.getByRole('button', { name: '关闭历史对话' }).click()
    await chat.getByRole('button', { name: '截图提问', exact: true }).waitFor()
    assert.equal(await chat.locator('.turn').count(), 0)
    console.log('PASS deleting the active conversation requires confirmation and opens a blank chat')

    await cropAgain(() => chat.getByRole('button', { name: '添加截图', exact: true }).click())
    await input.fill('单独的问题')
    await input.press('Enter')
    await chat.getByText('正在搜索网页…', { exact: true }).waitFor()
    await application.evaluate(() => globalThis.finishWebSearch())
    await chat.locator('pre code').first().waitFor()
    await chat.getByRole('button', { name: '停止生成' }).waitFor({ state: 'hidden' })
    const searchRequest = await application.evaluate(() => globalThis.smokeRequests[6])
    assert.equal(searchRequest.input.length, 1)
    assert.deepEqual(searchRequest.tools, [{ type: 'web_search' }])
    assert.equal(searchRequest.tool_choice, 'auto')
    await chat.getByRole('link', { name: '发布记录', exact: true }).click()
    assert.equal(await application.evaluate(() => globalThis.openedUpdate), 'https://example.org/releases')
    await chat.getByRole('link', { name: '版本发布页', exact: true }).waitFor()
    assert.equal(await chat.evaluate(async () => (await window.desktop.openSource('file:///C:/test.txt')).ok), false)
    assert.equal(await chat.evaluate(async () => (await window.desktop.openSource('https://example.org/not-cited')).ok), false)
    console.log('PASS optional web search, progress, and cited links opening through the desktop shell')

    await chat.getByRole('button', { name: '历史对话', exact: true }).click()
    const historySearch = chat.getByRole('textbox', { name: '搜索对话' })
    await chat.locator('.history-item').filter({ hasText: '单独的问题' }).waitFor()
    await historySearch.fill('公式')
    assert.equal(await chat.locator('.history-item').filter({ hasText: '单独的问题' }).count(), 0)
    await chat.locator('.history-item').filter({ hasText: '这是一个公式' }).click()
    await chat.getByText('对比这两张图', { exact: true }).waitFor()
    assert.equal(await chat.getByRole('button', { name: '查看截图' }).count(), 2)
    await chat.getByRole('button', { name: '新对话' }).click()
    await chat.getByRole('button', { name: '截图提问', exact: true }).waitFor()
    await chat.getByRole('button', { name: '关闭问答' }).click().catch((error) => { if (!chat.isClosed()) throw error })
    console.log('PASS stopping, manual new chat, local history search and reopening a conversation')

    if (process.argv.includes('--reading')) {
      await setMode('学习模式', 'study')
      await translationSwitch.click()
      await settings.getByRole('switch', { name: '划词翻译', checked: true }).waitFor()
      assert.equal(await application.evaluate(({ globalShortcut }) => globalShortcut.isRegistered('Ctrl+Alt+K')), true)
      await sendShortcut()
      let study
      for (let attempt = 0; !study && attempt < 180; attempt++) {
        study = application.windows().find((win) => win.url().endsWith('#chat'))
        if (!study) await new Promise((ready) => setTimeout(ready, 50))
      }
      assert.ok(study, 'Study opens the chat even when the translation helper is starting')
      await study.getByText('请讲解屏幕里的题目或学习内容。先给出思路，再逐步解释。', { exact: true }).waitFor()
      await study.locator('.katex').first().waitFor()
      const studyData = await application.evaluate(({ BrowserWindow }) => ({
        request: globalThis.smokeRequests.at(-1),
        overlayVisible: BrowserWindow.getAllWindows().some((window) => window.webContents.getURL().endsWith('#capture') && window.isVisible()),
      }))
      assert.equal(studyData.request.input[0].content[0].type, 'input_image')
      assert.equal(studyData.overlayVisible, false)
      assert.equal(await study.locator('html').getAttribute('data-theme'), 'cloud')
      await study.getByRole('button', { name: '查看截图' }).click()
      const dimensions = await study.locator('.preview-image img').evaluate((image) => [image.naturalWidth, image.naturalHeight])
      const displays = await application.evaluate(({ screen }) => screen.getAllDisplays().map(({ size, scaleFactor }) =>
        [Math.round(size.width * scaleFactor), Math.round(size.height * scaleFactor)]))
      assert.ok(displays.some(([width, height]) => width === dimensions[0] && height === dimensions[1]))
      await study.getByRole('button', { name: '关闭预览' }).click()
      await sendShortcut()
      await study.getByRole('button', { name: '查看截图' }).nth(1).waitFor()
      await study.getByRole('button', { name: '停止生成' }).waitFor({ state: 'hidden' })
      assert.equal(await application.evaluate(() => globalThis.smokeRequests.at(-1).input.filter((turn) => turn.role === 'user').length), 2)
      const studyInput = study.getByRole('textbox', { name: '输入你的问题' })
      await studyInput.fill('保留学习模式草稿')
      await studyInput.press('Escape')
      console.log('PASS study mode sends a complete display while selection translation is enabled')

      await application.evaluate(({ clipboard }) => {
        clipboard.writeText = (text) => { globalThis.copiedTranslation = text }
      })
      const origin = await application.evaluate(({ screen }) => {
        const primary = screen.getPrimaryDisplay()
        const { workArea } = screen.getAllDisplays().find(({ id }) => id !== primary.id) ?? primary
        return { x: workArea.x + 80, y: workArea.y + 80 }
      })
      browser = await chromium.launch({ channel: 'msedge', headless: false, args: [`--window-position=${origin.x},${origin.y}`, '--window-size=1120,750'] })
      const page = await browser.newPage({ viewport: null })
      await page.setContent('<title>Screenshot AI Reading Fixture</title><p id="passage" style="font:32px Arial;margin:90px 40px">Practice makes perfect.</p><p>This separate paragraph is not selected.</p>')
      await page.bringToFront()
      let readerHandle = await activateEdge('Screenshot AI Reading Fixture')

      async function dragText(left, right, y, htmlPage = true) {
        const position = await page.evaluate(() => ({
          x: screenX + (outerWidth - innerWidth) / 2,
          y: screenY + outerHeight - innerHeight - (outerWidth - innerWidth) / 2,
          scale: devicePixelRatio,
        }))
        const desktopPoint = (x, yOffset) => ({ x: Math.round((position.x + x) * position.scale), y: Math.round((position.y + yOffset) * position.scale) })
        if (htmlPage) {
          const probeX = left + 12
          const probeY = y + 8
          await page.evaluate(() => {
            window.fixturePointer = null
            window.addEventListener('mousemove', (event) => { window.fixturePointer = { x: event.clientX, y: event.clientY } }, { once: true })
          })
          await moveMouse(desktopPoint(probeX, probeY), undefined, readerHandle, true)
          const actual = await page.evaluate(() => window.fixturePointer)
          if (actual) {
            position.x += probeX - actual.x
            position.y += probeY - actual.y
          }
        }
        await moveMouse(desktopPoint(left, y), desktopPoint(right, y), readerHandle)
      }

      async function clickTranslationHint() {
        let handle
        for (let attempt = 0; attempt < 100 && !handle; attempt++) {
          handle = await application.evaluate(({ BrowserWindow }) => {
            const hint = BrowserWindow.getAllWindows().find((window) => window.webContents.getURL().endsWith('#selection') && window.isVisible())
            return hint?.getNativeWindowHandle().readBigUInt64LE().toString()
          })
          if (!handle) await new Promise((r) => setTimeout(r, 60))
        }
        assert.ok(handle, 'Translation button is visible beside the selected text')
        const hint = application.windows().find((win) => win.url().endsWith('#selection'))
        await hint.getByRole('button', { name: '翻译' }).waitFor()
        const opened = application.waitForEvent('window', { timeout: 12_000 })
        void opened.catch(() => {})
        await hint.getByRole('button', { name: '翻译' }).click()
        return opened.catch(async (error) => {
          const windows = await application.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().map((window) => ({
            view: window.webContents.getURL().split('#').at(-1), visible: window.isVisible(),
          })))
          throw new Error(`${error.message}\nWindow visibility after pressing Translate: ${JSON.stringify(windows)}`)
        })
      }

      const beforeSelection = await application.evaluate(() => globalThis.smokeRequests.length)
      const bounds = await page.locator('#passage').evaluate((element) => {
        const range = document.createRange()
        range.selectNodeContents(element)
        const { left, right, top, height } = range.getBoundingClientRect()
        return { left, right, y: top + height / 2 }
      })
      let selectedText = ''
      for (let attempt = 0; attempt < 3 && selectedText !== 'Practice makes perfect.'; attempt++) {
        if (attempt) {
          await page.evaluate(() => window.getSelection()?.removeAllRanges())
          await new Promise((ready) => setTimeout(ready, 550))
        }
        await dragText(bounds.left - 14, bounds.right + 12, bounds.y)
        selectedText = (await page.evaluate(() => String(window.getSelection()))).trim()
      }
      assert.equal(selectedText, 'Practice makes perfect.')
      assert.equal(await application.evaluate(() => globalThis.smokeRequests.length), beforeSelection)
      const translation = await clickTranslationHint()
      await translation.getByText('熟能生巧。', { exact: true }).waitFor()
      const webSource = await application.evaluate(() => globalThis.smokeRequests.at(-1).input[0].content[0].text)
      assert.equal(webSource, '选中的原文：\nPractice makes perfect.')
      await translation.getByRole('button', { name: '复制' }).click()
      assert.equal(await application.evaluate(() => globalThis.copiedTranslation), '熟能生巧。')
      await translation.getByLabel('翻译目标语言').selectOption('日语')
      await translation.getByRole('button', { name: '复制' }).waitFor()
      const followup = translation.getByRole('textbox', { name: '输入你的问题' })
      await followup.fill('这里的 makes 是什么词性？')
      await followup.press('Enter')
      await translation.getByRole('main', { name: '划词翻译' }).getByText('这里的 makes 是什么词性？', { exact: true }).waitFor()
      await translation.getByRole('button', { name: '停止生成' }).waitFor({ state: 'hidden' })
      const textRequests = await application.evaluate(() => globalThis.smokeRequests.slice(-3))
      assert.equal(textRequests.length, 3)
      for (const { input } of textRequests) {
        assert.deepEqual(input[0].content[0], { type: 'input_text', text: '选中的原文：\nPractice makes perfect.' })
        assert.ok(!JSON.stringify(input).includes('input_image'))
      }
      assert.match(textRequests[1].input[0].content[1].text, /日语/)
      assert.equal(textRequests[2].input.at(-1).content, '这里的 makes 是什么词性？')
      await translation.getByRole('button', { name: '关闭问答' }).click().catch((error) => { if (!translation.isClosed()) throw error })
      assert.equal(await studyInput.inputValue(), '保留学习模式草稿')
      assert.equal(await study.getByRole('button', { name: '查看截图' }).count(), 2)
      console.log('PASS Edge webpage translation, language change, copy and follow-up preserve the study conversation')

      const pdf = join(profile, 'ReadingFixture.pdf')
      await writeFile(pdf, readingPdf(), 'ascii')
      await page.goto(`${pathToFileURL(pdf).href}#zoom=100`)
      readerHandle = await activateEdge('ReadingFixture')
      await new Promise((r) => setTimeout(r, 1200))
      const center = await page.evaluate(() => innerWidth / 2)
      await dragText(center - 263, center + 172, 164, false)
      const pdfTranslation = await clickTranslationHint()
      await pdfTranslation.getByText('熟能生巧。', { exact: true }).waitFor()
      const pdfText = await application.evaluate(() => globalThis.smokeRequests.at(-1).input[0].content[0].text)
      assert.match(pdfText, /^选中的原文：\nPractice makes perfect\.?$/)
      console.log('PASS Edge PDF text layer, selection hint and click to translate')

      if (process.argv.includes('--live-reading')) {
        await pdfTranslation.getByRole('button', { name: '关闭问答' }).click().catch((error) => { if (!pdfTranslation.isClosed()) throw error })
        const nativeSettings = await application.browserWindow(settings)
        await nativeSettings.evaluate((window) => window.show())
        await settings.getByRole('button', { name: '移除已保存的 Key' }).click()
        await settings.getByRole('button', { name: '移除已保存的 Key' }).waitFor({ state: 'hidden' })
        assert.equal(JSON.parse(await readFile(join(profile, 'settings.json'), 'utf8')).encryptedKey, undefined)
        await nativeSettings.evaluate((window) => window.hide())
        await page.goto('https://huggingface.co/', { waitUntil: 'domcontentloaded' })
        const phrase = 'The AI community'
        const heading = page.getByRole('heading', { name: /The AI community building the future/i })
        await heading.scrollIntoViewIfNeeded()
        await page.evaluate(() => { document.title = 'Screenshot AI Live Reading Fixture' })
        readerHandle = await activateEdge('Screenshot AI Live Reading Fixture')
        const wordBounds = await heading.evaluate((element, text) => {
          const walker = document.createTreeWalker(element, NodeFilter.SHOW_TEXT)
          for (let node = walker.nextNode(); node; node = walker.nextNode()) {
            const start = node.textContent.indexOf(text)
            if (start < 0) continue
            const range = document.createRange()
            range.setStart(node, start)
            range.setEnd(node, start + text.length)
            const { left, right, top, height } = range.getBoundingClientRect()
            return { left, right, y: top + height / 2 }
          }
          throw new Error('Cannot locate the highlighted words on the Hugging Face homepage')
        }, phrase)
        const beforeLive = await application.evaluate(() => globalThis.smokeRequests.length)
        for (let attempt = 0; attempt < 2; attempt++) {
          readerHandle = await activateEdge('Screenshot AI Live Reading Fixture')
          await dragText(wordBounds.left - 6, wordBounds.right + 3, wordBounds.y)
          const selected = (await page.evaluate(() => String(window.getSelection()))).trim()
          assert.ok(selected.startsWith(phrase), `Unexpected selected text: ${selected}`)
          const prompt = await clickTranslationHint()
          await prompt.getByText('配置 API Key 后即可使用', { exact: true }).waitFor()
          await prompt.getByText('原文', { exact: true }).click()
          await prompt.getByText(selected, { exact: true }).waitFor()
          await prompt.getByRole('button', { name: '关闭问答' }).click().catch((error) => { if (!prompt.isClosed()) throw error })
        }
        assert.equal(await application.evaluate(() => globalThis.smokeRequests.length), beforeLive)
        console.log('PASS repeated real Hugging Face homepage selections open the translation window without an API key')
      }
    }

    await application.close()
    application = await electron.launch({ executablePath: require('electron'), args: [entry], timeout: 20_000 })
    let afterRestart
    for (let attempt = 0; attempt < 180 && !afterRestart; attempt++) {
      afterRestart = application.windows().find((win) => win.url().endsWith('#chat'))
      if (!afterRestart) await new Promise((ready) => setTimeout(ready, 50))
    }
    assert.ok(afterRestart, 'Q&A opens on startup with saved credentials')
    assert.equal(await afterRestart.locator('html').getAttribute('data-theme'), 'cloud')
    await afterRestart.getByRole('button', { name: '历史对话', exact: true }).click()
    await afterRestart.locator('.history-item').filter({ hasText: '单独的问题' }).waitFor()
    assert.equal(await afterRestart.locator('.history-item').filter({ hasText: '不用截图的第一问' }).count(), 0)
    await afterRestart.locator('.history-item').filter({ hasText: '单独的问题' }).click()
    await afterRestart.getByRole('link', { name: '版本发布页', exact: true }).waitFor()
    await afterRestart.getByRole('button', { name: '历史对话', exact: true }).click()
    await afterRestart.getByRole('textbox', { name: '搜索对话' }).fill('公式')
    await afterRestart.locator('.history-item').filter({ hasText: '这是一个公式' }).first().click()
    await afterRestart.getByText('对比这两张图', { exact: true }).waitFor()
    assert.equal(await afterRestart.getByRole('button', { name: '查看截图' }).count(), 2)
    await application.evaluate(() => {
      globalThis.fetch = async (_url, options) => {
        globalThis.resumedRequest = JSON.parse(options.body)
        return new Response('data: {"type":"response.output_text.delta","delta":"继续回答"}\n\ndata: {"type":"response.completed"}\n\n', {
          headers: { 'content-type': 'text/event-stream' },
        })
      }
    })
    const resumedInput = afterRestart.getByRole('textbox', { name: '输入你的问题' })
    await resumedInput.fill('重启后的追问')
    await resumedInput.press('Enter')
    await afterRestart.getByText('继续回答', { exact: true }).waitFor()
    const resumedRequest = await application.evaluate(() => globalThis.resumedRequest)
    assert.deepEqual(resumedRequest.input.slice(0, comparison.length), comparison)
    assert.equal(resumedRequest.input.at(-1).content, '重启后的追问')
    console.log('PASS restart restores screenshots and model context from local history')

    const project = join(profile, 'fixture-project')
    await mkdir(project)
    await writeFile(join(profile, 'outside.txt'), 'outside project')
    await writeFile(join(project, 'package.json'), JSON.stringify({ scripts: { test: 'node --test' } }))
    await writeFile(join(project, 'value.cjs'), '// project fixture\r\nmodule.exports = 1\r\n')
    await writeFile(join(project, 'value.test.cjs'), `const assert = require('node:assert/strict')\nconst test = require('node:test')\ntest('validates the changed value', () => assert.equal(require('./value.cjs'), 2))\n`)
    await application.evaluate(({ dialog }, project) => {
      globalThis.pickerOptions = []
      dialog.showOpenDialog = async (_window, options) => {
        globalThis.pickerOptions.push(options)
        return globalThis.pickerOptions.length === 1 ? { canceled: true, filePaths: [] } : { canceled: false, filePaths: [project] }
      }
      globalThis.codingRequests = []
      globalThis.fetch = async (_url, options) => {
        const request = JSON.parse(options.body)
        const index = globalThis.codingRequests.push(request)
        const call = (name, args, n) => ({ type: 'function_call', id: `fc_${index}_${n}`, call_id: `call_${index}_${n}`,
          name, arguments: JSON.stringify(args), status: 'completed' })
        const output = index === 1 ? [call('list_directory', { path: '.' }, 1), call('read_file', { path: 'value.cjs' }, 2),
          call('read_file', { path: '../outside.txt' }, 3)] : index === 2 ? [call('edit_file', {
          path: 'value.cjs', old_text: '// project fixture\nmodule.exports = 1', new_text: '// project fixture\nmodule.exports = 2',
        }, 1), call('create_file', { path: 'note.md', content: 'fixture note' }, 2)]
          : index === 3 ? [call('run_tests', { path: '.' }, 1)]
            : [{ type: 'message', id: 'msg_coding', status: 'completed', role: 'assistant',
              content: [{ type: 'output_text', text: '已修改项目，测试通过。', annotations: [] }] }]
        return Response.json({ id: `resp_${index}`, object: 'response', status: 'completed', output })
      }
    }, project)
    const chooseProject = afterRestart.getByRole('button', { name: '选择项目文件夹', exact: true })
    assert.equal(await chooseProject.locator('svg.lucide-plus').count(), 1)
    assert.equal(await chooseProject.evaluate((button) => button.previousElementSibling.textContent.trim()), '历史对话')
    await chooseProject.click()
    assert.equal((await afterRestart.evaluate(() => window.desktop.readChat())).project, undefined)
    const projectOpened = application.waitForEvent('window', { predicate: (page) => page !== afterRestart && page.url().endsWith('#chat'), timeout: 10_000 })
    await chooseProject.click()
    const coding = await projectOpened
    await coding.locator('.project-directory').waitFor()
    assert.deepEqual(await application.evaluate(() => globalThis.pickerOptions.map((options) => options.properties)), [['openDirectory'], ['openDirectory']])
    const codingInput = coding.getByRole('textbox', { name: '输入你的问题' })
    await codingInput.fill('把项目里的值改成 2，运行测试。')
    await codingInput.press('Enter')
    await coding.getByText('已修改项目，测试通过。', { exact: true }).waitFor()
    await coding.locator('.project-actions summary').click()
    await coding.getByText('npm test', { exact: false }).first().waitFor()
    assert.match(await coding.locator('.project-actions').innerText(), /退出码 0/)
    assert.equal(await readFile(join(project, 'value.cjs'), 'utf8'), '// project fixture\r\nmodule.exports = 2\r\n')
    assert.equal(await readFile(join(project, 'note.md'), 'utf8'), 'fixture note')
    const codingRequests = await application.evaluate(() => globalThis.codingRequests)
    const outputs = codingRequests[1].input.filter(({ type }) => type === 'function_call_output').map(({ output }) => JSON.parse(output))
    assert.match(outputs[1].content, /module.exports = 1/)
    assert.ok(outputs[2].error)
    assert.equal(await readFile(join(profile, 'outside.txt'), 'utf8'), 'outside project')
    await coding.getByRole('button', { name: '返回截图问答', exact: true }).click()
    await afterRestart.getByText('继续回答', { exact: true }).waitFor()
    console.log('PASS project picker placement and cancellation, local read/edit/create, real npm test, and return to screenshot chat')
  } finally {
    if (browser) await browser.close()
    if (application) await application.close()
    if (dirname(profile) === tempRoot && basename(profile).startsWith('screenshot-ai-smoke-')) {
      await rm(profile, { recursive: true, force: true, maxRetries: 4, retryDelay: 150 })
    }
  }
}

run().catch((error) => { console.error(error); process.exitCode = 1 })
