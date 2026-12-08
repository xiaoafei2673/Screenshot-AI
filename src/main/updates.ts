const repo = 'xiaoafei2673/Screenshot-AI'
const releasesPage = `https://github.com/${repo}/releases`
const latestApi = `https://api.github.com/repos/${repo}/releases/latest`
const versionPattern = /^v?(0|[1-9]\d{0,5})\.(0|[1-9]\d{0,5})\.(0|[1-9]\d{0,5})$/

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

export type AvailableUpdate = { version: string; page: string; installer?: string }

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
  const response = await fetch(`${releasesPage}/latest`, { redirect: 'manual', signal: AbortSignal.timeout(5000) })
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

export async function checkLatestRelease(current: string): Promise<AvailableUpdate | undefined> {
  const { tag, assets } = await latestRelease()
  if (!isNewer(tag, current)) return
  const version = tag.replace(/^v/, '')
  const filename = `Screenshot-AI-${version}-x64-Setup.exe`
  const download = `${releasesPage}/download/${tag}/${filename}`
  const installer = assets?.some((asset) => {
    const item = asset as { name?: unknown; browser_download_url?: unknown } | null
    return item?.name === filename && item.browser_download_url === download
  }) ? download : undefined
  return { version, page: `${releasesPage}/tag/${tag}`, installer }
}
