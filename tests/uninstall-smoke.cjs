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
      const { app, dialog } = require('electron')
      app.setPath('userData', ${JSON.stringify(fixture)})
      app.setAppPath(${JSON.stringify(appRoot)})
      Object.defineProperty(app, 'isPackaged', { value: true })
      Object.defineProperty(process, 'execPath', { value: ${JSON.stringify(join(fixture, 'Screenshot AI.exe'))} })
      globalThis.confirmUninstall = false
      globalThis.confirmationCount = 0
      dialog.showMessageBox = async () => {
        globalThis.confirmationCount++
        return { response: globalThis.confirmUninstall ? 1 : 0 }
      }
      require(${JSON.stringify(join(appRoot, 'out', 'main', 'index.js'))})
    `)
    application = await electron.launch({ executablePath: require('electron'), args: [entry] })
    let settings
    for (let attempt = 0; attempt < 200 && !settings; attempt++) {
      settings = application.windows().find((page) => page.url().endsWith('#settings'))
      if (!settings) await new Promise((ready) => setTimeout(ready, 50))
    }
    assert.ok(settings, 'Settings window is available')
    const action = settings.getByRole('button', { name: '卸载', exact: true })

    await action.click()
    await settings.getByText('当前运行目录没有安装包的卸载程序。请从 Windows 安装的 Screenshot AI 打开此功能。', { exact: true }).waitFor()
    assert.equal(await application.evaluate(() => globalThis.confirmationCount), 0)

    await writeFile(uninstaller, 'This fixture cannot be executed.')
    await action.click()
    const confirmationCount = await application.evaluate(async () => {
      for (let attempt = 0; attempt < 80 && globalThis.confirmationCount === 0; attempt++) {
        await new Promise((ready) => setTimeout(ready, 50))
      }
      return globalThis.confirmationCount
    })
    assert.equal(confirmationCount, 1)
    assert.equal(settings.isClosed(), false)

    await application.evaluate(() => { globalThis.confirmUninstall = true })
    await action.click()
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
    await action.click().catch((error) => { if (!settings.isClosed()) throw error })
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
