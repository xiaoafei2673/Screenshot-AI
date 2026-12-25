import { useEffect, useEffectEvent, useLayoutEffect, useRef, useState } from 'react'
import type { RefObject } from 'react'
import { ArrowLeft, Clock3, FolderOpen, ImagePlus, Pencil, Plus, RotateCcw, Scan, ScanLine, SendHorizontal, Sparkle, Square, X } from 'lucide-react'
import ReactMarkdown from 'react-markdown'
import remarkGfm from 'remark-gfm'
import remarkMath from 'remark-math'
import rehypeKatex from 'rehype-katex'
import 'katex/dist/katex.min.css'
import { defaultQuestion, imageFormats, languages, normalizeWebUrl } from '../shared/contract'
import type { ChatInfo, Language, PendingTurn, ProjectAction, Reply, Screenshot, WebSource } from '../shared/contract'
import { ChatHistory } from './ChatHistory'
import { addImages } from './images'
import { TitleBar } from './TitleBar'

function Answer({ text, sources = [], searchUnavailable }: { text: string; sources?: WebSource[]; searchUnavailable?: boolean }) {
  const [sourceError, setSourceError] = useState('')

  async function openSource(url: string) {
    setSourceError('')
    try {
      const reply = await window.desktop.openSource(url)
      if (!reply.ok) setSourceError(reply.message)
    } catch { setSourceError('无法在浏览器中打开来源。') }
  }

  return <div className="markdown">
    <ReactMarkdown remarkPlugins={[remarkGfm, remarkMath]} rehypePlugins={[rehypeKatex]} components={{
      a: ({ children, href }) => {
        const url = normalizeWebUrl(href)
        const source = sources.find((entry) => entry.url === url)
        return source ? <a href={source.url} title={source.title} onClick={(event) => {
          event.preventDefault()
          void openSource(source.url)
        }}>{children}</a> : <span>{children}</span>
      },
      img: ({ alt }) => alt ? <span>{alt}</span> : null,
    }}>{text}</ReactMarkdown>
    {searchUnavailable && <p className="stream-status">当前模型服务未能使用联网搜索。</p>}
    {!!sources.length && <section className="answer-sources" aria-label="网页来源">
      <strong>网页来源</strong>
      <ul>{sources.map(({ url, title }) => <li key={url}><a href={url} onClick={(event) => {
        event.preventDefault()
        void openSource(url)
      }}>{title}</a></li>)}</ul>
      {sourceError && <p className="problem" role="alert">{sourceError}</p>}
    </section>}
  </div>
}

function Question({ text, images = [], preview, remove }: {
  text?: string; images?: Screenshot[]; preview: (image: Screenshot) => void; remove?: (id: string) => void;
}) {
  return <div className={`question${images.length ? ' question-with-image' : ''}`}>
    {images.map((image, index) => <div className="question-attachment" key={image.id}>
      <button type="button" className="question-image" onClick={() => preview(image)} aria-label="查看截图"
        title={`查看图片（${image.width} × ${image.height} 像素）`}>
        <img src={image.image} alt={`第 ${index + 1} 张图片`} width={image.width} height={image.height} />
      </button>
      {remove && <button type="button" className="remove-attachment" onClick={() => remove(image.id)} aria-label={`移除第 ${index + 1} 张截图`}><X size={14} /></button>}
    </div>)}
    {text && <p>{text}</p>}
  </div>
}

function ProjectActions({ actions }: { actions?: ProjectAction[] }) {
  if (!actions?.length) return null
  return <details className="project-actions"><summary>项目操作（{actions.length}）</summary>
    <ul>{actions.map(({ label, path, failed, output }, index) => <li key={index}>
      <span className={failed ? 'problem' : undefined}>{label} <code>{path}</code></span>
      {output && <pre>{output}</pre>}
    </li>)}</ul>
  </details>
}

