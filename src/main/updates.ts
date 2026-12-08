import { createHash } from 'node:crypto'
import { createWriteStream } from 'node:fs'
import { mkdir, mkdtemp, readdir, rmdir, unlink } from 'node:fs/promises'
import { join } from 'node:path'
import { Readable, Transform } from 'node:stream'
import { pipeline } from 'node:stream/promises'
import type { ReadableStream } from 'node:stream/web'
import type { UpdateProgress } from '../shared/contract'

const repo = 'xiaoafei2673/Screenshot-AI'
const releasesPage = `https://github.com/${repo}/releases`
const latestApi = `https://api.github.com/repos/${repo}/releases/latest`
const versionPattern = /^v?(0|[1-9]\d{0,5})\.(0|[1-9]\d{0,5})\.(0|[1-9]\d{0,5})$/
const hashPattern = /^sha256:([a-f0-9]{64})$/
const publicLookupTimeout = 15_000
const maxInstallerSize = 512 * 1024 * 1024
const assetOrigins = new Set(['https://github.com', 'https://release-assets.githubusercontent.com', 'https://objects.githubusercontent.com'])

function versionParts(version: string): number[] | undefined {
  return versionPattern.exec(version)?.slice(1).map(Number)
}

function isNewer(latest: string, current: string): boolean {
  const next = versionParts(latest)
  const previous = versionParts(current)
  if (!next || !previous) throw new Error('Invalid release version')
  for (const [index, part] of next.entries()) {
    if (part !== previous[index]) return part > previous[index]
  }
  return false
}

type Installer = { name: string; url: string; sha256: string; size?: number }
export type AvailableUpdate = { version: string; page: string; installer?: Installer }
type ReleaseAsset = { name?: unknown; browser_download_url?: unknown; digest?: unknown; size?: unknown }

async function latestRelease(): Promise<{ tag: string; assets?: unknown[] }> {
  try {
    const response = await fetch(latestApi, {
      headers: { Accept: 'application/vnd.github+json' }, signal: AbortSignal.timeout(7000), redirect: 'error',
    })
    if (response.ok) {
      const release = await response.json() as { tag_name?: unknown; assets?: unknown }
      if (typeof release.tag_name === 'string' && versionPattern.test(release.tag_name)) {
        return { tag: release.tag_name, assets: Array.isArray(release.assets) ? release.assets : undefined }
      }
    }
  } catch {
    // The public release page can still resolve the version when the API is unreachable or rate-limited.
  }
  const response = await fetch(`${releasesPage}/latest`, { redirect: 'manual', signal: AbortSignal.timeout(publicLookupTimeout) })
  const location = response.headers.get('location')
  if (response.status < 300 || response.status >= 400 || !location) throw new Error('Release lookup failed')
  const tagUrl = new URL(location, releasesPage)
  const prefix = new URL(`${releasesPage}/tag/`)
  const tag = tagUrl.pathname.slice(prefix.pathname.length)
  if (tagUrl.origin !== prefix.origin || !tagUrl.pathname.startsWith(prefix.pathname) || !versionPattern.test(tag)) {
    throw new Error('Unexpected release redirect')
  }
  return { tag }
}

async function publicAssetHash(tag: string, download: string): Promise<string | undefined> {
  try {
    const response = await fetch(`${releasesPage}/expanded_assets/${tag}`, {
      redirect: 'error', signal: AbortSignal.timeout(publicLookupTimeout),
    })
    if (!response.ok) return
    // Bind the digest to the list item that contains this installer's exact download URL.
    const href = `href="${new URL(download).pathname}"`
    const assets = (await response.text()).matchAll(/<li\b[^>]*>([\s\S]*?)<\/li>/gi)
    for (const [, item] of assets) {
      if (item.includes(href)) {
        return /<clipboard-copy\b[^>]*\bvalue="sha256:([a-f0-9]{64})"/i.exec(item)?.[1].toLowerCase()
      }
    }
  } catch {
    // The release page remains available if GitHub does not expose a digest.
  }
}

