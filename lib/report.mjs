/**
 * Отчёты `dsh-compact`: дайджест дня, полный экспорт сессии в Markdown и
 * гигиена диска.
 *
 * Здесь только чистые функции: файловую систему читает host-часть (`index.js`)
 * и передаёт сюда уже прочитанные сессии, журналы и размеры. Так все отчёты
 * проверяются тестами без реального `~/.dsh`, а браузер получает готовый
 * Markdown и данные для карточек.
 *
 * Дайджест и экспорт строятся тем же движком, что и выжимка (`lib/compact.mjs`):
 * второй парсер диалога не заводится.
 */
import {
  extractMessages,
  extractPaths,
  isDecision,
} from './compact.mjs'

/** Допустимые периоды дайджеста (порядок важен для UI). */
export const PERIODS = ['today', 'yesterday', '7d']
/** Сколько последних сессий попадает в дайджест (остальные только в счётчиках). */
export const DIGEST_SESSION_LIMIT = 8
/** Сколько пунктов «что сделано» берём из выжимки одной сессии. */
export const DIGEST_HIGHLIGHTS = 2
/** Предел полного экспорта по умолчанию и его границы. */
export const EXPORT_MAX_CHARS = 400_000
export const EXPORT_MIN_CHARS = 5_000
export const EXPORT_MAX_CHARS_LIMIT = 2_000_000
/** Предельная длина одного сообщения в экспорте. */
export const EXPORT_MESSAGE_CLIP = 4_000
/** Сколько файлов и вложений перечисляем в экспорте. */
export const EXPORT_FILE_LIMIT = 40
export const EXPORT_ATTACHMENT_LIMIT = 50
/** Сколько крупнейших файлов показывает отчёт по диску. */
export const DISK_TOP = 10

/** Порядок и подписи областей отчёта по диску. */
export const DISK_AREAS = [
  { key: 'mirror', label: 'Зеркало dsh-sync', hint: 'repo: копия сессий для синхронизации' },
  { key: 'quarantine', label: 'Карантин (_deleted)', hint: 'восстановимые удалённые сессии' },
  { key: 'sessions', label: 'Сессии', hint: 'журналы DSH на этом устройстве' },
  { key: 'attachments', label: 'Вложения', hint: 'файлы, приложенные к сообщениям' },
  { key: 'backups', label: 'Бэкапы', hint: 'срезы профиля и сессий' },
  { key: 'digests', label: 'Выжимки и отчёты', hint: 'сохранённые Markdown-выжимки' },
]

const DAY_MS = 24 * 60 * 60 * 1000
const UNIT_NAMES = ['Б', 'КБ', 'МБ', 'ГБ', 'ТБ']

const asText = (value) => (typeof value === 'string' ? value : '')

function asNumber(value, fallback = 0) {
  const number = Number(value)
  return Number.isFinite(number) ? number : fallback
}

/** Целое число в границах `min..max`; мусор заменяется `fallback`. */
export function clampInt(value, fallback, min, max) {
  const number = Number(value)
  if (!Number.isFinite(number)) return fallback
  return Math.max(min, Math.min(max, Math.floor(number)))
}

// --- форматирование --------------------------------------------------------

/** `29.11.2026` в локальной зоне: дайджест читает человек, а не UTC. */
export function formatDay(milliseconds) {
  const time = asNumber(milliseconds)
  if (time <= 0) return ''
  const date = new Date(time)
  const pad = (value) => String(value).padStart(2, '0')
  return `${pad(date.getDate())}.${pad(date.getMonth() + 1)}.${date.getFullYear()}`
}

/** `29.11.2026, 14:05` в локальной зоне. */
export function formatStamp(milliseconds) {
  const day = formatDay(milliseconds)
  if (day === '') return ''
  const date = new Date(asNumber(milliseconds))
  const pad = (value) => String(value).padStart(2, '0')
  return `${day}, ${pad(date.getHours())}:${pad(date.getMinutes())}`
}

/** `14:05` — время внутри сообщения экспорта. */
export function formatClock(milliseconds) {
  const time = asNumber(milliseconds)
  if (time <= 0) return ''
  const date = new Date(time)
  const pad = (value) => String(value).padStart(2, '0')
  return `${pad(date.getHours())}:${pad(date.getMinutes())}`
}

/** `2,9 ГБ`, `512 КБ`, `0 Б` — одна строка для карточек и отчёта. */
export function formatBytes(value) {
  const bytes = asNumber(value)
  if (bytes <= 0) return '0 Б'
  let size = bytes
  let unit = 0
  while (size >= 1024 && unit < UNIT_NAMES.length - 1) {
    size /= 1024
    unit += 1
  }
  let digits = 1
  if (unit === 0) digits = 0
  else if (size >= 100) digits = 0
  const text = size.toFixed(digits).replace(/\.0+$/, '').replace('.', ',')
  return `${text} ${UNIT_NAMES[unit]}`
}

