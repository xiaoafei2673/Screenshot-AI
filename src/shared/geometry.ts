import type { Rect, Selection } from './contract.ts'

export function pixelCrop(selection: Selection, width: number, height: number): Rect | undefined {
  const { viewport, area } = selection
  const values = [viewport.width, viewport.height, area.x, area.y, area.width, area.height]
  if (!values.every(Number.isFinite) || viewport.width <= 0 || viewport.height <= 0 ||
      area.width < 3 || area.height < 3) return

  const scaleX = width / viewport.width
  const scaleY = height / viewport.height
  const x = Math.max(0, Math.floor(area.x * scaleX))
  const y = Math.max(0, Math.floor(area.y * scaleY))
  const right = Math.min(width, Math.ceil((area.x + area.width) * scaleX))
  const bottom = Math.min(height, Math.ceil((area.y + area.height) * scaleY))
  if (right <= x || bottom <= y) return
  return { x, y, width: right - x, height: bottom - y }
}

export function placeChat(selection: Rect, work: Rect): Rect {
  const gap = 14
  const width = Math.min(464, work.width)
  const height = Math.min(750, work.height)
  const right = selection.x + selection.width + gap
  const left = selection.x - width - gap
  const below = selection.y + selection.height + gap
  const above = selection.y - height - gap
  const clampX = (x: number): number => Math.max(work.x, Math.min(work.x + work.width - width, x))
  const clampY = (y: number): number => Math.max(work.y, Math.min(work.y + work.height - height, y))

  if (right + width <= work.x + work.width) return { x: clampX(right), y: clampY(selection.y), width, height }
  if (left >= work.x) return { x: left, y: clampY(selection.y), width, height }
  if (below + height <= work.y + work.height) return { x: clampX(selection.x), y: clampY(below), width, height }
  if (above >= work.y) return { x: clampX(selection.x), y: above, width, height }
  const edge = selection.x + selection.width / 2 < work.x + work.width / 2 ? work.x + work.width : work.x
  return { x: clampX(edge), y: clampY(selection.y), width, height }
}