export function Chat() {
  const [info, setInfo] = useState<ChatInfo>()
  const [historyOpen, setHistoryOpen] = useState(false)
  const [error, setError] = useState('')
  const historyButton = useRef<HTMLButtonElement>(null)
  const input = useRef<HTMLTextAreaElement>(null)
  const focusAfterHistory = useRef(false)

  useEffect(() => {
    let active = true
    let receivedSnapshot = false
    const removeChat = window.desktop.onChat((snapshot) => {
      receivedSnapshot = true
      setInfo(snapshot)
    })
    const removeAnswer = window.desktop.onAnswer(({ requestId, text }) => setInfo((before) => {
      if (before?.pending?.requestId !== requestId) return before
      return { ...before, pending: { ...before.pending, answer: before.pending.answer + text } }
    }))
    const removeSettings = window.desktop.onSettings(({ hasApiKey, shortcut, mode }) => setInfo((before) => before && ({ ...before, hasApiKey, shortcut, mode })))
    void window.desktop.readChat().then((snapshot) => {
      if (active && !receivedSnapshot) setInfo(snapshot)
    }).catch(() => { if (active) setError('无法读取当前对话。') })
    return () => { active = false; removeChat(); removeAnswer(); removeSettings() }
  }, [])

  useLayoutEffect(() => {
    if (historyOpen || !focusAfterHistory.current) return
    focusAfterHistory.current = false
    input.current?.focus()
  }, [historyOpen])

  function closeHistory() {
    setHistoryOpen(false)
    historyButton.current?.focus()
  }

  async function newChat() {
    try {
      const result = await window.desktop.newChat()
      if (!result.ok) setError(result.message)
      else { setError(''); setHistoryOpen(false) }
    } catch { setError('无法新建对话。') }
  }

  async function chooseProject() {
    setError('')
    try {
      const reply = await window.desktop.chooseProject()
      if (!reply.ok) setError(reply.message)
      else setHistoryOpen(false)
    } catch { setError('无法打开项目文件夹选择器。') }
  }

  const handleKeys = useEffectEvent((event: KeyboardEvent) => {
    if (event.isComposing || event.defaultPrevented || document.querySelector('dialog[open]')) return
    if (event.key === 'Escape') {
      if (event.keyCode === 229) return
      if (historyOpen) closeHistory()
      else window.desktop.windowAction('hide')
      return
    }
    if (!input.current || event.ctrlKey || event.altKey || event.metaKey) return
    const slashFromIme = event.code === 'Slash' && !event.shiftKey && (event.key === 'Process' || event.keyCode === 229)
    if (event.key !== '/' && event.key !== '、' && !slashFromIme) return
    const target = event.target
    const editing = target instanceof HTMLElement && (target.isContentEditable || target.matches('input, textarea, select'))
    if (editing) return

    event.preventDefault()
    if (historyOpen) {
      focusAfterHistory.current = true
      setHistoryOpen(false)
    } else input.current.focus()
  })

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => handleKeys(event)
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [])

  return <div className={`app-window chat-view${info?.source ? ' translation-view' : ''}`}>
    <TitleBar chat />
    <nav className="chat-toolbar" aria-label="对话工具">
      <button type="button" onClick={() => void newChat()} disabled={!info}><Pencil size={17} /> 新对话</button>
      <span className="chat-toolbar-divider" aria-hidden="true" />
      <button ref={historyButton} type="button" aria-expanded={historyOpen} onClick={() => setHistoryOpen(!historyOpen)}><Clock3 size={18} /> 历史对话</button>
      <button type="button" disabled={!info || (!!info.project && info.pending?.running)} onClick={() => void chooseProject()}
        title="选择项目文件夹" aria-label="选择项目文件夹"><Plus size={18} /></button>
      <button type="button" className="chat-capture-button" disabled={!info} onClick={() => {
        setHistoryOpen(false)
        window.desktop.captureInChat()
      }} title={info?.project ? `框选截图到当前项目（${info.shortcut}）` : '添加截图'} aria-label="添加截图"><Scan size={19} /></button>
      {info?.project && <button type="button" onClick={() => window.desktop.returnToCapture()}
        title="返回截图问答" aria-label="返回截图问答"><ArrowLeft size={19} /></button>}
    </nav>
    {info?.project && <div className="project-directory" title={info.project}><FolderOpen size={16} aria-hidden="true" />
      <span>{info.project}</span></div>}
    <div className="chat-body">
      {error && <p className="chat-error problem" role="alert">{error}</p>}
      {info && <ConversationPanel key={info.id} info={info} inactive={historyOpen} input={input} />}
      {historyOpen && <ChatHistory active={info?.id} updatedAt={info?.updatedAt} close={closeHistory} />}
    </div>
  </div>
}