/** `2 343` — разряды через пробел, как в русском счёте. */
export function formatCount(value) {
  const number = Math.max(0, Math.round(asNumber(value)))
  return String(number).replace(/\B(?=(\d{3})+(?!\d))/g, ' ')
}

/** `1 ч 7 мин`, `42 мин`, `12 с`. */
export function formatDuration(milliseconds) {
  const ms = Math.max(0, asNumber(milliseconds))
  if (ms < 1000) return '—'
  const seconds = Math.round(ms / 1000)
  if (seconds < 60) return `${seconds} с`
  const minutes = Math.round(seconds / 60)
  if (minutes < 60) return `${minutes} мин`
  const hours = Math.floor(minutes / 60)
  const rest = minutes % 60
  return rest === 0 ? `${hours} ч` : `${hours} ч ${rest} мин`
}

/** `$0,42` или `$0,0123` для совсем малых сумм. */
export function formatMoney(value) {
  const number = asNumber(value)
  const digits = number !== 0 && Math.abs(number) < 0.01 ? 4 : 2
  const text = number.toFixed(digits).replace(/0+$/, '').replace(/\.$/, '').replace('.', ',')
  return `$${text === '' ? '0' : text}`
}

/** `64%` из доли 0..1. */
export function formatShare(share) {
  const number = Math.max(0, Math.min(1, asNumber(share)))
  return `${Math.round(number * 100)}%`
}

// --- периоды ---------------------------------------------------------------

/** Начало локальных суток, в которые попадает `timestamp`. */
export function startOfDay(timestamp = Date.now()) {
  const date = new Date(asNumber(timestamp, Date.now()))
  return new Date(date.getFullYear(), date.getMonth(), date.getDate()).getTime()
}

/** Сдвиг на `days` календарных дней от начала суток — без ошибок перехода DST. */
export function addDays(timestamp, days) {
  const date = new Date(asNumber(timestamp))
  return new Date(date.getFullYear(), date.getMonth(), date.getDate() + asNumber(days)).getTime()
}

/** Период дайджеста: границы `[from, to)`, подпись и заголовок Markdown. */
export function periodRange(period, now = Date.now()) {
  const key = PERIODS.includes(period) ? period : 'today'
  const today = startOfDay(now)
  const from = key === 'today' ? today : key === 'yesterday' ? addDays(today, -1) : addDays(today, -6)
  const to = key === 'yesterday' ? today : addDays(today, 1)
  return {
    key,
    from,
    to,
    days: key === '7d' ? 7 : 1,
    label: key === 'today' ? 'сегодня' : key === 'yesterday' ? 'вчера' : '7 дней',
    title: key === 'today' ? 'Дайджест дня' : key === 'yesterday' ? 'Дайджест за вчера' : 'Дайджест за 7 дней',
    dayText: key === 'today' ? formatDay(today) : key === 'yesterday' ? formatDay(from) : `${formatDay(from)} — ${formatDay(today)}`,
  }
}

/** Даты периода для подписи в карточке. */
export function periodCaption(period, now = Date.now()) {
  const range = periodRange(period, now)
  return `${range.title} · ${range.dayText}`
}

// --- дайджест --------------------------------------------------------------

const HIGHLIGHT_CLIPS = { task: 180, done: 200, questions: 160, errors: 160 }

/**
 * Разобрать готовую выжимку `dsh-compact` на разделы и короткие пункты.
 * Нужны только «Итоги»: остальное в дайджесте не читается.
 * @param {string} markdown
 * @returns {{ task: string[], done: string[], questions: string[], errors: string[] }}
 */
export function digestHighlights(markdown) {
  const sections = { task: [], done: [], questions: [], errors: [] }
  const headingToKey = {
    'Задача': 'task',
    'Что сделано': 'done',
    'Открытые вопросы': 'questions',
    'Ошибки': 'errors',
  }
  let current = ''
  for (const raw of String(markdown ?? '').split('\n')) {
    const line = raw.trim()
    if (line === '') continue
    if (line.startsWith('## ')) {
      current = headingToKey[line.slice(3).trim()] ?? ''
      continue
    }
    if (current === '') continue
    if (!line.startsWith('- ')) continue
    const item = line.slice(2).trim()
    if (item === '' || item === '—' || item === 'не найдено') continue
    if (/^(?:не найдено|вызовов инструментов не было|сообщений пользователя не найдено|выводов не найдено)$/i.test(item)) continue
    if (sections[current].length >= 6) continue
    sections[current].push(item.length > HIGHLIGHT_CLIPS[current]
      ? `${item.slice(0, HIGHLIGHT_CLIPS[current] - 1).trimEnd()}…`
      : item)
  }
  return sections
}

function pluralRu(count, one, few, many) {
  const number = Math.abs(Math.round(Number(count) || 0)) % 100
  const rest = number % 10
  if (number > 10 && number < 20) return many
  if (rest === 1) return one
  if (rest >= 2 && rest <= 4) return few
  return many
}

