/**
 * Host-часть новых отчётов: маршруты `/api/dsh-compact/digest`, `/export`,
 * `/disk` на временном `DSH_HOME`. Реальные сессии, зеркало и бэкапы не
 * трогаются; отчёт по диску проверяется в том числе на «ничего не изменил».
 */
import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdir, mkdtemp, readdir, rm, stat, utimes, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, relative } from 'node:path'

import { apply, inject, name } from '../index.js'

const DAY = 24 * 60 * 60 * 1000

function sessionEvents({ id, title, createdAt, cwd }) {
  return [
    { type: 'session', id, createdAt, cwd, isSeeded: false },
    { type: 'session/title', seq: 1, time: createdAt + 1, data: { title, source: 'auto' } },
    {
      type: 'user/message',
      seq: 2,
      time: createdAt + 1000,
      data: { content: [{ type: 'text', text: 'Задача: собрать дайджест, экспорт и отчёт по диску.' }], source: { kind: 'user' } },
    },
    {
      type: 'assistant/message',
      seq: 3,
      time: createdAt + 5000,
      data: { message: { content: [{ type: 'reasoning', text: 'служебное' }, { type: 'text', text: 'Итог: готово. Тесты зелёные.' }] } },
    },
    {
      type: 'tool/call',
      seq: 4,
      time: createdAt + 8000,
      data: { name: 'pwsh', arguments: '{"command":"node --test"}' },
    },
    {
      type: 'tool/call',
      seq: 5,
      time: createdAt + 9000,
      data: { name: 'write', arguments: '{"file_path":"E:\\\\DeepSeek Harness\\\\lib\\\\report.mjs"}' },
    },
  ]
}

function longSessionEvents({ id, title, createdAt, cwd }) {
  const events = [
    { type: 'session', id, createdAt, cwd, isSeeded: false },
    { type: 'session/title', seq: 1, data: { title } },
  ]
  for (let index = 0; index < 60; index += 1) {
    events.push({
      type: 'user/message',
      seq: index + 2,
      time: createdAt + index * 1000,
      data: { content: [{ type: 'text', text: `Сообщение ${index}: ${'проверка '.repeat(30)}` }], source: { kind: 'user' } },
    })
  }
  return events
}

async function writeSession(home, descriptor) {
  const directory = join(home, 'sessions', '--E-Project--', descriptor.id)
  await mkdir(directory, { recursive: true })
  const path = join(directory, 'session.v4.jsonl')
  const events = descriptor.long === true
    ? longSessionEvents(descriptor)
    : sessionEvents(descriptor)
  await writeFile(path, `${events.map((event) => JSON.stringify(event)).join('\n')}\n`, 'utf8')
  if (descriptor.updatedAt !== undefined) {
    await utimes(path, descriptor.updatedAt / 1000, descriptor.updatedAt / 1000)
  }
  return { path, events }
}

function makeContext(snapshots) {
  const routes = new Map()
  const tools = new Map()
  const ctx = {
    effect(fn) {
      const disposer = fn()
      return typeof disposer === 'function' ? disposer : () => {}
    },
    connection: {
      fetch: {
        register(options) {
          routes.set(options.path, options)
          return () => {}
        },
      },
    },
    tools: {
      register(definition) {
        tools.set(definition.name, definition)
        return () => {}
      },
    },
    get(service) {
      if (service === 'sessionPersistence') return { list: async () => snapshots }
      return undefined
    },
  }
  return { ctx, routes, tools }
}

function post(path, payload) {
  return new Request(`http://127.0.0.1${path}`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(payload ?? {}),
  })
}

/** Все файлы каталога с размерами: снимок «до/после» для проверки read-only. */
async function snapshotTree(root) {
  const out = []
  async function walk(directory) {
    let entries
    try {
      entries = await readdir(directory, { withFileTypes: true })
    } catch {
      return
    }
    for (const entry of entries) {
      const full = join(directory, entry.name)
      if (entry.isDirectory()) {
        out.push(`${relative(root, full).replace(/\\/g, '/')}/`)
        await walk(full)
        continue
      }
      if (!entry.isFile()) continue
      const info = await stat(full)
      out.push(`${relative(root, full).replace(/\\/g, '/')}::${info.size}`)
    }
  }
  await walk(root)
  return out.sort()
}