function ConversationPanel({ info, inactive, input }: { info: ChatInfo; inactive: boolean; input: RefObject<HTMLTextAreaElement | null> }) {
  const { turns, source, project, pending, queued, hasApiKey } = info
  const [draft, setDraft] = useState('')
  const [error, setError] = useState('')
  const [stopping, setStopping] = useState(false)
  const [previewImage, setPreviewImage] = useState<Screenshot>()
  const [readingImages, setReadingImages] = useState(false)
  const [dragging, setDragging] = useState(false)
  const filePicker = useRef<HTMLInputElement>(null)
  const imageQueue = useRef(Promise.resolve())
  const [copyStatus, setCopyStatus] = useState('')
  const conversation = useRef<HTMLDivElement>(null)
  const preview = useRef<HTMLDialogElement>(null)
  const follow = useRef(true)
  const lastQueued = queued.at(-1)?.id

  useLayoutEffect(() => {
    if (lastQueued) follow.current = true
  }, [lastQueued])
  useEffect(() => { if (!inactive && lastQueued) input.current?.focus() }, [lastQueued, inactive, input])
  useEffect(() => {
    if (!pending?.running) {
      setStopping(false)
      if (!inactive && document.activeElement === document.body) input.current?.focus()
    }
  }, [pending?.running, inactive, input])
  useEffect(() => { if (previewImage) preview.current?.showModal() }, [previewImage])
  useLayoutEffect(() => {
    const element = conversation.current
    if (element && follow.current) element.scrollTop = element.scrollHeight
  }, [pending, turns, queued])

  const translation = turns.find((turn) => turn.language)
  const language = pending?.language ?? translation?.language ?? languages[0]
  const isEmpty = !source && !turns.length && !queued.length && !pending

  async function action(perform: () => Promise<Reply>) {
    setError('')
    try {
      const result = await perform()
      if (result.ok) return true
      setError(result.message)
    } catch { setError('操作失败，请重试。') }
    return false
  }

  function attach(files: File[]) {
    if (!files.length || source || inactive || previewImage) return
    setReadingImages(true)
    const task = imageQueue.current.then(async () => { await action(() => addImages(info.id, files)) })
    imageQueue.current = task
    void task.then(() => { if (imageQueue.current === task) setReadingImages(false) })
  }

  const pasteImages = useEffectEvent((event: ClipboardEvent) => {
    if (event.defaultPrevented || source || inactive || previewImage) return
    const files = event.clipboardData?.files
    if (!files?.length) return
    event.preventDefault()
    attach(Array.from(files))
  })
  useEffect(() => {
    const onPaste = (event: ClipboardEvent) => pasteImages(event)
    window.addEventListener('paste', onPaste)
    return () => window.removeEventListener('paste', onPaste)
  }, [])

  function requireKey() {
    if (!hasApiKey) window.desktop.openSettings()
    return hasApiKey
  }

  async function send(question: string) {
    if (readingImages || (!question.trim() && !queued.length) || pending?.running || !requireKey()) return
    follow.current = true
    const prompt = question.trim() || defaultQuestion
    if (await action(() => window.desktop.ask(prompt))) setDraft((before) => before === question ? '' : before)
  }

  function translate(target: Language) {
    if (!requireKey()) return
    setCopyStatus('')
    void action(() => window.desktop.translate(target))
  }

  function pendingAnswer(turn: PendingTurn) {
    return <>
      <ProjectActions actions={turn.projectActions} />
      {turn.answer && <Answer text={turn.answer} />}
      {turn.running && <p className="stream-status" role="status">{
        stopping ? '正在停止…' : turn.language ? '正在翻译…' : turn.searching ? '正在搜索网页…' : turn.projectActivity ?? '正在生成…'
      }</p>}
      {turn.message && <div className="retry"><p role="status">{turn.message}</p><button type="button" className="secondary-button"
        onClick={() => { if (requireKey()) void action(window.desktop.retryAnswer) }}><RotateCcw size={14} /> 重试</button></div>}
    </>
  }

  async function copyTranslation(text: string) {
    try {
      const result = await window.desktop.copyAnswer(text)
      setCopyStatus(result.ok ? '已复制' : result.message)
    } catch { setCopyStatus('无法复制译文') }
  }

  return <div className={`conversation-panel${dragging ? ' dragging-images' : ''}`} inert={inactive}
    onDragOver={(event) => {
      if (!event.dataTransfer.types.includes('Files')) return
      event.preventDefault()
      event.dataTransfer.dropEffect = source || previewImage ? 'none' : 'copy'
      setDragging(!source && !previewImage)
    }}
    onDragLeave={(event) => {
      if (!event.currentTarget.contains(event.relatedTarget as Node | null)) setDragging(false)
    }}
    onDrop={(event) => {
      setDragging(false)
      if (!event.dataTransfer.files.length) return
      event.preventDefault()
      attach(Array.from(event.dataTransfer.files))
    }}>
    <main ref={conversation} className={`conversation${isEmpty ? ' blank-conversation' : ''}`} aria-label={source ? '划词翻译' : '问答'} onScroll={(event) => {
      const element = event.currentTarget
      follow.current = element.scrollHeight - element.scrollTop - element.clientHeight < 56
    }}>
      {source && <section className="translation-card">
        <header className="translation-controls">
          <select aria-label="翻译目标语言" value={language} disabled={pending?.running} onChange={(event) => translate(event.target.value as Language)}>
            {languages.map((option) => <option key={option}>{option}</option>)}
          </select>
          <details className="translation-source"><summary>原文</summary><p>{source}</p></details>
        </header>
        {pending?.language ? pendingAnswer(pending) : translation ? <>
          <Answer text={translation.answer} />
          <div className="translation-copy"><span role="status">{copyStatus}</span><button className="text-button" type="button"
            onClick={() => void copyTranslation(translation.answer)}>复制</button></div>
        </> : <button type="button" className="secondary-button" onClick={() => translate(language)}>翻译</button>}
      </section>}
      {isEmpty && project && <div className="new-chat-empty project-empty"><FolderOpen size={32} aria-hidden="true" />
        <p>描述要检查或修改的代码，也可以粘贴或拖入参考图。</p></div>}
      {isEmpty && !project && <div className="new-chat-empty capture-empty">
        <span className="empty-capture-icon" aria-hidden="true"><Scan size={70} /><ImagePlus size={35} /></span>
        <button type="button" className="primary-button" onClick={() => window.desktop.captureInChat()}><ScanLine size={21} aria-hidden="true" />截图提问</button>
        <span>{info.shortcut.split('+').join(' + ')}</span>
      </div>}
      {turns.filter((turn) => !turn.language).map((turn, index) => <article className="turn" key={index}>
        <Question text={turn.question} images={turn.images} preview={setPreviewImage} />
        <div className="assistant-answer"><Sparkle className="assistant-icon" aria-hidden="true" />
          <div><ProjectActions actions={turn.projectActions} />
            <Answer text={turn.answer} sources={turn.sources} searchUnavailable={turn.searchUnavailable} /></div></div>
      </article>)}
      {pending && !pending.language && <article className="turn">
        <Question text={pending.question} images={pending.images} preview={setPreviewImage} />
        <div className="assistant-answer"><Sparkle className="assistant-icon" aria-hidden="true" /><div>{pendingAnswer(pending)}</div></div>
      </article>}
      {!!queued.length && <div className="chat-empty">
        <Question images={queued} preview={setPreviewImage} remove={(id) => void action(() => window.desktop.removeScreenshot(id))} />
        {!pending && !turns.length && <button type="button" className="secondary-button" disabled={readingImages} onClick={() => void send(defaultQuestion)}><Sparkle size={15} /> 解释这张图</button>}
      </div>}
    </main>
    <footer className="composer">
      <form className="input-box" onSubmit={(event) => { event.preventDefault(); void send(draft) }}>
        {!source && <>
          <input ref={filePicker} hidden type="file" multiple accept={imageFormats.join(',')} onChange={(event) => {
            attach(Array.from(event.currentTarget.files ?? []))
            event.currentTarget.value = ''
          }} />
          <button type="button" className="attach-image-button" aria-label="添加图片" title="选择图片，也可粘贴（Ctrl + V）或拖入图片"
            onClick={() => filePicker.current?.click()}><ImagePlus size={19} /></button>
        </>}
        <textarea ref={input} autoFocus={!inactive} aria-label="输入你的问题" aria-keyshortcuts="/" placeholder={source ? '追问词义、语法或用法…'
          : queued.length ? '输入要求，留空则解释图片…' : turns.length ? '继续提问…' : '输入你的问题…'} rows={1} value={draft} maxLength={4000}
          onChange={(event) => setDraft(event.target.value)} onKeyDown={(event) => {
            if (event.key === 'Enter' && !event.shiftKey && !event.nativeEvent.isComposing && event.keyCode !== 229) {
              event.preventDefault()
              void send(draft)
            }
          }} />
        <kbd className="composer-shortcut" title="按 / 或 、 定位到提问框">/</kbd>
        {pending?.running
          ? <button type="button" className="send-button" disabled={stopping} aria-label="停止生成" title="停止生成"
            onClick={() => { setStopping(true); window.desktop.stop() }}><Square size={14} fill="currentColor" /></button>
          : <button type="submit" className="send-button" disabled={readingImages || (!draft.trim() && !queued.length)} aria-label="发送问题" title="发送问题"><SendHorizontal size={19} /></button>}
      </form>
      {readingImages && <p className="composer-note" role="status">正在读取图片…</p>}
      {error && <p className="problem composer-note" role="alert">{error}</p>}
      {info.storageError && <p className="problem composer-note" role="alert">{info.storageError}</p>}
      {!hasApiKey && <button className="text-button composer-note" type="button" onClick={() => window.desktop.openSettings()}>配置 API Key 后即可使用</button>}
    </footer>
    {previewImage && <dialog ref={preview} className="preview" onClose={() => setPreviewImage(undefined)}>
      <div className="preview-header"><strong>图片预览 <small>{previewImage.width} × {previewImage.height} 像素</small></strong><button className="icon-button" type="button" aria-label="关闭预览" onClick={() => preview.current?.close()}><X size={18} /></button></div>
      <div className="preview-image"><img src={previewImage.image} alt="原图" /></div>
    </dialog>}
  </div>
}
