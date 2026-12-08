const { execFileSync } = require('node:child_process')
const { mkdirSync, statSync } = require('node:fs')
const { join } = require('node:path')

const root = join(__dirname, '..')
const source = join(root, 'src', 'windows', 'Selection.cs')
const out = join(root, 'out', 'windows-selection.exe')
const framework = join(process.env.SystemRoot || 'C:\\Windows', 'Microsoft.NET', 'Framework64', 'v4.0.30319')
if ((statSync(out, { throwIfNoEntry: false })?.mtimeMs ?? 0) < statSync(source).mtimeMs) {
  mkdirSync(join(root, 'out'), { recursive: true })
  execFileSync(join(framework, 'csc.exe'), [
    '/nologo', '/target:exe', '/optimize+', '/platform:x64', `/out:${out}`,
    ...['UIAutomationClient', 'UIAutomationTypes', 'WindowsBase'].map((name) => `/reference:${join(framework, 'WPF', `${name}.dll`)}`),
    '/reference:System.Windows.Forms.dll', '/reference:System.Web.Extensions.dll', source,
  ], { stdio: 'inherit', windowsHide: true })
}