/**
 * Поднять временное окружение: сессии, архив расходов, зеркало, карантин,
 * вложения и бэкапы. Каждый тест получает свой каталог и убирает его за собой.
 */
async function setup(options = {}) {
  const home = await mkdtemp(join(tmpdir(), 'dsh-compact-features-'))
  const backup = await mkdtemp(join(tmpdir(), 'dsh-compact-backup-'))
  const downloads = await mkdtemp(join(tmpdir(), 'dsh-compact-downloads-'))
  const previousHome = process.env.DSH_HOME
  const previousBackup = process.env.DSH_BACKUP_DIR
  const previousDownloads = process.env.DSH_COMPACT_DOWNLOAD_DIR
  process.env.DSH_HOME = home
  process.env.DSH_BACKUP_DIR = backup
  process.env.DSH_COMPACT_DOWNLOAD_DIR = downloads

  const now = Date.now()
  const today = new Date(now)
  today.setHours(0, 0, 0, 0)
  const startToday = today.getTime()
  const descriptors = [
    { id: 'session-a', title: 'Сборка дайджеста', cwd: 'E:\\DeepSeek Harness', createdAt: now - 3600_000, updatedAt: now },
    { id: 'session-b', title: 'Вчерашняя задача', cwd: 'E:\\DeepSeek Harness', createdAt: startToday - 2 * 3600_000, updatedAt: startToday - 3600_000 },
    {
      id: 'session-sub',
      title: 'Субагент: тесты',
      cwd: 'E:\\DeepSeek Harness',
      createdAt: startToday - 3 * 3600_000,
      updatedAt: startToday - 2 * 3600_000,
      origin: 'subagent',
      delegationDepth: 1,
    },
    { id: 'session-old', title: 'Давняя сессия', cwd: 'E:\\DeepSeek Harness', createdAt: now - 8 * DAY, updatedAt: now - 8 * DAY, long: true },
  ]
  const snapshots = []
  for (const descriptor of descriptors) {
    const written = await writeSession(home, descriptor)
    snapshots.push({
      header: {
        id: descriptor.id,
        createdAt: descriptor.createdAt,
        cwd: descriptor.cwd,
        origin: descriptor.origin,
        delegationDepth: descriptor.delegationDepth,
      },
      location: { kind: 'jsonl', path: written.path },
      sizeBytes: 1000,
      eventCount: written.events.length,
    })
  }

  const expensesDir = join(home, 'dsh-expenses')
  await mkdir(expensesDir, { recursive: true })
  if (options.expenses === 'broken') {
    await writeFile(join(expensesDir, 'sessions.json'), '{ "version": 1, "sessions": {', 'utf8')
  } else if (options.expenses === 'bom') {
    await writeFile(join(expensesDir, 'sessions.json'), `\uFEFF${JSON.stringify({
      version: 1,
      sessions: { 'session-a': { costUsd: 0.25, subagent: false } },
    })}`, 'utf8')
  } else if (options.expenses === 'directory') {
    // Каталог вместо файла: readFile падает (EISDIR), дайджест обязан выжить.
    await mkdir(join(expensesDir, 'sessions.json'), { recursive: true })
  } else if (options.expenses !== false) {
    await writeFile(join(expensesDir, 'sessions.json'), JSON.stringify({
      version: 1,
      sessions: {
        'session-a': { costUsd: 0.25, subagent: false },
        'session-b': { costUsd: 0.5, subagent: false },
        'session-sub': { costUsd: 0.05, subagent: true },
      },
    }), 'utf8')
  }

  // Зеркало синхронизации и карантин.
  const mirrorDir = join(home, 'dsh-sync', 'repo', 'sessions', 'harness')
  await mkdir(mirrorDir, { recursive: true })
  await writeFile(join(mirrorDir, 'session.json'), '{"id":"session-a"}\n')
  const quarantineRoot = join(home, 'dsh-sync', 'deleted', 'session-q')
  await mkdir(quarantineRoot, { recursive: true })
  await writeFile(join(quarantineRoot, 'log.jsonl'), '{"type":"session"}\n')
  const sessionQuarantine = join(home, 'sessions', '--E-Project--', '_deleted', 'session-z')
  await mkdir(sessionQuarantine, { recursive: true })
  await writeFile(join(sessionQuarantine, 'stale.jsonl'), '{"type":"session"}\n')

  // Вложения.
  const attachmentsDir = join(home, 'attachments', 'v1')
  await mkdir(attachmentsDir, { recursive: true })
  await writeFile(join(attachmentsDir, 'photo.png'), Buffer.alloc(4096, 1))

  // Бэкапы: один файл точно попадает в топ (>= 1 МБ).
  await mkdir(join(backup, '2026-11-29'), { recursive: true })
  await writeFile(join(backup, '2026-11-29', 'profile.rar'), Buffer.alloc(2 * 1024 * 1024, 2))
  await writeFile(join(backup, 'small.txt'), 'backup\n')

  const { ctx, routes, tools } = makeContext(snapshots)
  apply(ctx)

  return {
    home,
    backup,
    downloads,
    routes,
    tools,
    snapshots,
    async cleanup() {
      if (previousHome === undefined) delete process.env.DSH_HOME
      else process.env.DSH_HOME = previousHome
      if (previousBackup === undefined) delete process.env.DSH_BACKUP_DIR
      else process.env.DSH_BACKUP_DIR = previousBackup
      if (previousDownloads === undefined) delete process.env.DSH_COMPACT_DOWNLOAD_DIR
      else process.env.DSH_COMPACT_DOWNLOAD_DIR = previousDownloads
      await rm(home, { recursive: true, force: true })
      await rm(backup, { recursive: true, force: true })
      await rm(downloads, { recursive: true, force: true })
    },
  }
}

