import { app } from 'electron'
import { closeSync, mkdirSync, openSync, readFileSync, readdirSync, readSync, renameSync, unlinkSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { defaultQuestion, studyQuestion } from '../shared/contract'
import type { Conversation, HistoryEntry } from '../shared/contract'

const idPattern = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/

function historyDirectory(): string {
  return join(app.getPath('userData'), 'history')
}

function conversationPath(id: string): string {
  if (typeof id !== 'string' || !idPattern.test(id)) throw new Error('Invalid conversation ID')
  return join(historyDirectory(), `${id}.jsonl`)
}

function titleFor({ source, turns }: Conversation): string {
  const first = turns[0]
  const title = source ?? ([defaultQuestion, studyQuestion].includes(first.question)
    ? first.answer.replace(/^[\s#>*_-]+/, '').split('\n', 1)[0] : first.question)
  return Array.from(title.replace(/\s+/g, ' ').trim()).slice(0, 60).join('') || first.question
}

export function saveConversation(conversation: Conversation): void {
  const directory = historyDirectory()
  mkdirSync(directory, { recursive: true })
  const path = conversationPath(conversation.id)
  const summary: HistoryEntry = { id: conversation.id, updatedAt: conversation.updatedAt, title: titleFor(conversation) }
  writeFileSync(`${path}.tmp`, `${JSON.stringify(summary)}\n${JSON.stringify(conversation)}\n`, 'utf8')
  renameSync(`${path}.tmp`, path)
}

export function readConversation(id: string): Conversation {
  const data = readFileSync(conversationPath(id), 'utf8')
  const conversation = JSON.parse(data.slice(data.indexOf('\n') + 1)) as Conversation
  if (conversation.id !== id || !Array.isArray(conversation.turns) || !conversation.turns.length) throw new Error('Invalid conversation')
  return conversation
}

export function deleteConversation(id: string): void {
  const path = conversationPath(id)
  unlinkIfPresent(`${path}.tmp`)
  unlinkIfPresent(path)
}

function unlinkIfPresent(path: string): void {
  try {
    unlinkSync(path)
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error
  }
}

export function listConversations(): HistoryEntry[] {
  const directory = historyDirectory()
  const entries: HistoryEntry[] = []
  let files: string[]
  try {
    files = readdirSync(directory)
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return entries
    throw error
  }
  // The summary precedes the transcript so the history list never loads screenshot data.
  const header = Buffer.alloc(1024)
  for (const file of files) {
    if (!file.endsWith('.jsonl') || !idPattern.test(file.slice(0, -6))) continue
    try {
      const fd = openSync(join(directory, file), 'r')
      try {
        const bytes = header.subarray(0, readSync(fd, header))
        const newline = bytes.indexOf(0x0a)
        if (newline === -1) continue
        const entry = JSON.parse(bytes.toString('utf8', 0, newline)) as HistoryEntry
        if (`${entry.id}.jsonl` === file && typeof entry.title === 'string' && Number.isFinite(entry.updatedAt)) entries.push(entry)
      } finally {
        closeSync(fd)
      }
    } catch {
      // A single unreadable conversation should not hide the rest of the history.
    }
  }
  return entries.sort((a, b) => b.updatedAt - a.updatedAt)
}
