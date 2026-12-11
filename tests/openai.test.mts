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

test('questions can use web search by default and translation and model checks omit the tool', () => {
  const conversation = { turns: [] }
  const question = { question: '查一下最新版本。' }
  const request = makeRequest('gpt-5-mini', conversation, question)
  assert.deepEqual(request.tools, [{ type: 'web_search' }])
  assert.equal(request.tool_choice, 'auto')
  assert.match(request.instructions ?? '', /最新信息/)
  assert.ok(request.instructions?.includes(new Intl.DateTimeFormat('zh-CN', { dateStyle: 'full' }).format(new Date())))
  assert.equal(makeRequest('gpt-5-mini', conversation, { ...question, language: '英语' }).tools, undefined)
  assert.equal(makeRequest('gpt-5-mini', conversation, question, false).tools, undefined)
  assert.deepEqual(makeRequest('deepseek-flash', conversation, question, true, 'https://api.deepseek.com').tools,
    [{ type: 'deepseek_web_search' }])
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
    { type: 'response.output_item.added', item: { type: 'web_search_call', id: 'search-1' } },
    { type: 'response.output_text.delta', delta: '第一步' },
    { type: 'response.output_text.delta', delta: '是移项。' },
    { type: 'response.completed' },
  ])
  assert.deepEqual(await streamAnswer(config, makeRequest('gpt-5-mini', { turns: [] }, { question: '解释', images: [screenshot] }),
    new AbortController().signal, { onDelta: (delta) => deltas.push(delta) }, client), { answer: '第一步是移项。' })
  assert.deepEqual(deltas, ['第一步', '是移项。'])
})

test('web searches report progress and return unique HTTP(S) citations from the completed answer', async () => {
  const progress: boolean[] = []
  const citation = { type: 'url_citation', url: 'https://example.org/release', title: '发布记录', start_index: 0, end_index: 8 }
  const client = mockClient([
    { type: 'response.web_search_call.in_progress', item_id: 'search-1' },
    { type: 'response.web_search_call.searching', item_id: 'search-1' },
    { type: 'response.web_search_call.in_progress', item_id: 'search-2' },
    { type: 'response.web_search_call.completed', item_id: 'search-1' },
    { type: 'response.output_item.done', item: { type: 'web_search_call', id: 'search-2' } },
    { type: 'response.output_text.delta', delta: '这是最新版本。' },
    { type: 'response.completed', response: { output: [{ type: 'web_search_call' }, { type: 'message', content: [{
      type: 'output_text', text: '这是最新版本。', annotations: [citation, citation, { ...citation, url: 'file:///C:/test.txt' }],
    }] }] } },
  ])
  const result = await streamAnswer(config, makeRequest('gpt-5-mini', { turns: [] }, { question: '最新版本？' }),
    new AbortController().signal, { onDelta: () => {}, onSearch: (searching) => progress.push(searching) }, client)
  assert.deepEqual(progress, [true, false])
  assert.deepEqual(result, { answer: '这是最新版本。', sources: [{ url: citation.url, title: citation.title }] })
})

test('a service that rejects web search can still answer without tools and reports that search was unavailable', async () => {
  const requests: Array<ReturnType<typeof makeRequest>> = []
  const client = new OpenAI({ ...config, fetch: async (_url, options) => {
    const body = JSON.parse(String(options?.body)) as ReturnType<typeof makeRequest>
    requests.push(body)
    if (body.tools) return Response.json({ error: { message: 'Unsupported tool: web_search', param: 'tools[0].type' } }, { status: 400 })
    return new Response('data: {"type":"response.output_text.delta","delta":"普通回答"}\n\ndata: {"type":"response.completed"}\n\n', {
      headers: { 'content-type': 'text/event-stream' },
    })
  } })
  const request = makeRequest('custom-model', { turns: [] }, { question: '最新版本？', images: [screenshot] })
  assert.deepEqual(await streamAnswer(config, request, new AbortController().signal, { onDelta: () => {} }, client),
    { answer: '普通回答', searchUnavailable: true })
  assert.equal(requests.length, 2)
  assert.deepEqual(requests[1].input, request.input)
  assert.equal(requests[1].tools, undefined)
  assert.equal(requests[1].tool_choice, undefined)
  assert.doesNotMatch(requests[1].instructions ?? '', /网页搜索/)
})

test('a broken stream with partial text remains retryable', async () => {
  const client = mockClient([{ type: 'response.output_text.delta', delta: '未完成' }])
  await assert.rejects(streamAnswer(config, makeRequest('gpt-5-mini', { turns: [] }, { question: '解释', images: [screenshot] }),
    new AbortController().signal, { onDelta: () => {} }, client), /连接提前结束/)
})