export async function checkLatestRelease(current: string): Promise<AvailableUpdate | undefined> {
  const { tag, assets } = await latestRelease()
  if (!isNewer(tag, current)) return
  const version = tag.replace(/^v/, '')
  const filename = `Screenshot-AI-${version}-x64-Setup.exe`
  const download = `${releasesPage}/download/${tag}/${filename}`
  const asset = (assets as Array<ReleaseAsset | null> | undefined)
    ?.find((item) => item?.name === filename && item.browser_download_url === download)
  const listedSize = typeof asset?.size === 'number' ? asset.size : undefined
  const apiHash = typeof asset?.digest === 'string' ? hashPattern.exec(asset.digest)?.[1] : undefined
  const sha256 = apiHash ?? await publicAssetHash(tag, download)
  const installer = sha256 && (listedSize === undefined || validSize(listedSize))
    ? { name: filename, url: download, sha256, size: listedSize } : undefined
  return { version, page: `${releasesPage}/tag/${tag}`, installer }
}

function validSize(size: number): boolean {
  return Number.isSafeInteger(size) && size > 0 && size <= maxInstallerSize
}

async function getInstaller(url: string): Promise<Response> {
  const signal = AbortSignal.timeout(20 * 60 * 1000)
  let address = new URL(url)
  for (let redirects = 0; redirects <= 3; redirects++) {
    if (!assetOrigins.has(address.origin) || address.username || address.password) break
    const response = await fetch(address, { redirect: 'manual', signal })
    const location = response.headers.get('location')
    if (response.status === 200) return response
    await response.body?.cancel()
    if (response.status < 300 || response.status >= 400 || !location) break
    address = new URL(location, address)
  }
  throw new Error('Installer download failed')
}

export async function downloadInstaller(installer: Installer, cache: string, progress: (update: UpdateProgress) => void): Promise<string> {
  await mkdir(cache, { recursive: true })
  const directory = await mkdtemp(join(cache, 'update-'))
  const path = join(directory, installer.name)
  try {
    const response = await getInstaller(installer.url)
    const contentLength = response.headers.get('content-length')
    const headerSize = contentLength === null ? undefined : Number(contentLength)
    const expectedSize = installer.size ?? headerSize
    if (!response.body || (expectedSize !== undefined && !validSize(expectedSize)) ||
        (installer.size !== undefined && headerSize !== undefined && installer.size !== headerSize)) {
      await response.body?.cancel()
      throw new Error('Invalid installer length')
    }
    const hash = createHash('sha256')
    let bytes = 0
    let lastPercent = 0
    let lastReportedBytes = 0
    const verify = new Transform({
      transform(chunk: Buffer, _encoding, done) {
        bytes += chunk.length
        if (bytes > (expectedSize ?? maxInstallerSize)) {
          done(new Error('Installer exceeds its declared size'))
          return
        }
        hash.update(chunk)
        if (expectedSize) {
          const percent = Math.min(99, Math.floor(bytes * 100 / expectedSize))
          if (percent > lastPercent) {
            lastPercent = percent
            progress({ percent })
          }
        } else if (!lastReportedBytes || bytes - lastReportedBytes >= 1024 * 1024) {
          lastReportedBytes = bytes
          progress({ receivedBytes: bytes })
        }
        done(null, chunk)
      },
    })
    progress(expectedSize === undefined ? { receivedBytes: 0 } : { percent: 0 })
    await pipeline(Readable.fromWeb(response.body as ReadableStream<Uint8Array>), verify, createWriteStream(path, { flags: 'wx' }))
    if ((expectedSize !== undefined && bytes !== expectedSize) || hash.digest('hex') !== installer.sha256) {
      throw new Error('Installer integrity check failed')
    }
    progress({ percent: 100 })
    return path
  } catch (error) {
    await discardInstaller(path, directory)
    throw error
  }
}

export async function discardInstaller(path: string, directory: string): Promise<void> {
  await unlink(path).catch(() => {})
  await rmdir(directory).catch(() => {})
}

export async function cleanUpdateCache(cache: string, current: string): Promise<void> {
  const directories = await readdir(cache, { withFileTypes: true }).catch(() => [])
  for (const entry of directories) {
    if (!entry.isDirectory() || !/^update-[a-zA-Z0-9]{6}$/.test(entry.name)) continue
    const directory = join(cache, entry.name)
    const files = await readdir(directory, { withFileTypes: true }).catch(() => [])
    for (const file of files) {
      const version = /^Screenshot-AI-([0-9.]+)-x64-Setup\.exe$/.exec(file.name)?.[1]
      if (file.isFile() && version && versionPattern.test(version) && !isNewer(version, current)) {
        await discardInstaller(join(directory, file.name), directory)
      }
    }
    await rmdir(directory).catch(() => {})
  }
}
