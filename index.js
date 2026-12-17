/**
 * Host-часть `dsh-compact`.
 *
 * Читает журнал сессии DSH с диска и отдаёт экстрактивную выжимку диалога:
 * без нейросети, без сети, полностью локально. Наружу выставлены инструмент
 * агента `dialog_compact` и два POST-маршрута для карточки в настройках:
 *
 * - `/api/dsh-compact/state`   — какие сессии есть, где журнал, настройки;
 * - `/api/dsh-compact/preview` — построить выжимку (и при `save: true`
 *   записать её в `~/.dsh/dsh-compact/<session-id>.md`).
 *
 * Вся логика сжатия живёт в `lib/compact.mjs` и не зависит от DSH.
 */
import { readFileSync } from 'node:fs'
import { mkdir, open, readFile, readdir, stat, writeFile } from 'node:fs/promises'
import { randomUUID } from 'node:crypto'
import { homedir } from 'node:os'
import { join } from 'node:path'

import {
  DEFAULT_BUDGET,
  MAX_BUDGET,
  MIN_BUDGET,
  ZSTD_AVAILABLE,
  clampBudget,
  compactLog,
  compactLogBudgets,
  decompressLog,
  extractTitleFromText,
  parseJsonl,
  summaryFileName,
  withCopyPreamble,
} from './lib/compact.mjs'
import {
  HANDOFF_BUDGET,
  HANDOFF_MAX_SCAN_BYTES,
  HANDOFF_SOURCE_KIND,
  extractPendingHandoffs,
  handoffMessage,
  rotationTitles,
  uniqueSessionTitle,
} from './lib/rotation.mjs'
import {
  deleteHandoffRecord,
  listHandoffRecords,
  saveHandoffRecord,
} from './lib/handoff-journal.mjs'
import {
  DIGEST_SESSION_LIMIT,
  DISK_TOP,
  EXPORT_MAX_CHARS,
  EXPORT_MAX_CHARS_LIMIT,
  EXPORT_MESSAGE_CLIP,
  EXPORT_MIN_CHARS,
  PERIODS,
  buildDigest,
  buildDiskReport,
  buildExport,
  clampInt,
  displayPath,
  periodRange,
} from './lib/report.mjs'

export const name = 'dsh-compact'
export const inject = ['tools', 'sessionPersistence', 'connection']

const STATE_PATH = '/api/dsh-compact/state'
const PREVIEW_PATH = '/api/dsh-compact/preview'
const DIGEST_PATH = '/api/dsh-compact/digest'
const EXPORT_PATH = '/api/dsh-compact/export'
const DISK_PATH = '/api/dsh-compact/disk'
const ACTION_PATH = '/api/dsh-compact/action'
const ROTATION_ACTIONS = new Set(['compress', 'archive', 'new', 'delete'])

/** Предел размера сжатого журнала: защита от случайного гигантского файла. */
const MAX_LOG_BYTES = 192 * 1024 * 1024
/** Сколько байт начала журнала читать ради заголовка сессии. */
const TITLE_PREFIX_BYTES = 96 * 1024
/** Сколько последних сессий показывать в карточке. */
const SESSION_LIMIT = 25
/** Сколько журналов дайджест реально читает: остальные идут только в счётчики. */
const DIGEST_READ_LIMIT = DIGEST_SESSION_LIMIT
/** Сколько журналов дайджеста читать одновременно: компромисс скорости и памяти. */
const DIGEST_CONCURRENCY = 3
/** Окно чтения журнала для дайджеста: итоги ищутся в конце сессии. */
const DIGEST_LOG_WINDOW = 6 * 1024 * 1024
/** Общий бюджет чтения журналов на один дайджест: страница не должна «висеть». */
const DIGEST_TOTAL_BYTES = 36 * 1024 * 1024
/** Какие файлы попадают в топ отчёта по диску и сколько кандидатов держать. */
const DISK_MIN_TOP_BYTES = 1024 * 1024
const DISK_TOP_CANDIDATES = 400
/** Предел обхода файлов по всем областям: отчёт не должен висеть на гигантском диске. */
const DISK_SCAN_FILE_LIMIT = 120_000
const DISK_SCAN_DEPTH = 40

let VERSION = '1.0.0'
try {
  VERSION = JSON.parse(readFileSync(new URL('./package.json', import.meta.url), 'utf8')).version ?? VERSION
} catch {
  // версия — только для отображения
}

const asString = (value) => (typeof value === 'string' ? value : '')

/** DSH home: та же папка, что используют остальные части DSH. */
export function dshHome() {
  const configured = asString(process.env.DSH_HOME).trim()
  if (configured !== '') return configured
  return join(homedir(), '.dsh')
}

