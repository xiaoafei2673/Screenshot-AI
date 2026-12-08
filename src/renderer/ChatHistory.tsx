import { useEffect, useRef, useState } from 'react'
import { Check, Search, Trash2, X } from 'lucide-react'
import type { HistoryEntry } from '../shared/contract'

const clock = new Intl.DateTimeFormat('zh-CN', { hour: '2-digit', minute: '2-digit', hourCycle: 'h23' })
const calendar = new Intl.DateTimeFormat('zh-CN', { year: 'numeric', month: 'numeric', day: 'numeric' })

export function ChatHistory({ active, updatedAt, close }: { active?: string; updatedAt?: number; close: () => void }) {
  const [entries, setEntries] = useState<HistoryEntry[]>()
  const [search, setSearch] = useState('')
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const [deleteId, setDeleteId] = useState<string>()
  const [deleteError, setDeleteError] = useState('')
  const searchInput = useRef<HTMLInputElement>(null)
  const confirmation = useRef<HTMLDialogElement>(null)
  const cancelButton = useRef<HTMLButtonElement>(null)

  useEffect(() => {
    let current = true
    void window.desktop.listHistory().then((items) => {
      if (current) setEntries(items)
    }).catch(() => { if (current) setError('无法读取历史对话。') })
    return () => { current = false }
  }, [active, updatedAt])

  async function open(id: string) {
    setBusy(true)
    setError('')
    try {
      const result = await window.desktop.openHistory(id)
      if (result.ok) close()
      else setError(result.message)
    } catch { setError('无法打开这条历史对话。') }
    finally { setBusy(false) }
  }

  function askToRemove(id: string) {
    setDeleteId(id)
    setDeleteError('')
    confirmation.current?.showModal()
    cancelButton.current?.focus()
  }

  async function remove() {
    if (!deleteId || busy) return
    setBusy(true)
    setDeleteError('')
    try {
      const result = await window.desktop.deleteHistory(deleteId)
      if (!result.ok) setDeleteError(result.message)
      else {
        setEntries((current) => current?.filter((entry) => entry.id !== deleteId))
        confirmation.current?.close()
        searchInput.current?.focus()
      }
    } catch { setDeleteError('无法删除这条历史对话。') }
    finally { setBusy(false) }
  }

  const today = new Date()
  const yesterday = new Date(today)
  yesterday.setDate(today.getDate() - 1)
  const groups = new Map<string, HistoryEntry[]>()
  const query = search.trim().toLocaleLowerCase()
  for (const entry of entries ?? []) {
    if (!entry.title.toLocaleLowerCase().includes(query)) continue
    const date = new Date(entry.updatedAt)
    const group = date.toDateString() === today.toDateString() ? '今天'
      : date.toDateString() === yesterday.toDateString() ? '昨天' : calendar.format(date)
    const previous = groups.get(group)
    if (previous) previous.push(entry)
    else groups.set(group, [entry])
  }

  return <div className="history-layer">
    <div className="history-backdrop" onClick={close} aria-hidden="true" />
    <section className="history-drawer" aria-label="历史对话">
      <header><h2>历史对话</h2><button className="icon-button" type="button" onClick={close} aria-label="关闭历史对话"><X size={19} /></button></header>
      <label className="history-search"><Search size={17} aria-hidden="true" />
        <input ref={searchInput} autoFocus value={search} onChange={(event) => setSearch(event.target.value)} placeholder="搜索对话" aria-label="搜索对话" />
      </label>
      <div className="history-list">
        {error && <p className="problem" role="alert">{error}</p>}
        {!entries && !error && <p className="history-empty" role="status">正在读取…</p>}
        {entries && !groups.size && <p className="history-empty">{query ? '没有匹配的对话' : '暂无历史对话'}</p>}
        {[...groups].map(([label, items]) => <section className="history-group" key={label}>
          <h3>{label}</h3>
          {items.map(({ id, title, updatedAt: stamp }) => <div className="history-row" key={id}>
            <button type="button" disabled={busy} className="history-item" aria-current={id === active} onClick={() => void open(id)} title={title}>
              <span>{title}</span><time dateTime={new Date(stamp).toISOString()}>{clock.format(stamp)}</time>
              {id === active && <Check size={16} aria-hidden="true" />}
            </button>
            <button type="button" disabled={busy} className="icon-button history-delete" onClick={() => askToRemove(id)}
              aria-label={`删除对话「${title}」`} title="删除对话"><Trash2 size={15} /></button>
          </div>)}
        </section>)}
      </div>
    </section>
    <dialog ref={confirmation} className="history-confirmation" aria-labelledby="history-confirmation-title"
      aria-describedby="history-confirmation-description" onClose={() => { if (!confirmation.current?.open) setDeleteId(undefined) }}
      onCancel={(event) => { if (busy) event.preventDefault() }}>
      <h2 id="history-confirmation-title">删除这条对话？</h2>
      <p id="history-confirmation-description">这条对话及其附件将从本机删除。</p>
      {deleteError && <p className="problem" role="alert">{deleteError}</p>}
      <div className="history-confirmation-actions">
        <button ref={cancelButton} type="button" className="secondary-button" disabled={busy}
          onClick={() => confirmation.current?.close()}>取消</button>
        <button type="button" className="history-confirmation-delete" disabled={busy}
          onClick={() => void remove()}>{busy ? '删除中…' : '删除对话'}</button>
      </div>
    </dialog>
  </div>
}
