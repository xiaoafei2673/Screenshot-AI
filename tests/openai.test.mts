import assert from 'node:assert/strict'
import { test } from 'node:test'
import OpenAI from 'openai'
import { makeRequest, streamAnswer } from '../src/main/openai.ts'
import type { Screenshot } from '../src/shared/contract.ts'

const image = 'data:image/png;base64,test'
const screenshot: Screenshot = { id: 'first-image', image, width: 800, height: 600 }
const config = { apiKey: 'synthetic-test-key' }

test('follow-up carries the original screenshot once and retains turn order', () => {
  const request = makeRequest('gpt-5-mini', { turns: [
    { question: '请解释。', answer: '这是一次函数。', images: [screenshot] },
    { question: '斜率是多少？', answer: '斜率是 2。' },
  ] }, { question: '为什么？' })
  assert.equal(request.store, false)
  assert.deepEqual(request.input, [
    { role: 'user', content: [{ type: 'input_image', image_url: image, detail: 'high' }, { type: 'input_text', text: '请解释。' }] },
    { role: 'assistant', content: '这是一次函数。' },
    { role: 'user', content: '斜率是多少？' },
    { role: 'assistant', content: '斜率是 2。' },
    { role: 'user', content: '为什么？' },
  ])
})

test('a new screenshot is attached to the current question alongside earlier turns', () => {
  const second = { ...screenshot, id: 'second-image', image: 'data:image/png;base64,second' }
  const request = makeRequest('gpt-5-mini', { turns: [{ question: '第一张图', answer: '第一次回答', images: [screenshot] }] },
    { question: '对比这两张图', images: [second] })
  assert.deepEqual(request.input, [
    { role: 'user', content: [{ type: 'input_image', image_url: image, detail: 'high' }, { type: 'input_text', text: '第一张图' }] },
    { role: 'assistant', content: '第一次回答' },
    { role: 'user', content: [{ type: 'input_image', image_url: second.image, detail: 'high' }, { type: 'input_text', text: '对比这两张图' }] },
  ])
})

test('a selected-text question retains the original passage and sends no image', () => {
  const request = makeRequest('gpt-5-mini', { source: 'Practice makes perfect.', turns: [
    { question: '翻译', answer: '熟能生巧。' },
  ] }, { question: 'makes 是什么词性？' })
  assert.deepEqual(request.input, [
    { role: 'user', content: [{ type: 'input_text', text: '选中的原文：\nPractice makes perfect.' }, { type: 'input_text', text: '翻译' }] },
    { role: 'assistant', content: '熟能生巧。' },
    { role: 'user', content: 'makes 是什么词性？' },
  ])
})

function mockClient(events: object[]): OpenAI {
  const data = events.map((event) => `data: ${JSON.stringify(event)}\n\n`).join('')
  return new OpenAI({ apiKey: 'synthetic-test-key', fetch: async () => new Response(data, {
    headers: { 'content-type': 'text/event-stream' },
  }) })
}

test('adapter emits streaming deltas and returns the completed answer', async () => {
  const deltas: string[] = []
  const client = mockClient([
    { type: 'response.output_text.delta', delta: '第一步' },
    { type: 'response.output_text.delta', delta: '是移项。' },
    { type: 'response.completed' },
  ])
  assert.equal(await streamAnswer(config, makeRequest('gpt-5-mini', { turns: [] }, { question: '解释', images: [screenshot] }),
    new AbortController().signal, (delta) => deltas.push(delta), client), '第一步是移项。')
  assert.deepEqual(deltas, ['第一步', '是移项。'])
})

test('a broken stream with partial text remains retryable', async () => {
  const client = mockClient([{ type: 'response.output_text.delta', delta: '未完成' }])
  await assert.rejects(streamAnswer(config, makeRequest('gpt-5-mini', { turns: [] }, { question: '解释', images: [screenshot] }),
    new AbortController().signal, () => {}, client), /连接提前结束/)
})