/** Нормализация пути для сравнения: регистр и разделители не важны. */
function normalizePath(value) {
  return String(value).replace(/\//g, '\\').replace(/\\+$/, '').toLowerCase()
}

function samePath(a, b) {
  if (a === '' || b === '') return false
  return normalizePath(a) === normalizePath(b)
}

function messageOf(error) {
  return error instanceof Error ? error.message : String(error)
}

function json(value, status = 200) {
  return new Response(JSON.stringify(value), {
    status,
    headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' },
  })
}

async function parseBody(request) {
  try {
    return (await request.json()) ?? {}
  } catch {
    return {}
  }
}

function isSubagent(header) {
  return header?.origin === 'subagent' || Number(header?.delegationDepth) > 0
}

function compareSessions(left, right) {
  const a = left.updatedAt || left.createdAt
  const b = right.updatedAt || right.createdAt
  if (b !== a) return b - a
  if ((right.eventCount ?? 0) !== (left.eventCount ?? 0)) return (right.eventCount ?? 0) - (left.eventCount ?? 0)
  return right.createdAt - left.createdAt
}

/**
 * Все сессии, которые видит сам DSH: `sessionPersistence.list()` отдаёт
 * заголовок и путь к журналу, поэтому обходить каталог вручную не нужно.
 * «Свежесть» определяется mtime журнала — сессия дописывается по ходу работы.
 */
async function listSessions(ctx) {
  const persistence = ctx.get('sessionPersistence')
  if (persistence === undefined || persistence === null || typeof persistence.list !== 'function') {
    throw new Error('сервис sessionPersistence недоступен: плагин не может перечислить сессии')
  }
  const snapshots = await persistence.list()
  const sessions = []
  for (const snapshot of snapshots ?? []) {
    const header = snapshot?.header
    if (header === null || header === undefined || typeof header !== 'object') continue
    const id = asString(header.id)
    const path = asString(snapshot?.location?.path)
    if (id === '' || path === '') continue
    sessions.push({
      id,
      path,
      cwd: asString(header.cwd),
      createdAt: Number(header.createdAt) || 0,
      updatedAt: 0,
      sizeBytes: Number(snapshot?.sizeBytes) || 0,
      eventCount: Number(snapshot?.eventCount) || 0,
      root: !isSubagent(header),
      origin: asString(header.origin),
      agentPreset: asString(header.agentPreset),
    })
  }
  await Promise.all(sessions.map(async (session) => {
    try {
      session.updatedAt = (await stat(session.path)).mtimeMs
      session.readable = true
    } catch {
      session.updatedAt = 0
      session.readable = false
    }
  }))
  // Нематериализованные сессии (журнала ещё нет) пропускаем: выбрать их
  // значило бы пообещать выжимку, которую не из чего строить.
  const readable = sessions.filter((session) => session.readable)
  readable.sort(compareSessions)
  return readable
}

/**
 * Заголовок сессии (`session/title`) может меняться по ходу работы: DSH сначала
 * пишет предварительное имя (первое сообщение), затем настоящее. Ищем последнее
 * событие окнами от конца файла (1, 4, 16, 64 МБ), поэтому список показывает
 * актуальное название, а не первое сообщение.
 */
const ZSTD_MAGIC_BYTES = [0x28, 0xb5, 0x2f, 0xfd]
const TITLE_CACHE_LIMIT = 300
const titleCache = new Map()

function titleFromWindow(bytes) {
  if (!Buffer.isBuffer(bytes) || bytes.length === 0) return ''
  let from = -1
  for (let index = 0; index + 4 <= bytes.length; index += 1) {
    if (ZSTD_MAGIC_BYTES.every((value, offset) => bytes[index + offset] === value)) { from = index; break }
  }
  const view = from === -1 ? bytes : bytes.subarray(from)
  try {
    return extractTitleFromText(view.length >= 4 && ZSTD_MAGIC_BYTES.every((value, offset) => view[offset] === value)
      ? decompressLog(view)
      : view.toString('utf8'))
  } catch {
    return ''
  }
}

async function readRange(path, start, end) {
  const handle = await open(path, 'r')
  try {
    const length = Math.max(0, end - start)
    if (length === 0) return Buffer.alloc(0)
    const buffer = Buffer.alloc(length)
    await handle.read(buffer, 0, length, start)
    return buffer
  } finally {
    await handle.close().catch(() => {})
  }
}

async function readTitle(path) {
  let info
  try {
    info = await stat(path)
  } catch {
    return ''
  }
  if (!info.isFile() || info.size <= 0) return ''
  const cached = titleCache.get(path)
  if (cached !== undefined && cached.mtimeMs === info.mtimeMs && cached.size === info.size) return cached.title
  let title = ''
  try {
    let window = 1024 * 1024
    while (true) {
      const start = Math.max(0, info.size - window)
      const bytes = await readRange(path, start, info.size)
      title = titleFromWindow(bytes)
      if (title !== '' || start === 0) break
      window *= 4
    }
  } catch {
    title = ''
  }
  if (titleCache.size >= TITLE_CACHE_LIMIT) {
    const oldest = titleCache.keys().next()
    if (!oldest.done) titleCache.delete(oldest.value)
  }
  titleCache.set(path, { mtimeMs: info.mtimeMs, size: info.size, title })
  return title
}

async function attachTitles(sessions, limit) {
  const top = sessions.slice(0, limit)
  await Promise.all(top.map(async (session) => {
    session.title = await readTitle(session.path)
  }))
  return top
}

/**
 * Найти нужную сессию: явный id, иначе последняя сессия проекта. Путь проекта
 * берётся из заголовка сессии, в которой вызван инструмент; если контекст
 * вызова недоступен — просто последняя сессия.
 */
function resolveSession(sessions, explicitId, calling) {
  const wanted = asString(explicitId).trim()
  if (wanted !== '') return sessions.find((session) => session.id === wanted)

  const cwd = asString(calling?.cwd)
  let pool = sessions
  if (cwd !== '') {
    const scoped = sessions.filter((session) => samePath(session.cwd, cwd))
    if (scoped.length > 0) pool = scoped
  }
  const roots = pool.filter((session) => session.root)
  const ranked = (roots.length > 0 ? roots : pool).slice().sort(compareSessions)
  return ranked[0]
}

function describeSession(session, archived = false) {
  return {
    id: session.id,
    title: session.title ?? '',
    path: session.path,
    cwd: session.cwd,
    createdAt: session.createdAt,
    updatedAt: session.updatedAt,
    sizeBytes: session.sizeBytes,
    eventCount: session.eventCount,
    root: session.root,
    archived,
  }
}

/** Прочитать актуальные названия всех сессий: нужно для уникальности имён. */
async function listTitledSessions(ctx) {
  const sessions = await listSessions(ctx)
  await attachTitles(sessions, sessions.length)
  return sessions
}

/** Найти рабочее пространство сессии и реестр архивных меток. */
function workspaceState(ctx) {
  const registry = ctx.get('workspaceRegistry')
  const workspaces = typeof registry?.list === 'function' ? registry.list() : []
  const archived = new Set(Array.isArray(registry?.archivedSessionIds) ? registry.archivedSessionIds : [])
  return { registry, workspaces: Array.isArray(workspaces) ? workspaces : [], archived }
}

/** Сессия с отложенным handoff: небольшой журнал переигрывается без запуска модели. */
async function readPendingHandoffs(ctx, sessions, records = []) {
  const query = ctx.get('sessionQuery')
  const found = []
  const scanned = new Map()
  for (const session of sessions) {
    if (session.root === false || session.readable === false) continue
    if (Number(session.sizeBytes) > HANDOFF_MAX_SCAN_BYTES) continue
    let events
    try {
      if (query !== undefined && typeof query.readSession === 'function') {
        events = (await query.readSession(session.id))?.events
      } else if (Number(session.sizeBytes) <= HANDOFF_MAX_SCAN_BYTES) {
        events = parseJsonl(decompressLog(await readFile(session.path)))
      }
    } catch {
      events = undefined
    }
    const pending = extractPendingHandoffs(Array.isArray(events) ? events : [])
    if (pending.length === 0) continue
    const title = session.title ?? await readTitle(session.path)
    scanned.set(session.id, pending)
    for (const item of pending) {
      found.push({
        sessionId: session.id,
        title,
        cwd: session.cwd,
        ...item,
      })
    }
  }
  // Завершённый локальный журнал больше не нужен, когда handoff забрали
  // первым сообщением или сессию удалили. Незавершённые записи сохраняем.
  for (const record of records) {
    if (record.status === 'delivered' && !scanned.has(record.targetSessionId)) {
      await deleteHandoffRecord(dshHome(), record.id).catch(() => false)
    }
  }
  return found
}

/** Доступность плагина для карточки: сессии, пути, настройки. */
async function readState(ctx) {
  const sessions = await listSessions(ctx)
  const withTitles = await attachTitles(sessions, SESSION_LIMIT)
  const { archived } = workspaceState(ctx)
  const records = await listHandoffRecords(dshHome()).catch(() => [])
  const pendingHandoffs = await readPendingHandoffs(ctx, sessions, records)
  const latest = withTitles[0]
  const projectSessions = latest === undefined
    ? 0
    : sessions.filter((session) => samePath(session.cwd, latest.cwd)).length
  // Источник трат необязателен: в state отдаём только статус, без карты записей.
  const expenses = await readExpensesArchive()
  return {
    ok: true,
    version: VERSION,
    zstd: ZSTD_AVAILABLE,
    home: dshHome(),
    journalRoot: join(dshHome(), 'sessions'),
    saveDir: downloadsDir(),
    expenses: describeExpenses(expenses),
    settings: { budget: DEFAULT_BUDGET, minBudget: MIN_BUDGET, maxBudget: MAX_BUDGET },
    total: sessions.length,
    project: latest?.cwd ?? '',
    projectSessions,
    latest: latest === undefined ? null : describeSession(latest),
    sessions: withTitles.map((session) => describeSession(session, archived.has(session.id))),
    pendingHandoffs,
    unfinishedHandoffs: records
      .filter((record) => record.status !== 'delivered')
      .map((record) => ({
        id: record.id,
        sourceSessionId: record.sourceSessionId,
        sourceTitle: record.sourceTitle,
        targetSessionId: record.targetSessionId,
        targetTitle: record.targetTitle,
        status: record.status,
        createdAt: record.createdAt,
      })),
  }
}

async function readLog(path) {
  const info = await stat(path)
  if (info.size > MAX_LOG_BYTES) {
    throw new Error(`журнал сессии слишком большой: ${info.size} байт (предел ${MAX_LOG_BYTES})`)
  }
  return readFile(path)
}

/**
 * Папка загрузок пользователя. В тестах и для нестандартных установок её
 * можно переопределить переменной DSH_COMPACT_DOWNLOAD_DIR.
 */
export function downloadsDir() {
  const override = asString(process.env.DSH_COMPACT_DOWNLOAD_DIR).trim()
  if (override !== '') return override
  return join(homedir(), 'Downloads')
}

/** Безопасное имя файла для полного экспорта сессии (`<session-id>.md`). */
function safeFileName(sessionId) {
  const cleaned = asString(sessionId).replace(/[^A-Za-z0-9._-]+/g, '_').slice(0, 120)
  return cleaned === '' ? 'session' : cleaned
}

/**
 * Записать пару выжимок в Downloads: выбранный пользователем лимит и
 * фиксированный максимум 200 000 символов. Имя — название сессии + лимит.
 */
async function saveSummaryFiles(title, entries) {
  const directory = downloadsDir()
  await mkdir(directory, { recursive: true })
  const used = new Set()
  const files = []
  for (let index = 0; index < entries.length; index += 1) {
    const entry = entries[index]
    let name = summaryFileName(title, entry.budget)
    if (used.has(name.toLowerCase())) {
      const stem = name.slice(0, -3)
      name = `${stem} (${index + 1}).md`
    }
    used.add(name.toLowerCase())
    const path = join(directory, name)
    await writeFile(path, entry.markdown, 'utf8')
    files.push({ budget: entry.budget, name, path, chars: entry.chars })
  }
  return { directory, files }
}

/**
 * Построить выжимку: выбрать сессию, прочитать журнал, сжать и при желании
 * сохранить результат на диск.
 */
async function buildPreview(ctx, payload, calling, options = {}) {
  const explicitId = asString(payload?.sessionId).trim()
  const budget = clampBudget(payload?.budget ?? DEFAULT_BUDGET)
  // Кнопка «Сжать» сохраняет файлы всегда; явный save:false оставляет только
  // предпросмотр. Инструмент агента без save файлы не создаёт.
  const save = options.autoSave === true ? payload?.save !== false : payload?.save === true

  const sessions = await listSessions(ctx)
  if (sessions.length === 0) throw new Error('сессии не найдены: журналов в ~/.dsh/sessions пока нет')
  const target = resolveSession(sessions, explicitId, calling)
  if (target === undefined) {
    throw new Error(explicitId === '' ? 'не удалось выбрать сессию' : `сессия «${explicitId}» не найдена`)
  }

  const bytes = await readLog(target.path)
  const title = target.title ?? await readTitle(target.path)
  const results = compactLogBudgets(bytes, save ? [budget, MAX_BUDGET] : [budget], {
    sessionId: target.id,
    title,
  })
  const result = results[0]
  const markdown = withCopyPreamble(result.markdown)

  const response = {
    ok: true,
    sessionId: target.id,
    title: title ?? '',
    markdown,
    summary: result.markdown,
    before: result.before,
    after: result.after,
    stats: result.stats,
  }
  if (save) {
    const maximum = results[1]
    const entries = options.omitShortFile === true
      ? [{ budget: MAX_BUDGET, markdown: withCopyPreamble(maximum.markdown), chars: maximum.after }]
      : [
          { budget, markdown, chars: result.after },
          { budget: MAX_BUDGET, markdown: withCopyPreamble(maximum.markdown), chars: maximum.after },
        ]
    const saved = await saveSummaryFiles(title, entries)
    response.downloadDir = saved.directory
    response.files = saved.files
    response.savedPath = saved.files[0].path
    response.savedPaths = saved.files.map((file) => file.path)
    response.maxAfter = maximum.after
  }
  return response
}

/** Сессия, из которой вызван инструмент: её cwd задаёт «проект». */
function callingSession(exec) {
  try {
    const session = exec?.agent?.session
    return {
      id: asString(session?.id),
      cwd: asString(session?.header?.cwd),
    }
  } catch {
    return { id: '', cwd: '' }
  }
}

// --- дайджест дня ----------------------------------------------------------

/**
 * Адрес архива расходов `dsh-expenses`. Соседний плагин не обязателен:
 * путь фиксирован контрактом самого dsh-expenses (`index.js`: `dshHome()` +
 * `dsh-expenses/sessions.json`), а `dsh.profile.files` он не объявляет —
 * в манифесте только `dsh.profile.settings` для курсов и бюджета. Поэтому
 * читаем старый путь напрямую; если dsh-expenses появится с объявлением,
 * здесь достаточно будет подставить объявленный путь.
 */
function expensesArchivePath() {
  return join(dshHome(), 'dsh-expenses', 'sessions.json')
}

/** Причины, о которых стоит сказать в лог один раз: битый или недоступный файл. */
const warnedExpensesReasons = new Set()

/**
 * Прочитать архив расходов `dsh-expenses` — только чтение и без зависимости
 * от соседнего плагина. Любая проблема (нет файла, битый JSON, нет прав)
 * возвращает `available: false` с причиной и пустыми данными, не бросая
 * исключение: остальные разделы дайджеста обязаны работать.
 *
 * @returns {Promise<{available: boolean, reason: string, sourcePath: string, records: number, sessions: Record<string, { costUsd: number, subagent: boolean }>}>}
 */
export async function readExpensesArchive() {
  const sourcePath = expensesArchivePath()
  const result = { available: false, reason: '', sourcePath, records: 0, sessions: {} }
  let text
  try {
    text = await readFile(sourcePath, 'utf8')
  } catch (error) {
    const code = typeof error?.code === 'string' ? error.code : ''
    result.reason = code === 'ENOENT' ? 'missing' : (code === 'EACCES' || code === 'EPERM' ? 'denied' : 'unreadable')
    warnExpensesOnce(result.reason, sourcePath)
    return result
  }
  let parsed
  // Архив пишет Node без BOM, но файл могли поправить вручную: BOM не ошибка.
  const jsonText = text.charCodeAt(0) === 0xfeff ? text.slice(1) : text
  try {
    parsed = JSON.parse(jsonText)
  } catch {
    result.reason = 'invalid'
    warnExpensesOnce(result.reason, sourcePath)
    return result
  }
  const rows = parsed !== null && typeof parsed === 'object'
    && parsed.sessions !== null && typeof parsed.sessions === 'object'
    ? parsed.sessions
    : null
  if (rows === null || Array.isArray(rows)) {
    result.reason = 'invalid'
    warnExpensesOnce(result.reason, sourcePath)
    return result
  }
  for (const [id, row] of Object.entries(rows)) {
    if (row === null || typeof row !== 'object') continue
    result.sessions[id] = {
      costUsd: Number(row.costUsd) || 0,
      subagent: row.subagent === true,
    }
  }
  result.available = true
  result.records = Object.keys(result.sessions).length
  return result
}

/** Отсутствие архива — норма, о нём не шумим; битый/недоступный — один warn. */
function warnExpensesOnce(reason, sourcePath) {
  if (reason === 'missing') return
  const key = reason === 'invalid' ? 'invalid' : 'unreadable'
  if (warnedExpensesReasons.has(key)) return
  warnedExpensesReasons.add(key)
  const problem = key === 'invalid' ? 'повреждён (битый JSON)' : 'недоступен для чтения'
  console.warn(`[dsh-compact] архив расходов dsh-expenses ${problem}: ${sourcePath}`)
}

/** Обойти элементы с ограничением параллельности: журналы бывают тяжёлыми. */
async function mapLimit(items, limit, worker) {
  const list = Array.isArray(items) ? items : []
  const results = new Array(list.length)
  let next = 0
  const workers = Array.from({ length: Math.max(1, Math.min(limit, list.length)) }, async () => {
    while (next < list.length) {
      const index = next
      next += 1
      results[index] = await worker(list[index], index)
    }
  })
  await Promise.all(workers)
  return results
}

/**
 * Прочитать журнал для дайджеста: целиком маленький, а большой — только
 * хвостом. Выжимке нужны последние шаги сессии, поэтому окно в 6 МБ даёт
 * итоги, но не заставляет страницу разворачивать журнал на десятки мегабайт.
 * Для zstd окно сдвигается к первому полному кадру, для JSONL — к строке.
 */
async function readDigestLog(path) {
  const info = await stat(path)
  if (!info.isFile() || info.size <= 0) return Buffer.alloc(0)
  if (info.size <= DIGEST_LOG_WINDOW) return readFile(path)
  const bytes = await readRange(path, info.size - DIGEST_LOG_WINDOW, info.size)
  for (let index = 0; index + 4 <= bytes.length; index += 1) {
    if (ZSTD_MAGIC_BYTES.every((value, offset) => bytes[index + offset] === value)) {
      return bytes.subarray(index)
    }
  }
  const lineEnd = bytes.indexOf(0x0a)
  return lineEnd >= 0 ? bytes.subarray(lineEnd + 1) : Buffer.alloc(0)
}

/**
 * Собрать дайджест: сессии периода, их итоги из выжимки, траты из архива
 * расходов и счётчики субагентов. Читаются только последние
 * `DIGEST_READ_LIMIT` журналов — остальные попадают в счётчики без итогов.
 */
async function buildDigestReport(ctx, payload) {
  const requested = asString(payload?.period)
  const period = PERIODS.includes(requested) ? requested : 'today'
  const now = Date.now()
  const range = periodRange(period, now)

  const sessions = await listSessions(ctx)
  const active = sessions
    .filter((session) => {
      const activityAt = session.updatedAt || session.createdAt
      return activityAt >= range.from && activityAt < range.to
    })
    .sort(compareSessions)

  const toRead = active.slice(0, DIGEST_READ_LIMIT)
  // Бюджет чтения общий: восемь гигантских журналов подряд не должны
  // превращать дайджест в минуту ожидания.
  let budgetLeft = DIGEST_TOTAL_BYTES
  const plan = []
  for (const session of toRead) {
    if (budgetLeft <= 0) break
    plan.push(session)
    budgetLeft -= Math.max(1, Math.min(session.sizeBytes || 0, DIGEST_LOG_WINDOW))
  }

  const summaries = new Map()
  await mapLimit(plan, DIGEST_CONCURRENCY, async (session) => {
    try {
      const bytes = await readDigestLog(session.path)
      if (bytes.length === 0) return
      const title = session.title || await readTitle(session.path)
      const result = compactLog(bytes, { budget: 700, sessionId: session.id, title })
      summaries.set(session.id, { title, summary: result.markdown })
    } catch {
      // Нечитаемый журнал не должен ронять весь дайджест: сессия останется
      // в счётчиках, но без строки «итог».
    }
  })
  for (const session of active) {
    const entry = summaries.get(session.id)
    if (entry === undefined) continue
    if (entry.title !== '') session.title = entry.title
    session.summary = entry.summary
  }

  const expenses = await readExpensesArchive()
  const digest = buildDigest({ period, now, sessions: active, expenses })
  return {
    ...digest,
    expenses: describeExpenses(expenses),
    expensesRecords: expenses.records,
    journalsRead: plan.length,
    journalsSkipped: toRead.length - plan.length,
  }
}

/** Короткий статус источника трат для ответов `/digest` и `/state`. */
function describeExpenses(expenses) {
  return {
    available: expenses.available === true,
    reason: asString(expenses.reason),
    sourcePath: asString(expenses.sourcePath),
    records: Number(expenses.records) || 0,
  }
}

// --- полный экспорт сессии -------------------------------------------------

/** Собрать полный Markdown-экспорт выбранной сессии. */
async function buildSessionExport(ctx, payload, calling) {
  const explicitId = asString(payload?.sessionId).trim()
  const sessions = await listSessions(ctx)
  if (sessions.length === 0) throw new Error('сессии не найдены: журналов в ~/.dsh/sessions пока нет')
  const target = resolveSession(sessions, explicitId, calling)
  if (target === undefined) {
    throw new Error(explicitId === '' ? 'не удалось выбрать сессию' : `сессия «${explicitId}» не найдена`)
  }

  const bytes = await readLog(target.path)
  const text = decompressLog(bytes)
  const { events, skipped } = parseJsonl(text)
  const title = target.title || await readTitle(target.path)
  const result = buildExport({
    events,
    header: {
      id: target.id,
      title,
      createdAt: target.createdAt,
      updatedAt: target.updatedAt,
      cwd: target.cwd,
    },
    maxChars: clampInt(payload?.maxChars, EXPORT_MAX_CHARS, EXPORT_MIN_CHARS, EXPORT_MAX_CHARS_LIMIT),
    messageClip: clampInt(payload?.messageClip, EXPORT_MESSAGE_CLIP, 200, 20_000),
    journalBytes: bytes.length,
  })
  return {
    ok: true,
    sessionId: target.id,
    title,
    fileName: `${safeFileName(target.id)}.md`,
    skipped,
    ...result,
  }
}

// --- гигиена диска ---------------------------------------------------------

/** Каталог бэкапов: `E:\_dsh_backup` на рабочей машине, переопределяется env. */
function backupRoot() {
  const configured = asString(process.env.DSH_BACKUP_DIR).trim()
  if (configured !== '') return configured
  if (process.platform === 'win32') return 'E:\\_dsh_backup'
  return join(homedir(), '_dsh_backup')
}

/**
 * Обойти один каталог и посчитать размер, число файлов и крупнейшие файлы.
 * Симлинки не разворачиваются, ошибки отдельных файлов игнорируются, общий
 * обход ограничен `DISK_SCAN_FILE_LIMIT` файлами.
 */
async function scanAreaPath(root, budget) {
  const area = { path: root, exists: false, bytes: 0, files: 0, top: [] }
  if (root === '') return area
  try {
    const info = await stat(root)
    if (!info.isDirectory()) return area
  } catch {
    return area
  }
  area.exists = true
  const stack = [{ dir: root, depth: 0 }]
  while (stack.length > 0) {
    if (budget.files >= DISK_SCAN_FILE_LIMIT) break
    const current = stack.pop()
    if (current.depth > DISK_SCAN_DEPTH) continue
    let entries
    try {
      entries = await readdir(current.dir, { withFileTypes: true })
    } catch {
      continue
    }
    for (const entry of entries) {
      if (budget.files >= DISK_SCAN_FILE_LIMIT) break
      const full = join(current.dir, entry.name)
      if (entry.isDirectory()) {
        stack.push({ dir: full, depth: current.depth + 1 })
        continue
      }
      if (!entry.isFile()) continue
      try {
        const info = await stat(full)
        area.files += 1
        area.bytes += info.size
        budget.files += 1
        if (info.size >= DISK_MIN_TOP_BYTES) {
          area.top.push({ path: full, bytes: info.size })
          if (area.top.length > DISK_TOP_CANDIDATES) {
            area.top.sort((left, right) => right.bytes - left.bytes)
            area.top.length = DISK_TOP_CANDIDATES
          }
        }
      } catch {
        // файл исчез между readdir и stat — просто не считаем
      }
    }
  }
  area.top.sort((left, right) => right.bytes - left.bytes)
  if (area.top.length > DISK_TOP_CANDIDATES) area.top.length = DISK_TOP_CANDIDATES
  return area
}

/** Найти каталоги с заданным именем (`_deleted`) на ограниченной глубине. */
async function findNamedDirs(root, name, depth, max, out = []) {
  if (out.length >= max || depth < 0) return out
  let entries
  try {
    entries = await readdir(root, { withFileTypes: true })
  } catch {
    return out
  }
  const wanted = name.toLowerCase()
  for (const entry of entries) {
    if (out.length >= max) break
    if (!entry.isDirectory()) continue
    const full = join(root, entry.name)
    if (entry.name.toLowerCase() === wanted) {
      out.push(full)
      continue
    }
    if (depth > 0) await findNamedDirs(full, name, depth - 1, max, out)
  }
  return out
}

/**
 * Отчёт по диску: только чтение. Области зеркала, карантина, сессий,
 * вложений, бэкапов и сохранённых выжимок — размеры, число файлов, топ-10.
 */
async function scanDisk() {
  const home = dshHome()
  const budget = { files: 0 }

  const quarantineRoots = [join(home, 'dsh-sync', 'deleted')]
  for (const root of [join(home, 'sessions'), join(home, 'dsh-sync', 'repo', 'sessions')]) {
    const found = await findNamedDirs(root, '_deleted', 4, 200)
    quarantineRoots.push(...found)
  }
  const seen = new Set()
  const quarantinePaths = []
  for (const root of quarantineRoots) {
    const key = normalizePath(root)
    if (key === '' || seen.has(key)) continue
    seen.add(key)
    quarantinePaths.push(root)
  }

  const defs = [
    { key: 'mirror', label: 'Зеркало dsh-sync', paths: [join(home, 'dsh-sync', 'repo')] },
    { key: 'quarantine', label: 'Карантин (_deleted)', paths: quarantinePaths },
    { key: 'sessions', label: 'Сессии', paths: [join(home, 'sessions')] },
    { key: 'attachments', label: 'Вложения', paths: [join(home, 'attachments')] },
    { key: 'backups', label: 'Бэкапы', paths: [backupRoot()] },
    { key: 'digests', label: 'Выжимки и отчёты', paths: [join(home, 'dsh-compact')] },
  ]

  const areas = []
  const top = []
  for (const def of defs) {
    const paths = def.paths.length > 0 ? def.paths : ['']
    const area = { key: def.key, label: def.label, path: paths[0], exists: false, bytes: 0, files: 0 }
    for (const path of paths) {
      const scanned = await scanAreaPath(path, budget)
      area.exists = area.exists || scanned.exists
      area.bytes += scanned.bytes
      area.files += scanned.files
      for (const item of scanned.top) top.push({ ...item, area: def.key })
    }
    area.displayPath = displayPath(home, paths[0])
    areas.push(area)
  }
  top.sort((left, right) => right.bytes - left.bytes)
  return buildDiskReport({
    home,
    areas,
    top: top.slice(0, DISK_TOP * 10),
    generatedAt: Date.now(),
  })
}

/** Схема успешного значения инструмента. */
// --- ротация сессии после сжатия -------------------------------------------

function requireService(ctx, key, methods = []) {
  const service = ctx.get(key)
  if (service === undefined || service === null) throw new Error(`сервис ${key} недоступен`)
  for (const method of methods) {
    if (typeof service[method] !== 'function') throw new Error(`сервис ${key}.${method} недоступен`)
  }
  return service
}

async function titledTarget(ctx, payload) {
  const sessions = await listTitledSessions(ctx)
  const target = resolveSession(sessions, asString(payload?.sessionId).trim(), undefined)
  if (target === undefined) throw new Error('сессия не найдена')
  return { sessions, target }
}

function nextActiveSession(sessions, target, archived, pendingIds) {
  return sessions.find((session) => session.id !== target.id
    && session.root !== false
    && session.readable !== false
    && samePath(session.cwd, target.cwd)
    && !archived.has(session.id)
    && !pendingIds.has(session.id)) ?? null
}

async function archiveWithRotation(ctx, target, sessions, now) {
  const { registry, archived } = workspaceState(ctx)
  if (registry === undefined || typeof registry.archiveSession !== 'function') {
    throw new Error('архивирование недоступно: сервис workspaceRegistry не поддерживает архив')
  }
  if (archived.has(target.id)) throw new Error('сессия уже находится в архиве')
  const controller = requireService(ctx, 'sessionController', ['rename'])
  const titles = rotationTitles(target.title, now)
  const archiveTitle = uniqueSessionTitle(
    titles.archiveTitle,
    sessions.filter((session) => session.id !== target.id).map((session) => session.title),
  )
  const originalTitle = target.title ?? ''
  let renamed = false
  try {
    if (originalTitle !== archiveTitle) {
      await controller.rename({ sessionId: target.id, title: archiveTitle })
      renamed = true
    }
    await registry.archiveSession(target.id)
  } catch (error) {
    if (renamed && originalTitle !== '') {
      await controller.rename({ sessionId: target.id, title: originalTitle }).catch(() => {})
    }
    throw error
  }
  target.title = archiveTitle
  archived.add(target.id)
  const pending = await readPendingHandoffs(ctx, sessions).catch(() => [])
  const pendingIds = new Set(pending.map((item) => item.sessionId))
  const next = nextActiveSession(sessions, target, archived, pendingIds)
  const workspace = workspaceState(ctx).workspaces.find((item) => item.sessionIds?.includes(target.id))
  return {
    status: 'archived',
    previousTitle: originalTitle,
    archiveTitle,
    nextSessionId: next?.id ?? null,
    workspaceId: workspace?.id ?? null,
  }
}

function recordPreview(record) {
  return {
    ...record.preview,
    action: 'new',
    rotation: {
      sourceSessionId: record.sourceSessionId,
      archivedTitle: record.archiveTitle,
      archiveTitle: record.archiveTitle,
      newTitle: record.newTitle,
      newSessionId: record.targetSessionId,
      newSessionTitle: record.newTitle,
      workspaceId: record.workspaceId,
      nextSessionId: null,
      handoffId: record.id,
      handoffChars: record.handoffChars,
      summaryChars: record.summaryChars,
    },
  }
}

async function continueHandoff(ctx, record) {
  const home = dshHome()
  const save = async (status) => {
    record.status = status
    record.updatedAt = new Date().toISOString()
    await saveHandoffRecord(home, record)
  }
  const controller = requireService(ctx, 'sessionController', ['rename', 'create', 'resolveAgent'])
  const registry = requireService(ctx, 'workspaceRegistry', ['archiveSession'])
  if (record.status === 'prepared') {
    if (record.originalTitle !== record.archiveTitle) {
      await controller.rename({ sessionId: record.sourceSessionId, title: record.archiveTitle })
    }
    await registry.archiveSession(record.sourceSessionId)
    await save('archived')
  }
  if (record.status === 'archived') {
    const known = (await listSessions(ctx)).find((session) => session.id === record.targetSessionId)
    let newId = record.targetSessionId
    if (known === undefined) {
      const created = await controller.create({
        ...(record.workspaceId ? { workspaceId: record.workspaceId } : { cwd: record.cwd }),
        ...(record.agentPreset ? { agentPreset: record.agentPreset } : {}),
        sessionId: record.targetSessionId,
      })
      newId = created.sessionId
      record.targetSessionId = newId
    }
    const current = (await listSessions(ctx)).find((session) => session.id === newId)
    if ((current?.title ?? '') !== record.newTitle) {
      await controller.rename({ sessionId: newId, title: record.newTitle })
    }
    record.targetSessionId = newId
    await save('created')
  }
  if (record.status === 'created') {
    const resolved = await controller.resolveAgent(record.targetSessionId)
    if (resolved?.error !== undefined) throw resolved.error
    const agent = resolved?.agent
    if (agent === undefined) throw new Error('новая сессия создана, но Agent недоступен')
    const pending = Array.isArray(agent.inbox?.nextStep) ? agent.inbox.nextStep : []
    const already = pending.some((message) => message?.id === record.messageId
      || (message?.source?.kind === HANDOFF_SOURCE_KIND && message?.source?.handoffId === record.id))
    if (!already) {
      if (typeof agent.inject !== 'function') throw new Error('Agent.inject недоступен: контекст не перенесён')
      agent.inject(record.message)
    }
    const sessionsService = requireService(ctx, 'sessions', ['flush'])
    const flushed = await sessionsService.flush(agent.session)
    if (flushed === false) throw new Error('не удалось сохранить перенос на диск (flush=false)')
    const query = ctx.get('sessionQuery')
    let verified = false
    if (query !== undefined && typeof query.readSession === 'function') {
      const snapshot = await query.readSession(record.targetSessionId)
      verified = extractPendingHandoffs(snapshot?.events).some((item) =>
        item.messageId === record.messageId || item.handoffId === record.id)
    } else if (Array.isArray(agent.inbox?.nextStep)) {
      verified = agent.inbox.nextStep.some((message) => message?.id === record.messageId)
    }
    if (!verified) throw new Error('после flush перенос не найден в журнале новой сессии')
    await save('delivered')
  }
  return recordPreview(record)
}

async function startNewHandoff(ctx, target, sessions, payload) {
  const home = dshHome()
  const records = await listHandoffRecords(home).catch(() => [])
  const existing = records
    .filter((record) => record.action === 'new' && record.sourceSessionId === target.id && record.status !== 'delivered')
    .sort((left, right) => String(right.createdAt).localeCompare(String(left.createdAt)))[0]
  if (existing !== undefined) return continueHandoff(ctx, existing)
  const { archived, workspaces } = workspaceState(ctx)
  if (archived.has(target.id)) throw new Error('сессия уже находится в архиве')
  requireService(ctx, 'sessionController', ['rename', 'create', 'resolveAgent'])
  requireService(ctx, 'workspaceRegistry', ['archiveSession'])
  requireService(ctx, 'sessions', ['flush'])
  const now = new Date()
  const preview = await buildPreview(
    ctx,
    { ...payload, sessionId: target.id, budget: HANDOFF_BUDGET, save: true },
    undefined,
    { autoSave: true, omitShortFile: true },
  )
  // У только что переименованной/холостой сессии журнал может быть ещё не
  // дописан в момент первого stat. buildPreview уже прочитал его свежим —
  // используем это имя как авторитетное, чтобы не получить шаблон «Сессия».
  if (!target.title && preview.title) target.title = preview.title
  const titles = rotationTitles(target.title, now)
  const others = sessions.filter((session) => session.id !== target.id)
  const archiveTitle = uniqueSessionTitle(titles.archiveTitle, others.map((session) => session.title))
  const newTitle = uniqueSessionTitle(titles.newTitle, [...others.map((session) => session.title), archiveTitle])
  const id = `h-${randomUUID()}`
  const messageId = randomUUID()
  const targetSessionId = `session-${randomUUID()}`
  const message = handoffMessage({
    handoffId: id,
    messageId,
    sourceSessionId: target.id,
    sourceTitle: target.title,
    targetTitle: newTitle,
    summaryMarkdown: preview.summary,
    createdAt: now,
  })
  const workspace = workspaces.find((item) => Array.isArray(item.sessionIds) && item.sessionIds.includes(target.id))
  const record = {
    version: 1,
    action: 'new',
    id,
    messageId,
    sourceSessionId: target.id,
    sourceTitle: target.title ?? '',
    originalTitle: target.title ?? '',
    archiveTitle,
    targetTitle: newTitle,
    newTitle,
    targetSessionId,
    workspaceId: workspace?.id ?? null,
    cwd: target.cwd,
    agentPreset: target.agentPreset || undefined,
    createdAt: now.toISOString(),
    updatedAt: now.toISOString(),
    status: 'prepared',
    summaryChars: preview.after,
    handoffChars: message.source.textChars,
    message,
    preview: {
      ok: true,
      sessionId: preview.sessionId,
      title: preview.title,
      markdown: preview.markdown,
      summary: preview.summary,
      before: preview.before,
      after: preview.after,
      stats: preview.stats,
      ...(preview.downloadDir === undefined ? {} : { downloadDir: preview.downloadDir }),
      ...(preview.files === undefined ? {} : { files: preview.files }),
      ...(preview.savedPath === undefined ? {} : { savedPath: preview.savedPath }),
      ...(preview.savedPaths === undefined ? {} : { savedPaths: preview.savedPaths }),
      ...(preview.maxAfter === undefined ? {} : { maxAfter: preview.maxAfter }),
    },
  }
  await saveHandoffRecord(home, record)
  return continueHandoff(ctx, record)
}

/**
 * Четыре действия кнопки «Сжать». Первые три полностью выполняются на Host;
 * удаление после успешного сохранения файлов запускает UI через штатный
 * маршрут dsh-sessions (единственный владелец tombstone и облачной очистки).
 */
export async function runCompactAction(ctx, payload) {
  const action = asString(payload?.action).trim() || 'compress'
  if (!ROTATION_ACTIONS.has(action)) throw new Error(`неизвестное действие: ${action}`)
  const budget = clampBudget(payload?.budget ?? DEFAULT_BUDGET)
  if (action === 'compress') {
    return {
      ...await buildPreview(ctx, { ...payload, save: true }, undefined, { autoSave: true }),
      action: 'compress',
    }
  }
  const { sessions, target } = await titledTarget(ctx, payload)
  if (action === 'delete') {
    return {
      ...await buildPreview(ctx, { ...payload, save: true }, undefined, { autoSave: true }),
      action: 'delete',
      deleteEndpoint: '/api/session-delete/delete',
    }
  }
  if (action === 'archive') {
    const { archived } = workspaceState(ctx)
    if (archived.has(target.id)) throw new Error('сессия уже находится в архиве')
    const preview = await buildPreview(ctx, { ...payload, save: true }, undefined, { autoSave: true })
    if (!target.title && preview.title) target.title = preview.title
    const rotation = await archiveWithRotation(ctx, target, sessions, new Date())
    return { ...preview, action: 'archive', rotation }
  }
  return startNewHandoff(ctx, target, sessions, { ...payload, budget: HANDOFF_BUDGET })
}

const TOOL_OUTPUT_SCHEMA = {
  type: 'object',
  properties: {
    ok: { type: 'boolean' },
    sessionId: { type: 'string' },
    title: { type: 'string' },
    markdown: { type: 'string' },
    summary: { type: 'string' },
    before: { type: 'number' },
    after: { type: 'number' },
    savedPath: { type: 'string' },
    files: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          budget: { type: 'number' },
          name: { type: 'string' },
          path: { type: 'string' },
          chars: { type: 'number' },
        },
      },
    },
  },
  required: ['ok', 'markdown', 'before', 'after'],
}