async function callRoute(routes, path, payload) {
  const response = await routes.get(path).fetch(post(path, payload))
  const body = await response.json()
  return { status: response.status, body }
}

test('host: маршруты дайджеста, экспорта и диска зарегистрированы', async () => {
  const env = await setup()
  try {
    assert.equal(name, 'dsh-compact')
    assert.deepEqual(inject, ['tools', 'sessionPersistence', 'connection'])
    for (const path of ['/api/dsh-compact/state', '/api/dsh-compact/preview', '/api/dsh-compact/digest', '/api/dsh-compact/export', '/api/dsh-compact/disk']) {
      assert.ok(env.routes.has(path), `нет маршрута ${path}`)
      const route = env.routes.get(path)
      assert.deepEqual(route.methods, ['POST'])
      assert.equal(route.requestBody, 'buffered')
      assert.equal(typeof route.fetch, 'function')
    }
    assert.ok(env.tools.has('dialog_compact'), 'инструмент сжатия не сломан')
  } finally {
    await env.cleanup()
  }
})

test('дайджест: сегодняшние сессии, траты и итог из выжимки', async () => {
  const env = await setup()
  try {
    const { status, body } = await callRoute(env.routes, '/api/dsh-compact/digest', { period: 'today' })
    assert.equal(status, 200)
    assert.equal(body.ok, true)
    assert.equal(body.period, 'today')
    assert.equal(body.totals.sessions, 1)
    assert.equal(body.totals.subagents, 0)
    assert.equal(body.totals.costUsd, 0.25)
    assert.ok(body.totals.durationMs > 0)
    assert.equal(body.expensesRecords, 3)
    assert.equal(body.expenses.available, true)
    assert.equal(body.expenses.records, 3)
    assert.equal(body.expenses.reason, '')
    assert.ok(String(body.expenses.sourcePath).includes('dsh-expenses'), 'путь источника виден в статусе')
    assert.equal(body.sessions.length, 1)
    assert.equal(body.sessions[0].id, 'session-a')
    assert.equal(body.sessions[0].title, 'Сборка дайджеста')
    assert.ok(body.sessions[0].done.some((line) => line.includes('готово')), 'итог из выжимки попал в дайджест')

    for (const heading of ['## Сессии', '## Траты', '## Субагенты', '## Примечания']) {
      assert.ok(body.markdown.includes(heading), `нет раздела «${heading}»`)
    }
    assert.match(body.markdown, /^# Дайджест дня/)
    assert.ok(body.markdown.includes('Сборка дайджеста'))
    assert.ok(body.markdown.includes('$0,25'))
    assert.ok(body.markdown.includes('dsh-expenses'))
  } finally {
    await env.cleanup()
  }
})

test('дайджест: вчера, семь дней и неизвестный период', async () => {
  const env = await setup()
  try {
    const yesterday = await callRoute(env.routes, '/api/dsh-compact/digest', { period: 'yesterday' })
    assert.equal(yesterday.body.period, 'yesterday')
    assert.equal(yesterday.body.totals.sessions, 2, 'вчерашняя и субагентская сессии')
    assert.equal(yesterday.body.totals.subagents, 1)
    assert.equal(yesterday.body.totals.costUsd.toFixed(2), '0.55')
    assert.ok(yesterday.body.markdown.includes('Дайджест за вчера'))

    const week = await callRoute(env.routes, '/api/dsh-compact/digest', { period: '7d' })
    assert.equal(week.body.period, '7d')
    assert.equal(week.body.totals.sessions, 3)
    assert.equal(week.body.totals.subagents, 1)
    assert.ok(week.body.markdown.includes('Дайджест за 7 дней'))

    const unknown = await callRoute(env.routes, '/api/dsh-compact/digest', { period: 'квартал' })
    assert.equal(unknown.status, 200)
    assert.equal(unknown.body.period, 'today', 'неизвестный период — сегодня')
  } finally {
    await env.cleanup()
  }
})

test('дайджест: без dsh-expenses трат нет, остальные разделы работают', async () => {
  const env = await setup({ expenses: false })
  try {
    const { status, body } = await callRoute(env.routes, '/api/dsh-compact/digest', { period: 'today' })
    assert.equal(status, 200)
    assert.equal(body.ok, true)
    assert.equal(body.totals.costUsd, 0)
    assert.equal(body.expensesRecords, 0)
    assert.equal(body.expenses.available, false)
    assert.equal(body.expenses.reason, 'missing')
    assert.equal(body.expenses.records, 0)
    assert.ok(String(body.expenses.sourcePath).endsWith('sessions.json'), 'путь источника известен')
    assert.ok(!body.markdown.includes('## Траты'), 'блока трат нет без источника')
    assert.ok(!body.markdown.includes('источник: архив'), 'строки источника трат нет')
    for (const heading of ['## Сессии', '## Субагенты', '## Примечания']) {
      assert.ok(body.markdown.includes(heading), `нет раздела «${heading}»`)
    }
    assert.ok(body.markdown.includes('плагин dsh-expenses не установлен'), 'нейтральная подсказка вместо ошибки')
    assert.ok(!body.markdown.includes('архив расходов не найден'), 'нет сообщения об ошибке')
  } finally {
    await env.cleanup()
  }
})

test('дайджест: битый JSON архива — available:false без throw', async () => {
  const env = await setup({ expenses: 'broken' })
  try {
    const { status, body } = await callRoute(env.routes, '/api/dsh-compact/digest', { period: 'today' })
    assert.equal(status, 200)
    assert.equal(body.ok, true)
    assert.equal(body.expenses.available, false)
    assert.equal(body.expenses.reason, 'invalid')
    assert.equal(body.expenses.records, 0)
    assert.ok(!body.markdown.includes('## Траты'))
    assert.ok(body.markdown.includes('повреждён'), 'причина повреждения видна')
    assert.ok(body.markdown.includes('## Сессии'))
  } finally {
    await env.cleanup()
  }
})

test('дайджест: архив с BOM читается, траты учитываются', async () => {
  const env = await setup({ expenses: 'bom' })
  try {
    const { status, body } = await callRoute(env.routes, '/api/dsh-compact/digest', { period: 'today' })
    assert.equal(status, 200)
    assert.equal(body.ok, true)
    assert.equal(body.expenses.available, true)
    assert.equal(body.expenses.records, 1)
    assert.equal(body.totals.costUsd, 0.25)
    assert.ok(body.markdown.includes('## Траты'), 'источник читается — раздел трат на месте')
    assert.ok(body.markdown.includes('$0,25'))
  } finally {
    await env.cleanup()
  }
})

test('дайджест: архив не читается как файл — отчёт выживает', async () => {
  const env = await setup({ expenses: 'directory' })
  try {
    const { status, body } = await callRoute(env.routes, '/api/dsh-compact/digest', { period: 'today' })
    assert.equal(status, 200)
    assert.equal(body.ok, true)
    assert.equal(body.expenses.available, false)
    assert.equal(body.expenses.reason, 'unreadable')
    assert.ok(!body.markdown.includes('## Траты'))
    assert.ok(body.markdown.includes('недоступен'), 'причина недоступности видна')
  } finally {
    await env.cleanup()
  }
})

test('state: статус источника трат — без dsh-expenses доступен как метаданные', async () => {
  const without = await setup({ expenses: false })
  try {
    const { status, body } = await callRoute(without.routes, '/api/dsh-compact/state', {})
    assert.equal(status, 200)
    assert.equal(body.ok, true)
    assert.equal(body.expenses.available, false)
    assert.equal(body.expenses.reason, 'missing')
    assert.ok(Array.isArray(body.sessions), 'список сессий в state не сломан')
    assert.ok(!('costUsd' in body.expenses), 'в статусе только метаданные источника')
  } finally {
    await without.cleanup()
  }

  const withArchive = await setup()
  try {
    const { body } = await callRoute(withArchive.routes, '/api/dsh-compact/state', {})
    assert.equal(body.expenses.available, true)
    assert.equal(body.expenses.records, 3)
  } finally {
    await withArchive.cleanup()
  }
})

test('экспорт: полный Markdown сессии, имя файла и понятная ошибка', async () => {
  const env = await setup()
  try {
    const { status, body } = await callRoute(env.routes, '/api/dsh-compact/export', { sessionId: 'session-a' })
    assert.equal(status, 200)
    assert.equal(body.ok, true)
    assert.equal(body.sessionId, 'session-a')
    assert.equal(body.title, 'Сборка дайджеста')
    assert.equal(body.fileName, 'session-a.md')
    assert.equal(body.chars, body.markdown.length)
    assert.equal(body.bytes, Buffer.byteLength(body.markdown, 'utf8'))
    assert.equal(body.truncated, false)
    assert.match(body.markdown, /^# Сборка дайджеста/)
    for (const heading of ['## Итоги', '## Сообщения', '## Вложения', '## Файлы', '## Инструменты']) {
      assert.ok(body.markdown.includes(heading), `нет раздела «${heading}»`)
    }
    assert.ok(body.markdown.includes('### Пользователь'))
    assert.ok(body.markdown.includes('Задача: собрать дайджест'))
    assert.ok(body.markdown.includes('lib'))
    assert.ok(!body.markdown.includes('служебное'), 'reasoning в экспорт не попадает')
    assert.equal(body.stats.toolCalls, 2)

    const missing = await callRoute(env.routes, '/api/dsh-compact/export', { sessionId: 'нет-такой' })
    assert.equal(missing.status, 500)
    assert.equal(missing.body.ok, false)
    assert.match(missing.body.message, /не найдена/)
  } finally {
    await env.cleanup()
  }
})

test('экспорт: предел размера соблюдается, сокращение помечено', async () => {
  const env = await setup()
  try {
    const { status, body } = await callRoute(env.routes, '/api/dsh-compact/export', { sessionId: 'session-old', maxChars: 6000 })
    assert.equal(status, 200)
    assert.equal(body.ok, true)
    assert.equal(body.truncated, true)
    assert.ok(body.chars <= 6000, `экспорт ${body.chars} символов не влез в 6000`)
    assert.ok(body.stats.dropped > 0)
    assert.match(body.markdown, /Экспорт сокращён/)
    assert.ok(body.markdown.includes('## Вложения'), 'хвост экспорта сохранён')
  } finally {
    await env.cleanup()
  }
})

test('диск: области, топ, рекомендации и флаг read-only', async () => {
  const env = await setup()
  try {
    const { status, body } = await callRoute(env.routes, '/api/dsh-compact/disk', {})
    assert.equal(status, 200)
    assert.equal(body.ok, true)
    assert.equal(body.readOnly, true)
    assert.ok(body.totals.bytes > 0)
    assert.equal(body.areas.length, 6)
    assert.deepEqual(
      body.areas.map((area) => area.key),
      ['mirror', 'quarantine', 'sessions', 'attachments', 'backups', 'digests'],
    )
    const byKey = Object.fromEntries(body.areas.map((area) => [area.key, area]))
    assert.equal(byKey.mirror.exists, true)
    assert.ok(byKey.mirror.bytes > 0)
    assert.equal(byKey.quarantine.exists, true, 'карантин найден и в dsh-sync/deleted, и в sessions/**/_deleted')
    assert.ok(byKey.quarantine.bytes > 0)
    assert.equal(byKey.sessions.exists, true)
    assert.equal(byKey.attachments.exists, true)
    assert.equal(byKey.backups.exists, true)
    assert.ok(byKey.backups.bytes >= 2 * 1024 * 1024)
    assert.equal(byKey.digests.exists, false, 'каталога выжимок ещё нет')
    assert.ok(byKey.mirror.displayPath.startsWith('~/'), 'путь зеркала сокращён до ~')

    assert.ok(body.top.length >= 1, 'топ крупнейших файлов заполнен')
    assert.ok(body.top[0].bytes >= 2 * 1024 * 1024)
    assert.ok(body.top[0].displayPath.includes('profile.rar'))
    assert.ok(body.top[0].bytesText.length > 0)

    assert.ok(body.recommendations.length >= 3)
    assert.ok(body.recommendations.some((item) => item.text.includes('только читает размеры')), 'напоминание read-only')
    assert.ok(body.recommendations.some((item) => item.text.includes('В карантине')), 'карантин упомянут')
    assert.ok(body.generatedText.length > 0)
  } finally {
    await env.cleanup()
  }
})

test('диск: отчёт ничего не создаёт, не перемещает и не удаляет', async () => {
  const env = await setup()
  try {
    const beforeHome = await snapshotTree(env.home)
    const beforeBackup = await snapshotTree(env.backup)
    await callRoute(env.routes, '/api/dsh-compact/disk', {})
    const afterHome = await snapshotTree(env.home)
    const afterBackup = await snapshotTree(env.backup)
    assert.deepEqual(afterHome, beforeHome, 'содержимое DSH_HOME не изменилось')
    assert.deepEqual(afterBackup, beforeBackup, 'содержимое бэкапов не изменилось')
  } finally {
    await env.cleanup()
  }
})

test('диск: пустые каталоги не ломают отчёт', async () => {
  const home = await mkdtemp(join(tmpdir(), 'dsh-compact-empty-'))
  const previousHome = process.env.DSH_HOME
  const previousBackup = process.env.DSH_BACKUP_DIR
  process.env.DSH_HOME = home
  process.env.DSH_BACKUP_DIR = join(home, 'backup-missing')
  try {
    const { ctx, routes } = makeContext([])
    apply(ctx)
    const { status, body } = await callRoute(routes, '/api/dsh-compact/disk', {})
    assert.equal(status, 200)
    assert.equal(body.ok, true)
    assert.equal(body.totals.bytes, 0)
    assert.equal(body.top.length, 0)
    assert.ok(body.areas.every((area) => area.exists === false))
    assert.ok(body.recommendations.some((item) => item.text.includes('Объёмы не найдены')))
  } finally {
    if (previousHome === undefined) delete process.env.DSH_HOME
    else process.env.DSH_HOME = previousHome
    if (previousBackup === undefined) delete process.env.DSH_BACKUP_DIR
    else process.env.DSH_BACKUP_DIR = previousBackup
    await rm(home, { recursive: true, force: true })
  }
})

test('диск: карантин в зеркале учитывается отдельно от сессий', async () => {
  const env = await setup()
  try {
    const before = await callRoute(env.routes, '/api/dsh-compact/disk', {})
    const quarantine = before.body.areas.find((area) => area.key === 'quarantine')
    const sessions = before.body.areas.find((area) => area.key === 'sessions')
    assert.ok(quarantine.bytes > 0, 'в карантине есть данные')
    assert.ok(sessions.bytes > 0, 'сессии считаются')
    // Удалим карантин вручную — отчёт должен это увидеть и не упасть.
    await rm(join(env.home, 'dsh-sync', 'deleted'), { recursive: true, force: true })
    await rm(join(env.home, 'sessions', '--E-Project--', '_deleted'), { recursive: true, force: true })
    const after = await callRoute(env.routes, '/api/dsh-compact/disk', {})
    const quarantineAfter = after.body.areas.find((area) => area.key === 'quarantine')
    assert.equal(quarantineAfter.bytes, 0)
    assert.equal(quarantineAfter.exists, false)
    assert.ok(after.body.recommendations.some((item) => item.text.includes('Карантин пуст')))
  } finally {
    await env.cleanup()
  }
})
