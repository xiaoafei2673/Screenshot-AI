import { imageBatchLimit, imageFormats } from '../shared/contract'
import type { ChatImage, Reply } from '../shared/contract'

async function readImage(file: File): Promise<ChatImage> {
  // Windows may omit the MIME type for files copied from Explorer.
  const extension = file.name.split('.').pop()?.toLowerCase()
  const type = file.type || `image/${extension === 'jpg' ? 'jpeg' : extension}`
  if (!imageFormats.includes(type)) throw new Error('请选择 PNG、JPEG、WebP 或 GIF 图片。')
  const image = await new Promise<string>((resolve, reject) => {
    const reader = new FileReader()
    reader.onload = () => resolve(reader.result as string)
    reader.onerror = () => reject(new Error(`无法读取「${file.name}」。`))
    reader.readAsDataURL(file.type ? file : file.slice(0, file.size, type))
  })
  const preview = new Image()
  preview.src = image
  try { await preview.decode() } catch { throw new Error(`「${file.name}」不是有效的图片。请重新选择。`) }
  return { image, width: preview.naturalWidth, height: preview.naturalHeight }
}

export async function addImages(chatId: string, files: File[]): Promise<Reply> {
  if (files.reduce((bytes, file) => bytes + file.size, 0) > imageBatchLimit) {
    return { ok: false, message: '所选图片合计超过 32 MB，请减少图片或缩小尺寸。' }
  }
  const images: ChatImage[] = []
  try {
    for (const file of files) images.push(await readImage(file))
  } catch (error) {
    return { ok: false, message: error instanceof Error ? error.message : '无法读取图片。' }
  }
  return window.desktop.addImages(chatId, images)
}