const TOOL_OUTPUT = {
  schema: TOOL_OUTPUT_SCHEMA,
  render(_args, value) {
    const data = value !== null && typeof value === 'object' ? value : {}
    const parts = [asString(data.markdown)]
    const before = Number(data.before) || 0
    const after = Number(data.after) || 0
    parts.push(`было ${before} символов → стало ${after} символов`)
    const files = Array.isArray(data.files) ? data.files : []
    for (const file of files) {
      const savedPath = asString(file?.path)
      if (savedPath !== '') parts.push(`сохранено: ${savedPath}`)
    }
    if (files.length === 0) {
      const savedPath = asString(data.savedPath)
      if (savedPath !== '') parts.push(`сохранено: ${savedPath}`)
    }
    return [{ type: 'text', text: parts.join('\n').trim() }]
  },
}

const DIALOG_COMPACT_TOOL_DESCRIPTION = 'Сжать журнал сессии DSH в короткую Markdown-выжимку без нейросети: задача, что сделано, файлы, команды, открытые вопросы, ошибки. Работает локально, в сеть не ходит.'

/** Определение инструмента создаётся в `apply`, чтобы видеть контекст плагина. */
function createDialogCompactTool(ctx) {
  return {
    name: 'dialog_compact',
    description: DIALOG_COMPACT_TOOL_DESCRIPTION,
    parameters: {
      type: 'object',
      properties: {
        sessionId: {
          type: 'string',
          description: 'Идентификатор сессии. Если не задан — берётся последняя сессия текущего проекта.',
        },
        budget: {
          type: 'number',
          // У DSH в схеме инструмента нет `minimum`/`maximum`; границы
          // проверяет clampBudget, а модель видит их в описании.
          description: `Размер выжимки в символах, от ${MIN_BUDGET} до ${MAX_BUDGET}. По умолчанию ${DEFAULT_BUDGET}.`,
        },
        save: {
          type: 'boolean',
          description: 'Сохранить две выжимки .md (выбранный лимит и 200 000 символов) в папку Загрузки.',
        },
      },
    },
    output: TOOL_OUTPUT,

    async execute(args, exec) {
      const payload = args !== null && typeof args === 'object' ? args : {}
      const result = await buildPreview(ctx, {
        sessionId: payload.sessionId,
        budget: payload.budget,
        save: payload.save,
      }, callingSession(exec))
      const value = {
        ok: true,
        sessionId: result.sessionId,
        title: result.title,
        markdown: result.markdown,
        summary: result.summary,
        before: result.before,
        after: result.after,
      }
      if (result.savedPath !== undefined) value.savedPath = result.savedPath
      if (Array.isArray(result.files)) value.files = result.files
      return value
    },
  }
}

