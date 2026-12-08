import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { mkdtemp, readdir, readFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { test } from 'node:test'
import { setTimeout as delay } from 'node:timers/promises'
import { checkLatestRelease, discardInstaller, downloadInstaller } from '../src/main/updates.ts'
import type { UpdateProgress } from '../src/shared/contract.ts'

const release = 'https://github.com/xiaoafei2673/Screenshot-AI/releases'
const tag = 'v2.0.2'
const name = 'Screenshot-AI-2.0.2-x64-Setup.exe'
const url = `${release}/download/${tag}/${name}`
const payload = Buffer.from('test installer payload')
const sha256 = createHash('sha256').update(payload).digest('hex')
const asset = { name, browser_download_url: url, digest: `sha256:${sha256}`, size: payload.length }

test('accepts the official release asset and compares versions numerically', async ({ mock }) => {
  mock.method(globalThis, 'fetch', async () => Response.json({ tag_name: tag, assets: [asset] }))
  assert.deepEqual(await checkLatestRelease('2.0.1'), {
    version: '2.0.2', page: `${release}/tag/${tag}`, installer: { name, url, sha256, size: payload.length },
  })
  assert.equal(await checkLatestRelease('2.0.10'), undefined)
})

test('after API rate limiting, reads the digest for the exact installer from the public release', async ({ mock }) => {
  const timeout = AbortSignal.timeout.bind(AbortSignal)
  mock.method(AbortSignal, 'timeout', (milliseconds: number) => timeout(milliseconds / 100))
  const fetch = mock.method(globalThis, 'fetch', async (input: string, { signal }: RequestInit) => {
    if (input.startsWith('https://api.github.com/')) return new Response(null, { status: 403 })
    if (input === `${release}/latest`) return Response.redirect(`${release}/tag/${tag}`)
    assert.equal(input, `${release}/expanded_assets/${tag}`)
    await delay(65, undefined, { signal: signal ?? undefined })
    return new Response(`<ul>
      <li><a href="/example.exe">Other</a><clipboard-copy value="sha256:${'a'.repeat(64)}"></clipboard-copy></li>
      <li><a href="${new URL(url).pathname}">Installer</a><clipboard-copy value="sha256:${sha256}"></clipboard-copy></li>
    </ul>`)
  })
  assert.equal((await checkLatestRelease('2.0.1'))?.installer?.sha256, sha256)
  assert.equal(fetch.mock.callCount(), 3)
})

test('keeps the release page as a fallback when the installer digest is unavailable', async ({ mock }) => {
  mock.method(globalThis, 'fetch', async (input: string) => input.startsWith('https://api.github.com/')
    ? Response.json({ tag_name: tag, assets: [{ ...asset, digest: null }] })
    : new Response(`<li><a href="${new URL(url).pathname}">Installer</a></li>
      <li><clipboard-copy value="sha256:${sha256}"></clipboard-copy></li>`))
  assert.deepEqual(await checkLatestRelease('2.0.1'), { version: '2.0.2', page: `${release}/tag/${tag}`, installer: undefined })
})

test('writes a verified installer, reports progress and removes failed downloads', async (context) => {
  const cache = await mkdtemp(join(tmpdir(), 'screenshot-ai-update-test-'))
  context.after(() => discardInstaller(join(cache, 'placeholder'), cache))
  let headers: HeadersInit = { 'content-length': String(payload.length) }
  let body = payload
  let redirect = 'https://release-assets.githubusercontent.com/update.exe'
  const fetch = context.mock.method(globalThis, 'fetch', async (input: URL) => input.href === url
    ? Response.redirect(redirect)
    : new Response(new Uint8Array(body), { headers }))
  const installer = { name, url, size: payload.length, sha256 }
  const progress: UpdateProgress[] = []
  const path = await downloadInstaller(installer, cache, (update) => progress.push(update))
  assert.deepEqual(await readFile(path), payload)
  assert.deepEqual(progress, [{ percent: 0 }, { percent: 99 }, { percent: 100 }])
  await discardInstaller(path, dirname(path))

  headers = {}
  const unknownSizeProgress: UpdateProgress[] = []
  const unknownSizePath = await downloadInstaller({ ...installer, size: undefined }, cache, (update) => unknownSizeProgress.push(update))
  assert.deepEqual(unknownSizeProgress, [{ receivedBytes: 0 }, { receivedBytes: payload.length }, { percent: 100 }])
  await discardInstaller(unknownSizePath, dirname(unknownSizePath))
  headers = { 'content-length': String(payload.length) }

  body = Buffer.alloc(payload.length)
  await assert.rejects(downloadInstaller(installer, cache, () => {}), /integrity/)
  assert.deepEqual(await readdir(cache), [])
  body = Buffer.alloc(payload.length + 1)
  await assert.rejects(downloadInstaller(installer, cache, () => {}), /declared size/)
  assert.deepEqual(await readdir(cache), [])
  redirect = 'https://example.com/update.exe'
  const previousCalls = fetch.mock.callCount()
  await assert.rejects(downloadInstaller(installer, cache, () => {}), /download failed/)
  assert.equal(fetch.mock.callCount(), previousCalls + 1)
  assert.deepEqual(await readdir(cache), [])
})
