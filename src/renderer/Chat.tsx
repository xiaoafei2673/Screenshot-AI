import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { RotateCcw, SendHorizontal, Sparkle, Square, X } from 'lucide-react'
import ReactMarkdown from 'react-markdown'
import remarkGfm from 'remark-gfm'
import remarkMath from 'remark-math'
import rehypeKatex from 'rehype-katex'
import 'katex/dist/katex.min.css'
import { defaultQuestion, languages, studyQuestion } from '../shared/contract'
import type { AnswerUpdate, ChatInfo, Language, Turn } from '../shared/contract'
import { TitleBar } from './TitleBar'

type DisplayTurn = Turn & { language?: Language }
type Pending = DisplayTurn & { running: boolean; message?: string }

function Answer({ text }: { text: string }) {
  return <div className="markdown"><ReactMarkdown remarkPlugins={[remarkGfm, remarkMath]} rehypePlugins={[rehypeKatex]}
    components={{ a: ({ children }) => <span>{children}</span>, img: ({ alt }) => alt ? <span>{alt}</span> : null }}>{text}</ReactMarkdown></div>
}

export function Chat() {
  const [info, setInfo] = useState<ChatInfo>()
  const [keyAvailable, setKeyAvailable] = useState(false)
  const [loadError, setLoadError] = useState('')
  const [history, setHistory] = useState<DisplayTurn[]>([])
  const [pending, setPending] = useState<Pending>()
  const [draft, setDraft] = useState('')
  const [stopping, setStopping] = useState(false)
  const [previewOpen, setPreviewOpen] = useState(false)
  const [language, setLanguage] = useState<Language>(languages[0])
  const [copyStatus, setCopyStatus] = useState('')
  const input = useRef<HTMLTextAreaElement>(null)
  const conversation = useRef<HTMLDivElement>(null)
  const preview = useRef<HTMLDialogElement>(null)
  const current = useRef<Pending | undefined>(undefined)
  const follow = useRef(true)
  const autoStarted = useRef(false)

  function update(next?: Pending) {
    current.current = next
    setPending(next)
  }

  useEffect(() => {
    void window.desktop.readChat().then((next) => {
      setInfo(next); setKeyAvailable(next.hasApiKey)
      if (next.kind === 'text') setLanguage(next.language)
    }).catch(() => setLoadError('无法读取当前材料，请重新操作。'))
    const removeSettings = window.desktop.onSettings((next) => setKeyAvailable(next.hasApiKey))
    const removeAnswer = window.desktop.onAnswer((event: AnswerUpdate) => {
      const ask = current.current
      if (!ask?.running) return
      if (event.type === 'delta') {
        update({ ...ask, answer: ask.answer + event.text })
        return
      }
      setStopping(false)
      if (event.type === 'done') {
        setHistory((turns) => [...turns, { question: ask.question, answer: ask.answer, language: ask.language }])
        update()
      } else {
        update({ ...ask, running: false, message: event.type === 'cancelled' ? '已停止生成。' : event.message })
      }
      if (!document.activeElement || document.activeElement === document.body || document.activeElement.id === 'stop') input.current?.focus()
    })
    return () => { removeSettings(); removeAnswer() }
  }, [])

  useEffect(() => { if (info) input.current?.focus() }, [info])
  useEffect(() => { if (previewOpen) preview.current?.showModal() }, [previewOpen])
  useLayoutEffect(() => {
    const element = conversation.current
    if (element && follow.current) element.scrollTop = element.scrollHeight
  }, [pending, history])

  const screenshot = info?.kind === 'image' ? info : undefined
  const selection = info?.kind === 'text' ? info : undefined
  const translation = history.find((turn) => turn.language)

  function questionBubble(question?: string, image?: typeof screenshot) {
    return <div className={`question${image ? ' question-with-image' : ''}`}>
      {image && <button type="button" className="question-image" onClick={() => setPreviewOpen(true)} aria-label="查看截图"
        title={`查看截图（${image.width} × ${image.height} 像素）`}>
        <img src={image.image} alt="已选区域" width={image.width} height={image.height} />
      </button>}
      {question && <p>{question}</p>}
    </div>
  }

  async function send(question: string, target?: Language) {
    question = question.trim()
    if (!info || !question || current.current?.running) return
    if (!keyAvailable) {
      window.desktop.openSettings()
      return
    }
    if (target) {
      setLanguage(target)
      setHistory([])
      setCopyStatus('')
    } else if (question === draft.trim()) setDraft('')
    follow.current = true
    const active = { question, answer: '', running: true, language: target }
    update(active)
    try {
      const reply = await (target ? window.desktop.translate(target) : window.desktop.ask(question))
      if (!reply.ok && current.current === active) update({ ...active, running: false, message: reply.message })
    } catch {
      if (current.current === active) update({ ...active, running: false, message: '无法发送问题，可以重试。' })
    }
  }

  useEffect(() => {
    if (!info || !keyAvailable || autoStarted.current || (info.kind === 'image' && !info.auto)) return
    autoStarted.current = true
    if (info.kind === 'text') void send('翻译选中文字', language)
    else void send(studyQuestion)
  }, [info, keyAvailable, language])

  function pendingAnswer(turn: Pending) {
    return <>
      {turn.answer && <Answer text={turn.answer} />}
      {turn.running && <p className="stream-status" role="status">{stopping ? '正在停止…' : turn.language ? '正在翻译…' : '正在生成…'}</p>}
      {turn.message && <div className="retry"><p role="status">{turn.message}</p><button type="button" className="secondary-button"
        onClick={() => void send(turn.question, turn.language)}><RotateCcw size={14} /> 重试</button></div>}
    </>
  }

  async function copyTranslation(text: string) {
    try {
      const reply = await window.desktop.copyAnswer(text)
      setCopyStatus(reply.ok ? '已复制' : reply.message)
    } catch { setCopyStatus('无法复制译文') }
  }

  return <div className={`app-window chat-view${selection ? ' translation-view' : ''}`} onKeyDown={(event) => {
    if (event.key === 'Escape' && !previewOpen && !event.nativeEvent.isComposing && event.keyCode !== 229) window.desktop.windowAction('close')
  }}>
    <TitleBar chat />
    <main ref={conversation} className="conversation" aria-label={selection ? '划词翻译' : '截图问答'} onScroll={(event) => {
      const element = event.currentTarget
      follow.current = element.scrollHeight - element.scrollTop - element.clientHeight < 56
    }}>
      {loadError && <p className="problem" role="alert">{loadError}</p>}
      {selection && <section className="translation-card">
        <header className="translation-controls">
          <select aria-label="翻译目标语言" value={language} disabled={pending?.running} onChange={(event) => {
            const target = event.target.value as Language
            setLanguage(target)
            if (keyAvailable) void send('翻译选中文字', target)
          }}>{languages.map((option) => <option key={option}>{option}</option>)}</select>
          <details className="translation-source"><summary>原文</summary><p>{selection.text}</p></details>
        </header>
        {pending?.language ? pendingAnswer(pending) : translation ? <>
          <Answer text={translation.answer} />
          <div className="translation-copy"><span role="status">{copyStatus}</span><button className="text-button" type="button"
            onClick={() => void copyTranslation(translation.answer)}>复制</button></div>
        </> : <button type="button" className="secondary-button" onClick={() => void send('翻译选中文字', language)}>翻译</button>}
      </section>}
      {!history.length && !pending && screenshot && <div className="chat-empty">
        {questionBubble(undefined, screenshot)}
        <button type="button" className="secondary-button" onClick={() => void send(screenshot.auto ? studyQuestion : defaultQuestion)}><Sparkle size={15} /> {screenshot.auto ? '讲解屏幕内容' : '解释这张图'}</button>
      </div>}
      {history.filter((turn) => !turn.language).map((turn, index) => <article className="turn" key={index}>
        {questionBubble(turn.question, index === 0 ? screenshot : undefined)}
        <div className="assistant-answer"><Sparkle className="assistant-icon" aria-hidden="true" /><Answer text={turn.answer} /></div>
      </article>)}
      {pending && !pending.language && <article className="turn">
        {questionBubble(pending.question, history.length === 0 ? screenshot : undefined)}
        <div className="assistant-answer">
          <Sparkle className="assistant-icon" aria-hidden="true" />
          <div>{pendingAnswer(pending)}</div>
        </div>
      </article>}
    </main>
    <footer className="composer">
      <form className="input-box" onSubmit={(event) => { event.preventDefault(); void send(draft) }}>
        <textarea ref={input} aria-label="输入你的问题" placeholder={selection ? '追问词义、语法或用法…' : history.length ? '继续提问…' : '输入你的问题…'} rows={1} value={draft} maxLength={4000} onChange={(event) => setDraft(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === 'Enter' && !event.shiftKey && !event.nativeEvent.isComposing && event.keyCode !== 229) {
              event.preventDefault()
              void send(draft)
            }
          }} />
        {pending?.running
          ? <button id="stop" type="button" className="send-button" disabled={stopping} aria-label="停止生成" title="停止生成" onClick={() => { setStopping(true); window.desktop.stop() }}><Square size={14} fill="currentColor" /></button>
          : <button type="submit" className="send-button" disabled={!info || !draft.trim()} aria-label="发送问题" title="发送问题"><SendHorizontal size={19} /></button>}
      </form>
      {keyAvailable
        ? screenshot && !history.length && !pending && <p className="composer-note">发送时，截图和问题将交给已配置的模型服务。</p>
        : <button className="text-button composer-note" type="button" onClick={() => window.desktop.openSettings()}>配置 API Key 后即可使用</button>}
    </footer>
    {previewOpen && screenshot && <dialog ref={preview} className="preview" onClose={() => setPreviewOpen(false)}>
      <div className="preview-header"><strong>截图预览 <small>{screenshot.width} × {screenshot.height} 像素</small></strong><button className="icon-button" type="button" aria-label="关闭预览" onClick={() => preview.current?.close()}><X size={18} /></button></div>
      <div className="preview-image"><img src={screenshot.image} alt="所选区域原图" /></div>
    </dialog>}
  </div>
}