export function apply(ctx) {
  const route = (label, path, handler) => {
    try {
      ctx.effect(() => ctx.connection.fetch.register({
        path,
        methods: ['POST'],
        requestBody: 'buffered',
        fetch: handler,
      }), `dsh-compact: ${label}`)
    } catch (error) {
      console.error(`[dsh-compact] маршрут ${label} не зарегистрирован:`, error)
    }
  }

  route('state', STATE_PATH, async () => {
    try {
      return json(await readState(ctx))
    } catch (error) {
      return json({ ok: false, message: messageOf(error) }, 500)
    }
  })

  route('preview', PREVIEW_PATH, async (request) => {
    try {
      const payload = await parseBody(request)
      return json(await buildPreview(ctx, payload, undefined, { autoSave: true }))
    } catch (error) {
      return json({ ok: false, message: messageOf(error) }, 500)
    }
  })

  route('action', ACTION_PATH, async (request) => {
    try {
      const payload = await parseBody(request)
      return json(await runCompactAction(ctx, payload))
    } catch (error) {
      return json({ ok: false, message: messageOf(error) }, 500)
    }
  })

  route('digest', DIGEST_PATH, async (request) => {
    try {
      const payload = await parseBody(request)
      return json({ ok: true, ...(await buildDigestReport(ctx, payload)) })
    } catch (error) {
      return json({ ok: false, message: messageOf(error) }, 500)
    }
  })

  route('export', EXPORT_PATH, async (request) => {
    try {
      const payload = await parseBody(request)
      return json(await buildSessionExport(ctx, payload, undefined))
    } catch (error) {
      return json({ ok: false, message: messageOf(error) }, 500)
    }
  })

  route('disk', DISK_PATH, async () => {
    try {
      return json({ ok: true, readOnly: true, ...(await scanDisk()) })
    } catch (error) {
      return json({ ok: false, message: messageOf(error) }, 500)
    }
  })

  try {
    ctx.tools.register(createDialogCompactTool(ctx))
  } catch (error) {
    console.error('[dsh-compact] инструмент dialog_compact не зарегистрирован:', error)
  }
}
