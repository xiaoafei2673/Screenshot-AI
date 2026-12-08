const assert = require('node:assert/strict')
const { execFile } = require('node:child_process')
const { mkdtemp, readFile, rm, writeFile } = require('node:fs/promises')
const { tmpdir } = require('node:os')
const { basename, dirname, join, resolve } = require('node:path')
const { promisify } = require('node:util')
const { _electron: electron } = require('playwright-core')

async function run() {
  const root = resolve(__dirname, '..')
  const appRoot = process.argv.includes('--packaged') ? join(root, 'release', 'win-unpacked', 'resources', 'app.asar') : root
  const tempRoot = resolve(tmpdir())
  const fixture = await mkdtemp(join(tempRoot, 'screenshot-ai-uninstall-'))
  const entry = join(fixture, 'start.cjs')
  const uninstaller = join(fixture, 'Uninstall Screenshot AI.exe')
  const invocation = join(fixture, 'invocation.txt')
  let application

  try {
    await writeFile(entry, `
      const { app } = require('electron')
      app.setPath('userData', ${JSON.stringify(fixture)})
      app.setAppPath(${JSON.stringify(appRoot)})
      Object.defineProperty(app, 'isPackaged', { value: true })
      Object.defineProperty(process, 'execPath', { value: ${JSON.stringify(join(fixture, 'Screenshot AI.exe'))} })
      require(${JSON.stringify(join(appRoot, 'out', 'main', 'index.js'))})
    `)
    application = await electron.launch({ executablePath: require('electron'), args: [entry] })
    let chat
    for (let attempt = 0; attempt < 200 && !chat; attempt++) {
      chat = application.windows().find((page) => page.url().endsWith('#chat'))
      if (!chat) await new Promise((ready) => setTimeout(ready, 50))
    }
    assert.ok(chat, 'Q&A window is available')
    const settingsOpened = application.waitForEvent('window', { predicate: (page) => page.url().endsWith('#settings'), timeout: 12_000 })
    await chat.getByRole('button', { name: '打开设置', exact: true }).click()
    const settings = await settingsOpened
    const action = settings.getByRole('button', { name: '卸载', exact: true })
    const confirmation = settings.getByRole('dialog', { name: '卸载 Screenshot AI？' })
    const confirm = confirmation.getByRole('button', { name: '卸载应用', exact: true })
    const cancel = confirmation.getByRole('button', { name: '取消', exact: true })

    await action.click()
    await confirmation.waitFor()
    await confirm.click()
    await settings.getByText('当前运行目录没有安装包的卸载程序。请从 Windows 安装的 Screenshot AI 打开此功能。', { exact: true }).waitFor()
    await cancel.click()

    await writeFile(uninstaller, 'This fixture cannot be executed.')
    await action.click()
    await confirmation.waitFor()
    assert.equal(await cancel.evaluate((button) => button === document.activeElement), true)
    await settings.keyboard.press('Escape')
    await confirmation.waitFor({ state: 'hidden' })
    await action.click()
    await cancel.click()
    await confirmation.waitFor({ state: 'hidden' })
    assert.equal(settings.isClosed(), false)

    await action.click()
    await confirm.click()
    await settings.getByText('无法启动 Screenshot AI 的卸载程序。', { exact: true }).waitFor()
    assert.equal(settings.isClosed(), false)

    const source = join(fixture, 'fake-uninstaller.cs')
    await writeFile(source, `using System; using System.IO;
      class Program { static void Main(string[] args) {
        File.WriteAllText(Path.Combine(AppDomain.CurrentDomain.BaseDirectory, "invocation.txt"), String.Join(" ", args));
      } }`)
    const compiler = join(process.env.SystemRoot || 'C:\\Windows', 'Microsoft.NET', 'Framework64', 'v4.0.30319', 'csc.exe')
    await promisify(execFile)(compiler, ['/nologo', '/target:winexe', `/out:${uninstaller}`, source], { windowsHide: true })
    const closed = application.waitForEvent('close', { timeout: 8000 })
    void closed.catch(() => {})
    await confirm.click().catch((error) => { if (!settings.isClosed()) throw error })
    await closed
    application = undefined

    let args
    for (let attempt = 0; attempt < 80 && args === undefined; attempt++) {
      try { args = await readFile(invocation, 'utf8') }
      catch (error) {
        if (error.code !== 'ENOENT') throw error
        await new Promise((ready) => setTimeout(ready, 50))
      }
    }
    assert.equal(args, '/APPUNINSTALLCONFIRMED')
    console.log('PASS missing installer, cancelled confirmation, launch failure, and direct uninstaller launch and app exit')
  } finally {
    if (application) await application.close()
    if (dirname(fixture) === tempRoot && basename(fixture).startsWith('screenshot-ai-uninstall-')) {
      await rm(fixture, { recursive: true, force: true, maxRetries: 4, retryDelay: 150 })
    }
  }
}

run().catch((error) => { console.error(error); process.exitCode = 1 })