/** «5 сессий», «1 сессия», «2 события» — чтобы Markdown читался по-русски. */
export function plural(count, one, few, many) {
  return `${formatCount(count)} ${pluralRu(count, one, few, many)}`
}

function digestSessionItem(session, archive) {
  const created = asNumber(session.createdAt)
  const updated = asNumber(session.updatedAt) || created
  const record = archive !== null && typeof archive === 'object' ? archive[session.id] : undefined
  const cost = record !== null && record !== undefined ? asNumber(record.costUsd) : 0
  const summary = digestHighlights(asText(session.summary))
  const done = summary.done.length > 0 ? summary.done.slice(0, DIGEST_HIGHLIGHTS) : summary.task.slice(0, DIGEST_HIGHLIGHTS)
  return {
    id: session.id,
    title: asText(session.title),
    createdAt: created,
    updatedAt: updated,
    durationMs: Math.max(0, updated - created),
    eventCount: asNumber(session.eventCount),
    sizeBytes: asNumber(session.sizeBytes),
    costUsd: cost,
    subagent: session.root === false || session.subagent === true,
    done,
    questions: summary.questions,
    errors: summary.errors,
  }
}

/**
 * Привести источник трат к общему виду. Источник необязателен: `expenses` —
 * результат адаптера `readExpensesArchive` (`{available, reason, records,
 * sessions}`), `archive` — прежняя карта записей (совместимость с вызовами,
 * где архив уже прочитан). Если источника нет вовсе, дайджест работает без
 * блока трат: отсутствие `dsh-expenses` — не ошибка.
 */
function normalizeExpenses(options) {
  const expenses = options.expenses
  if (expenses !== null && typeof expenses === 'object' && !Array.isArray(expenses) && typeof expenses.available === 'boolean') {
    const sessions = expenses.sessions !== null && typeof expenses.sessions === 'object' && !Array.isArray(expenses.sessions)
      ? expenses.sessions
      : {}
    return {
      available: expenses.available === true,
      reason: asText(expenses.reason),
      records: Math.max(0, Math.round(asNumber(expenses.records, Object.keys(sessions).length))),
      sessions,
    }
  }
  const archive = options.archive
  if (archive !== null && typeof archive === 'object' && !Array.isArray(archive)) {
    return { available: true, reason: '', records: Object.keys(archive).length, sessions: archive }
  }
  return { available: false, reason: 'missing', records: 0, sessions: {} }
}

/** Нейтральная пометка о тратах, когда источник не установлен или пуст. */
function expensesNote(expenses) {
  if (expenses === null || typeof expenses !== 'object') return ''
  if (expenses.available !== true) {
    if (expenses.reason === 'invalid') return 'расходы: архив dsh-expenses повреждён — траты не учтены'
    if (expenses.reason === 'missing') return 'расходы: плагин dsh-expenses не установлен — траты не учтены'
    return 'расходы: архив dsh-expenses недоступен для чтения — траты не учтены'
  }
  if (asNumber(expenses.records) <= 0) return 'архив расходов пуст: траты не учтены'
  return ''
}

/**
 * Собрать дайджест за период.
 * @param {{
 *   period?: string,
 *   now?: number,
 *   sessions?: Array<{id: string, title?: string, createdAt?: number, updatedAt?: number, eventCount?: number, sizeBytes?: number, root?: boolean, subagent?: boolean, summary?: string}>,
 *   archive?: Record<string, { costUsd?: number, subagent?: boolean }>,
 *   expenses?: { available: boolean, reason?: string, records?: number, sessions?: Record<string, { costUsd?: number, subagent?: boolean }> },
 *   limit?: number,
 * }} [options]
 */
export function buildDigest(options = {}) {
  const now = asNumber(options.now, Date.now()) || Date.now()
  const range = periodRange(options.period, now)
  const all = Array.isArray(options.sessions) ? options.sessions : []
  const expenses = normalizeExpenses(options)
  const archive = expenses.sessions
  const limit = clampInt(options.limit, DIGEST_SESSION_LIMIT, 1, 50)

  const active = all
    .filter((session) => session !== null && typeof session === 'object' && typeof session.id === 'string' && session.id !== '')
    .map((session) => {
      const createdAt = asNumber(session.createdAt)
      const updatedAt = asNumber(session.updatedAt) || createdAt
      return { session, activityAt: updatedAt || createdAt }
    })
    .filter((entry) => entry.activityAt >= range.from && entry.activityAt < range.to)
    .sort((left, right) => right.activityAt - left.activityAt)
    .map((entry) => digestSessionItem(entry.session, archive))

  const shown = active.slice(0, limit)
  const totals = {
    sessions: active.length,
    shown: shown.length,
    limit,
    subagents: active.filter((item) => item.subagent).length,
    durationMs: active.reduce((sum, item) => sum + item.durationMs, 0),
    events: active.reduce((sum, item) => sum + item.eventCount, 0),
    costUsd: active.reduce((sum, item) => sum + item.costUsd, 0),
    summarized: shown.filter((item) => item.done.length > 0).length,
  }

  const markdown = renderDigestMarkdown({ range, totals, sessions: shown, expenses })
  return {
    period: range.key,
    from: range.from,
    to: range.to,
    label: range.label,
    dayText: range.dayText,
    title: range.title,
    totals,
    sessions: shown,
    expenses: { available: expenses.available, reason: expenses.reason, records: expenses.records },
    markdown,
  }
}

