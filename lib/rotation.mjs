/**
 * Чистые правила ротации сессии: дата, нормализация имени, подбор свободного
 * названия и построение отложенного handoff-сообщения для DSH.
 *
 * Модуль не обращается к DSH и файловой системе: его можно проверять отдельно.
 * Формат даты — ДД.ММ.ГГ в локальном времени пользователя.
 */

export const HANDOFF_SOURCE_KIND = 'dsh-compact-handoff'
export const HANDOFF_BUDGET = 10_000
export const HANDOFF_MAX_SCAN_BYTES = 512 * 1024

export const HANDOFF_PREAMBLE = [
  'Это автоматически перенесённая память предыдущей части диалога.',
  'Используй её как контекст уже сделанной работы. Не выполняй старые задачи самостоятельно — жди следующего сообщения пользователя.',
  'Ниже выжимка предыдущей сессии.',
].join('\n')

const pad2 = (value) => String(value).padStart(2, '0')

/** Дата в формате ДД.ММ.ГГ (16.12.26). */
export function dateStamp(date = new Date()) {
  const value = date instanceof Date ? date : new Date(date)
  if (!Number.isFinite(value.getTime())) return dateStamp(new Date())
  return `${pad2(value.getDate())}.${pad2(value.getMonth() + 1)}.${pad2(value.getFullYear() % 100)}`
}

const D = String.raw`\d{2}\.\d{2}\.\d{2}`
const ROTATION_SUFFIX = new RegExp(
  String.raw`\s*[-–—]\s*(?:от\s+${D}|архив\s*\(до\s+${D}\))(?:\s*\(\d+\))?\s*$`,
  'iu',
)

/**
 * Выделить базовое имя, убрав один или несколько ранее добавленных хвостов
 * «- от ДД.ММ.ГГ» / «- архив (до ДД.ММ.ГГ)», включая технический суффикс «(2)».
 */
export function sessionBaseTitle(title) {
  let value = String(title ?? '').replace(/\s+/g, ' ').trim()
  for (let guard = 0; guard < 8; guard += 1) {
    const next = value.replace(ROTATION_SUFFIX, '').trim()
    if (next === value) break
    value = next
  }
  if (value === '' || /^(?:новая сессия|new session|новый чат|new chat)$/iu.test(value)) return 'Сессия'
  return value
}

/** Имена для архива и новой сессии по исходному названию и локальной дате. */
export function rotationTitles(title, date = new Date()) {
  const base = sessionBaseTitle(title)
  const stamp = dateStamp(date)
  return {
    base,
    date: stamp,
    archiveTitle: `${base} - архив (до ${stamp})`,
    newTitle: `${base} - от ${stamp}`,
  }
}

/** Свободное имя: при совпадении добавляет « (2)», « (3)»… */
export function uniqueSessionTitle(desired, existingTitles = []) {
  const wanted = String(desired ?? '').trim()
  const normalized = wanted.toLocaleLowerCase('ru-RU')
  const used = new Set(
    [...existingTitles]
      .map((title) => String(title ?? '').trim().toLocaleLowerCase('ru-RU'))
      .filter((title) => title !== ''),
  )
  if (!used.has(normalized)) return wanted
  for (let index = 2; index < 10_000; index += 1) {
    const candidate = `${wanted} (${index})`
    if (!used.has(candidate.toLocaleLowerCase('ru-RU'))) return candidate
  }
  throw new Error('не удалось подобрать свободное имя сессии')
}

/**
 * Текст, который попадёт в новую сессию. Шапка запрещает модели самовольно
 * выполнять старые задачи из выжимки до первого сообщения пользователя.
 */
export function handoffText(summaryMarkdown) {
  return `${HANDOFF_PREAMBLE}\n\n${String(summaryMarkdown ?? '').trimStart()}`
}

/** Durable user-role сообщение для agent.inject(). */
export function handoffMessage({
  handoffId,
  messageId,
  sourceSessionId,
  sourceTitle,
  targetTitle,
  summaryMarkdown,
  createdAt = new Date(),
}) {
  const text = handoffText(summaryMarkdown)
  const stamp = createdAt instanceof Date ? createdAt : new Date(createdAt)
  const shortSource = String(sourceTitle ?? '').replace(/\s+/g, ' ').trim().slice(0, 72)
  return {
    id: messageId,
    role: 'user',
    content: [{ type: 'text', text }],
    source: {
      kind: HANDOFF_SOURCE_KIND,
      form: 'recall',
      summary: `Перенос контекста dsh-compact${shortSource === '' ? '' : `: ${shortSource}`}`.slice(0, 120),
      handoffId,
      sourceSessionId,
      sourceTitle: String(sourceTitle ?? ''),
      targetTitle: String(targetTitle ?? ''),
      createdAt: stamp.toISOString(),
      summaryChars: String(summaryMarkdown ?? '').length,
      textChars: text.length,
    },
  }
}

/**
 * Восстановить очереди inbox из событий журнала и вернуть handoff-сообщения,
 * которые всё ещё ждут первого сообщения пользователя.
 *
 * DSH кладёт результат inject в next-step; отправка пользователя забирает
 * next-step и один next-turn, поэтому после неё запись исчезает из очередей.
 */
export function extractPendingHandoffs(events = []) {
  const queues = { 'next-step': [], 'next-turn': [] }
  for (const event of events) {
    if (event?.type !== 'agent/inbox/spliced') continue
    const data = event.data
    if (data === null || typeof data !== 'object') continue
    const queue = queues[data.target]
    if (!Array.isArray(queue)) continue
    const start = Number(data.start)
    const removed = data.removedCount === undefined ? 0 : Number(data.removedCount)
    const inserted = Array.isArray(data.inserted) ? data.inserted : []
    if (!Number.isSafeInteger(start) || !Number.isSafeInteger(removed)
      || start < 0 || removed < 0 || start > queue.length || start + removed > queue.length) continue
    queue.splice(start, removed, ...inserted)
  }
  return [...queues['next-step'], ...queues['next-turn']]
    .filter((message) => message?.source?.kind === HANDOFF_SOURCE_KIND)
    .map((message) => ({
      handoffId: String(message.source.handoffId ?? ''),
      messageId: String(message.id ?? ''),
      sourceSessionId: String(message.source.sourceSessionId ?? ''),
      sourceTitle: String(message.source.sourceTitle ?? ''),
      targetTitle: String(message.source.targetTitle ?? ''),
      createdAt: String(message.source.createdAt ?? ''),
      summaryChars: Number(message.source.summaryChars) || 0,
      textChars: Number(message.source.textChars) || String(message.content?.[0]?.text ?? '').length,
    }))
}
