import assert from 'node:assert/strict'
import { test } from 'node:test'
import { pixelCrop, placeChat } from '../src/shared/geometry.ts'
import { shortcutFromKey } from '../src/shared/shortcut.ts'

test('crop maps selection edges independently to exact frozen-frame pixels', () => {
  const viewport = { width: 1600, height: 900 }
  assert.deepEqual(pixelCrop({ viewport, area: { x: 101, y: 59, width: 300, height: 80 } }, 2400, 1350),
    { x: 151, y: 88, width: 451, height: 121 })
  assert.deepEqual(pixelCrop({ viewport, area: { x: 1595, y: 895, width: 10, height: 10 } }, 2400, 1350),
    { x: 2392, y: 1342, width: 8, height: 8 })
  assert.equal(pixelCrop({ viewport, area: { x: 0, y: 0, width: 2, height: 100 } }, 2400, 1350), undefined)
  assert.equal(pixelCrop({ viewport, area: { x: NaN, y: 0, width: 20, height: 100 } }, 2400, 1350), undefined)
})

test('chat fits next to the selection on a display left of the primary screen', () => {
  const work = { x: -1920, y: 30, width: 1920, height: 1040 }
  assert.deepEqual(placeChat({ x: -1750, y: 800, width: 200, height: 100 }, work),
    { x: -1536, y: 320, width: 464, height: 750 })
  const narrow = { x: -400, y: 25, width: 400, height: 550 }
  assert.deepEqual(placeChat({ x: -390, y: 30, width: 300, height: 400 }, narrow), narrow)
})

test('shortcut recorder accepts supported combinations without capturing modifier keys', () => {
  const event = { ctrlKey: true, altKey: true, shiftKey: false, metaKey: false, code: 'KeyA' }
  assert.equal(shortcutFromKey(event), 'Ctrl+Alt+A')
  assert.equal(shortcutFromKey({ ...event, code: 'AltLeft' }), undefined)
  assert.equal(shortcutFromKey({ ...event, metaKey: true }), undefined)
})