function renderDigestMarkdown({ range, totals, sessions, expenses }) {
  const spendAvailable = expenses.available === true
  const lines = [`# ${range.title} · ${range.dayText}`, '']
  lines.push(`- период: ${range.label}${range.key === '7d' ? '' : ` (${range.dayText})`}`)
  lines.push(`- сессий: ${formatCount(totals.sessions)}${totals.shown < totals.sessions ? ` (показаны последние ${formatCount(totals.shown)})` : ''}`)
  lines.push(`- субагентов: ${formatCount(totals.subagents)}`)
  lines.push(`- в работе: ${formatDuration(totals.durationMs)}`)
  lines.push(`- событий: ${formatCount(totals.events)}`)
  if (spendAvailable) lines.push(`- траты: ${totals.sessions > 0 ? formatMoney(totals.costUsd) : '—'}`)
  lines.push('')

  lines.push('## Сессии')
  if (sessions.length === 0) {
    lines.push('- за период сессий нет')
  } else {
    sessions.forEach((session, index) => {
      const title = session.title !== '' ? session.title : 'Сессия без названия'
      const parts = []
      if (session.createdAt > 0) parts.push(formatStamp(session.createdAt))
      parts.push(formatDuration(session.durationMs))
      parts.push(plural(session.eventCount, 'событие', 'события', 'событий'))
      if (spendAvailable && session.costUsd > 0) parts.push(formatMoney(session.costUsd))
      if (session.subagent) parts.push('субагент')
      lines.push(`${index + 1}. **${title}** — ${parts.join(' · ')}`)
      for (const item of session.done) lines.push(`   - ${item}`)
      if (session.done.length === 0) lines.push('   - итог не найден в выжимке')
    })
  }
  lines.push('')

  // Блока трат нет вовсе, если архив расходов не найден: плагин работает без
  // соседнего dsh-expenses и не показывает пустую или ошибочную секцию.
  if (spendAvailable) {
    lines.push('## Траты')
    if (totals.sessions === 0) {
      lines.push('- трат за период нет')
    } else {
      const rows = sessions.filter((session) => session.costUsd > 0)
      lines.push(`- всего: ${formatMoney(totals.costUsd)}`)
      if (totals.shown > 0) lines.push(`- в среднем: ${formatMoney(totals.costUsd / Math.max(1, totals.shown))} на сессию`)
      if (rows.length > 0) {
        const top = rows.slice().sort((left, right) => right.costUsd - left.costUsd)[0]
        lines.push(`- дороже всех: «${top.title !== '' ? top.title : 'Сессия без названия'}» — ${formatMoney(top.costUsd)}`)
      }
      lines.push('- источник: архив `dsh-expenses` (только чтение)')
    }
    lines.push('')
  }

  lines.push('## Субагенты')
  if (totals.subagents === 0) {
    lines.push('- сессий субагентов за период нет')
  } else {
    lines.push(`- ${formatCount(totals.subagents)} из ${formatCount(totals.sessions)} сессий — субагенты`)
    const subagents = sessions.filter((session) => session.subagent).slice(0, 5)
    for (const session of subagents) {
      lines.push(`- «${session.title !== '' ? session.title : 'Сессия без названия'}» — ${formatDuration(session.durationMs)}`)
    }
  }
  lines.push('')

  lines.push('## Примечания')
  lines.push('- выжимки построены локально движком dsh-compact, без нейросети')
  const note = expensesNote(expenses)
  if (note !== '') lines.push(`- ${note}`)
  if (totals.summarized < totals.shown) {
    lines.push(`- итоги найдены у ${formatCount(totals.summarized)} из ${formatCount(totals.shown)} показанных сессий`)
  }
  return `${lines.join('\n').replace(/\n{3,}/g, '\n\n').trimEnd()}\n`
}

// --- экспорт сессии --------------------------------------------------------

/** Собрать строки из JSON-подобного дерева с ограничением на объём. */
function collectStrings(node, out, budget = { count: 0, limit: 4000 }, depth = 0) {
  if (out.length >= budget.limit || depth > 12) return
  if (typeof node === 'string') {
    if (node !== '') out.push(node)
    return
  }
  if (node === null || typeof node !== 'object') return
  if (Array.isArray(node)) {
    for (const item of node) collectStrings(item, out, budget, depth + 1)
    return
  }
  for (const value of Object.values(node)) collectStrings(value, out, budget, depth + 1)
}

const ATTACHMENT_RE = /(?:^|[\\/\s"'(=])attachments[\\/](?:v\d+[\\/])?([^\\/"'\s<>|,()]+)/gi

/** Имена из блоков-картинок и вложений: `{ type: 'image', name }`. */
function collectAttachmentBlocks(node, out, depth = 0) {
  if (depth > 12 || node === null || typeof node !== 'object') return
  if (Array.isArray(node)) {
    for (const item of node) collectAttachmentBlocks(item, out, depth + 1)
    return
  }
  const type = asText(node.type).toLowerCase()
  if (type === 'image' || type === 'attachment' || type === 'file') {
    const name = asText(node.name) || asText(node.filename) || asText(node.fileName)
    if (name !== '') out.push(name)
  }
  for (const value of Object.values(node)) collectAttachmentBlocks(value, out, depth + 1)
}

/**
 * Имена вложений сессии: пути из `~/.dsh/attachments`, блоки картинок и
 * файловые ссылки в аргументах инструментов. Содержимое не читается.
 * @param {object[]} events
 * @param {{ name?: string, args?: string }[]} [toolCalls]
 * @returns {string[]}
 */
export function collectAttachmentNames(events, toolCalls = []) {
  const seen = new Map()
  const add = (raw) => {
    let name = String(raw ?? '').trim().replace(/^[("'`<]+/, '').replace(/[)"'`>.,;:!\]]+$/, '')
    if (name === '' || name.length < 2 || name.length > 120) return
    const key = name.toLowerCase()
    if (!seen.has(key)) seen.set(key, name)
  }
  const strings = []
  collectStrings(events, strings)
  for (const chunk of strings) {
    for (const match of chunk.matchAll(ATTACHMENT_RE)) add(match[1])
  }
  const blocks = []
  collectAttachmentBlocks(events, blocks)
  for (const name of blocks) add(name)
  for (const call of Array.isArray(toolCalls) ? toolCalls : []) {
    const raw = asText(call?.args)
    if (raw === '') continue
    for (const match of raw.matchAll(ATTACHMENT_RE)) add(match[1])
  }
  return [...seen.values()].slice(0, EXPORT_ATTACHMENT_LIMIT)
}

/** Сколько пунктов «что сделано» берём в блок «Итоги» экспорта. */
const EXPORT_SUMMARY_ITEMS = 6

/** Одна строка для «Итогов»: без переводов строк и с многоточием. */
function clipLine(text, max) {
  const value = String(text ?? '').replace(/\s+/gu, ' ').trim()
  if (value === '') return ''
  return value.length > max ? `${value.slice(0, max - 1).trimEnd()}…` : value
}

/**
 * Быстрые «Итоги» для экспорта: задача и решения берутся прямо из уже
 * разобранных сообщений, без полной сборки выжимки. Полный движок
 * `compactEvents` на сессии в десятки тысяч событий считает минуты, а экспорт
 * должен открываться сразу — подробности всё равно есть в разделе «Сообщения».
 */
function exportSummaryLines(model) {
  const lines = []
  const task = clipLine(model.users[0]?.text, 200)
  if (task !== '') lines.push('**Задача:**', `- ${task}`, '')

  const done = []
  const seen = new Set()
  for (const item of [...model.assistants].reverse()) {
    if (!isDecision(item.text)) continue
    const text = clipLine(item.text, 200)
    const key = text.toLowerCase()
    if (text === '' || seen.has(key)) continue
    seen.add(key)
    done.push(text)
    if (done.length >= EXPORT_SUMMARY_ITEMS) break
  }
  if (done.length === 0) {
    const last = clipLine(model.assistants[model.assistants.length - 1]?.text, 200)
    if (last !== '') done.push(last)
  }
  if (done.length > 0) lines.push('**Что сделано:**', ...done.map((item) => `- ${item}`), '')
  return lines
}

/**
 * Собрать полный Markdown-экспорт сессии.
 * @param {{
 *   events?: object[],
 *   header?: { id?: string, title?: string, createdAt?: number, updatedAt?: number, cwd?: string },
 *   now?: number,
 *   maxChars?: number,
 *   messageClip?: number,
 *   journalBytes?: number,
 *   messages?: number,
 * }} [options]
 */
export function buildExport(options = {}) {
  const events = Array.isArray(options.events) ? options.events : []
  const header = options.header !== null && typeof options.header === 'object' ? options.header : {}
  const maxChars = clampInt(options.maxChars, EXPORT_MAX_CHARS, EXPORT_MIN_CHARS, EXPORT_MAX_CHARS_LIMIT)
  const messageClip = clampInt(options.messageClip, EXPORT_MESSAGE_CLIP, 200, 20_000)
  const model = extractMessages(events)
  const title = asText(header.title) || model.title || 'Сессия без названия'
  const id = asText(header.id) || asText(model.header?.id)
  const createdAt = asNumber(header.createdAt) || asNumber(model.header?.createdAt)
  const updatedAt = asNumber(header.updatedAt)
  const cwd = asText(header.cwd)
  const journalBytes = asNumber(options.journalBytes)

  const timeBySeq = new Map()
  for (const event of events) {
    const seq = asNumber(event?.seq)
    const time = asNumber(event?.time)
    if (seq > 0 && time > 0) timeBySeq.set(seq, time)
  }

  const messages = model.timeline.filter((item) => item.kind === 'user' || item.kind === 'assistant')
  const toolCounts = new Map()
  for (const call of model.toolCalls) {
    const key = asText(call.name) || 'инструмент'
    toolCounts.set(key, (toolCounts.get(key) ?? 0) + 1)
  }
  const pathChunks = [
    ...model.users.map((item) => item.text),
    ...model.assistants.map((item) => item.text),
    ...model.toolCalls.map((call) => asText(call.args)),
  ]
  const files = extractPaths(pathChunks).slice(0, EXPORT_FILE_LIMIT)
  const attachments = collectAttachmentNames(events, model.toolCalls)
  const summaryLines = exportSummaryLines(model)

  const lines = [`# ${title}`, '']
  const meta = []
  if (id !== '') meta.push(`сессия \`${id}\``)
  if (createdAt > 0) meta.push(`создана ${formatStamp(createdAt)}`)
  if (updatedAt > 0) meta.push(`обновлена ${formatStamp(updatedAt)}`)
  if (createdAt > 0) {
    const duration = Math.max(0, (updatedAt > 0 ? updatedAt : createdAt) - createdAt)
    if (duration > 0) meta.push(`длительность ${formatDuration(duration)}`)
  }
  meta.push(plural(model.users.length, 'сообщение пользователя', 'сообщения пользователя', 'сообщений пользователя'))
  meta.push(plural(model.assistants.length, 'ответ ассистента', 'ответа ассистента', 'ответов ассистента'))
  meta.push(plural(model.toolCalls.length, 'вызов инструмента', 'вызова инструментов', 'вызовов инструментов'))
  if (journalBytes > 0) meta.push(`журнал ${formatBytes(journalBytes)}`)
  for (const item of meta) lines.push(`- ${item}`)
  if (cwd !== '') lines.push(`- проект: \`${cwd}\``)
  lines.push('')

  if (summaryLines.length > 0) {
    lines.push('## Итоги', '')
    lines.push(...summaryLines)
  }

  const head = `${lines.join('\n').replace(/\n{3,}/g, '\n\n').trimEnd()}\n`

  // Хвост собирается заранее: сообщения дозируются с учётом его длины, иначе
  // экспорт мог бы перевалить за `maxChars` уже после раздела «Сообщения».
  const tailLines = ['', '## Вложения', '']
  if (attachments.length === 0) tailLines.push('- вложений нет')
  else for (const name of attachments) tailLines.push(`- ${name}`)

  tailLines.push('', '## Файлы', '')
  if (files.length === 0) tailLines.push('- файлов не найдено')
  else for (const file of files) tailLines.push(`- \`${file}\``)

  tailLines.push('', '## Инструменты', '')
  if (toolCounts.size === 0) tailLines.push('- вызовов инструментов не было')
  else {
    const sorted = [...toolCounts.entries()].sort((left, right) => right[1] - left[1])
    for (const [name, count] of sorted) tailLines.push(`- ${name} — ${formatCount(count)}`)
  }
  tailLines.push(
    '',
    '---',
    '',
    `Экспорт собран локально плагином dsh-compact ${formatStamp(asNumber(options.now, Date.now()))}. Вложения перечислены по именам, их содержимое не включалось.`,
    '',
  )
  const tail = tailLines.join('\n')

  // Место под заголовок раздела, хвост и возможную пометку о сокращении.
  const reserved = head.length + tail.length + 240
  const messageBlocks = []
  let dropped = 0
  let used = 0
  for (const message of messages) {
    const who = message.kind === 'user' ? 'Пользователь' : 'Ассистент'
    const clock = formatClock(timeBySeq.get(asNumber(message.seq)))
    const text = asText(message.text)
    const clipped = text.length > messageClip ? `${text.slice(0, messageClip).trimEnd()}…` : text
    const block = `### ${who}${clock !== '' ? ` · ${clock}` : ''}\n\n${clipped}\n`
    if (reserved + used + block.length + 12 > maxChars) {
      dropped += 1
      continue
    }
    messageBlocks.push(block)
    used += block.length + 1
  }

  const messagesText = messageBlocks.length === 0 ? '- сообщений в журнале нет\n' : `${messageBlocks.join('\n')}\n`
  let markdown = `${head}\n## Сообщения\n\n${messagesText}`
  if (dropped > 0) {
    markdown += `\n> Экспорт сокращён: показаны первые ${formatCount(messages.length - dropped)} из ${formatCount(messages.length)} сообщений.\n`
  }
  markdown += `${tail}`

  let truncated = dropped > 0
  if (markdown.length > maxChars) {
    truncated = true
    const note = `\n\n> Экспорт сокращён до ${formatCount(maxChars)} символов (полный текст не поместился).\n`
    markdown = `${markdown.slice(0, Math.max(0, maxChars - note.length)).trimEnd()}${note}`
    if (markdown.length > maxChars) markdown = markdown.slice(0, maxChars)
  }

  return {
    markdown,
    chars: markdown.length,
    bytes: Buffer.byteLength(markdown, 'utf8'),
    truncated,
    stats: {
      messages: messages.length,
      dropped,
      users: model.users.length,
      assistants: model.assistants.length,
      toolCalls: model.toolCalls.length,
      files: files.length,
      attachments: attachments.length,
    },
  }
}

// --- гигиена диска ---------------------------------------------------------

/** Доля области от общего объёма: 0..1, с защитой от деления на ноль. */
function shareOf(bytes, total) {
  const value = asNumber(bytes)
  const whole = asNumber(total)
  if (whole <= 0 || value <= 0) return 0
  return Math.min(1, value / whole)
}

/**
 * Собрать отчёт по диску из уже просканированных областей.
 * Ничего не удаляет и не пишет: на входе только размеры.
 * @param {{
 *   areas?: Array<{ key: string, label?: string, path?: string, displayPath?: string, exists?: boolean, bytes?: number, files?: number, hint?: string }>,
 *   top?: Array<{ path?: string, displayPath?: string, name?: string, bytes?: number, area?: string }>,
 *   home?: string,
 *   generatedAt?: number,
 * }} [options]
 */
export function buildDiskReport(options = {}) {
  const generatedAt = asNumber(options.generatedAt, Date.now()) || Date.now()
  const home = asText(options.home)
  const inputAreas = Array.isArray(options.areas) ? options.areas : []
  const byKey = new Map()
  for (const raw of inputAreas) {
    if (raw === null || typeof raw !== 'object' || typeof raw.key !== 'string' || raw.key === '') continue
    if (!byKey.has(raw.key)) byKey.set(raw.key, raw)
  }
  const ordered = DISK_AREAS.map((meta) => {
    const raw = byKey.get(meta.key) ?? {}
    const bytes = Math.max(0, asNumber(raw.bytes))
    return {
      key: meta.key,
      label: asText(raw.label) || meta.label,
      hint: meta.hint,
      path: asText(raw.path),
      displayPath: asText(raw.displayPath) || displayPath(home, asText(raw.path)),
      exists: raw.exists === true,
      bytes,
      files: Math.max(0, asNumber(raw.files)),
    }
  })
  // Области, которых нет в каталоге, но которые прислал host, показываем в конце:
  // лучше показать лишнюю строку, чем потерять важный объём.
  for (const [key, raw] of byKey) {
    if (DISK_AREAS.some((meta) => meta.key === key)) continue
    ordered.push({
      key,
      label: asText(raw.label) || key,
      hint: '',
      path: asText(raw.path),
      displayPath: displayPath(home, asText(raw.path)),
      exists: raw.exists === true,
      bytes: Math.max(0, asNumber(raw.bytes)),
      files: Math.max(0, asNumber(raw.files)),
    })
  }

  const totalBytes = ordered.reduce((sum, area) => sum + area.bytes, 0)
  const totalFiles = ordered.reduce((sum, area) => sum + area.files, 0)
  const areas = ordered.map((area) => ({
    ...area,
    share: shareOf(area.bytes, totalBytes),
    bytesText: formatBytes(area.bytes),
    filesText: formatCount(area.files),
  }))

  const topInput = Array.isArray(options.top) ? options.top : []
  const top = topInput
    .map((item) => ({
      path: asText(item?.path),
      displayPath: asText(item?.displayPath) || displayPath(home, asText(item?.path)),
      name: asText(item?.name) || basename(asText(item?.path)),
      bytes: Math.max(0, asNumber(item?.bytes)),
      area: asText(item?.area),
    }))
    .filter((item) => item.bytes > 0)
    .sort((left, right) => right.bytes - left.bytes)
    .slice(0, DISK_TOP)
    .map((item) => ({ ...item, bytesText: formatBytes(item.bytes) }))

  const summary = { totalBytes, totalFiles, areas, top }
  return {
    generatedAt,
    home,
    generatedText: formatStamp(generatedAt),
    totals: {
      bytes: totalBytes,
      files: totalFiles,
      bytesText: formatBytes(totalBytes),
      filesText: formatCount(totalFiles),
      areas: areas.filter((area) => area.bytes > 0).length,
    },
    areas,
    top,
    recommendations: diskRecommendations(summary),
  }
}

function basename(value) {
  const text = asText(value)
  if (text === '') return ''
  return text.split(/[\\/]/).filter((part) => part !== '').pop() ?? text
}

/** Короткий путь для человека: домашний каталог заменяется на `~`. */
export function displayPath(home, path) {
  const root = asText(home).replace(/[\\/]+$/, '')
  const full = asText(path).replace(/[\\/]+$/, '')
  if (full === '') return ''
  if (root !== '' && (full === root || full.toLowerCase().startsWith(`${root.toLowerCase()}\\`) || full.toLowerCase().startsWith(`${root.toLowerCase()}/`))) {
    const rest = full.slice(root.length).replace(/^[\\/]+/, '')
    return rest === '' ? '~' : `~/${rest.replace(/\\/g, '/')}`
  }
  return full
}

/**
 * Рекомендации по уборке — только текст. Ни одна не выполняется плагином:
 * удаление остаётся решением владельца и делается вручную по чек-листу сессий.
 * @param {{ totalBytes: number, totalFiles: number, areas: object[], top: object[] }} summary
 * @returns {{ tone: 'ok'|'info'|'warn', text: string }[]}
 */
export function diskRecommendations(summary) {
  const areas = Array.isArray(summary?.areas) ? summary.areas : []
  const total = Math.max(0, asNumber(summary?.totalBytes))
  const top = Array.isArray(summary?.top) ? summary.top : []
  const find = (key) => areas.find((area) => area?.key === key) ?? { bytes: 0, files: 0, share: 0 }
  const mirror = find('mirror')
  const quarantine = find('quarantine')
  const sessions = find('sessions')
  const attachments = find('attachments')
  const backups = find('backups')
  const recommendations = []

  if (mirror.bytes >= 1024 * 1024 * 1024 || mirror.share >= 0.5) {
    recommendations.push({
      tone: 'info',
      text: `Зеркало dsh-sync занимает ${formatBytes(mirror.bytes)} (${formatShare(mirror.share)} от общего). Это копия сессий для переноса: плагин её не удаляет. Чистить — только вручную после проверки синхронизации.`,
    })
  }
  if (quarantine.bytes > 0) {
    recommendations.push({
      tone: 'info',
      text: `В карантине ${formatBytes(quarantine.bytes)} (${formatCount(quarantine.files)} файлов) — это восстановимый архив удалённых сессий. Удалять только после сверки, карантин страхует от потери.`,
    })
  } else {
    recommendations.push({
      tone: 'ok',
      text: 'Карантин пуст — восстановимого архива удалённых сессий сейчас нет.',
    })
  }
  if (sessions.bytes >= 500 * 1024 * 1024) {
    recommendations.push({
      tone: 'info',
      text: `Журналы сессий занимают ${formatBytes(sessions.bytes)} (${formatCount(sessions.files)} файлов). Часть сессий можно перевести в локальные или заархивировать — по правилам сессий.`,
    })
  }
  if (attachments.bytes >= 200 * 1024 * 1024) {
    recommendations.push({
      tone: 'info',
      text: `Вложения занимают ${formatBytes(attachments.bytes)} (${formatCount(attachments.files)} файлов). Старые можно перенести в архив вручную: отчёт их не трогает.`,
    })
  }
  if (backups.bytes >= 2 * 1024 * 1024 * 1024) {
    recommendations.push({
      tone: 'warn',
      text: `Бэкапы занимают ${formatBytes(backups.bytes)}. Держите 1–2 последних среза и один выносной архив; старые удаляйте осознанно.`,
    })
  }
  const largest = top[0]
  if (largest !== undefined && largest.bytes >= 200 * 1024 * 1024) {
    recommendations.push({
      tone: 'warn',
      text: `Крупнейший файл — ${largest.displayPath} (${formatBytes(largest.bytes)}). Проверьте, нужен ли он на диске: это может быть старый бэкап или раздутый журнал.`,
    })
  }
  if (total === 0) {
    recommendations.push({
      tone: 'ok',
      text: 'Объёмы не найдены: каталоги DSH ещё не созданы или отчёт не смог их прочитать.',
    })
  } else if (total >= 5 * 1024 * 1024 * 1024) {
    recommendations.push({
      tone: 'warn',
      text: `Суммарно под DSH занято ${formatBytes(total)}. Это повод разобрать зеркало и бэкапы по чек-листу, а не удалять вслепую.`,
    })
  } else {
    recommendations.push({
      tone: 'ok',
      text: `Суммарно под DSH занято ${formatBytes(total)} — поводов для срочной уборки нет.`,
    })
  }
  recommendations.push({
    tone: 'ok',
    text: 'Отчёт только читает размеры: файлы и каталоги не создаются, не перемещаются и не удаляются.',
  })
  return recommendations
}
