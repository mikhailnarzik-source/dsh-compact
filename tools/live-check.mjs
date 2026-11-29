/**
 * Живой прогон маршрутов новых отчётов на реальном `~/.dsh` — только чтение.
 *
 * Список сессий для `sessionPersistence` собирается из архива `dsh-expenses`
 * (id, заголовок, даты) и существующих журналов на диске. Ничего не пишется:
 * дайджест, экспорт и отчёт по диску работают в режиме read-only.
 *
 *   node tools/live-check.mjs
 */
import { readdir, readFile, stat } from 'node:fs/promises'
import { homedir } from 'node:os'
import { join } from 'node:path'

import { apply } from '../index.js'

const HOME = join(homedir(), '.dsh')

async function listLogs() {
  const root = join(HOME, 'sessions')
  const found = []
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
        await walk(full)
        continue
      }
      if (entry.isFile() && entry.name.startsWith('session.')) found.push(full)
    }
  }
  await walk(root)
  return found
}

async function buildSnapshots() {
  const logs = await listLogs()
  const byId = new Map()
  for (const path of logs) {
    const match = /([^\\/]+)[\\/]session\.[^\\/]+$/.exec(path)
    const id = match === null ? '' : match[1]
    if (id === '') continue
    const info = await stat(path)
    byId.set(id, { path, sizeBytes: info.size, mtime: info.mtimeMs })
  }
  let archive = {}
  try {
    const parsed = JSON.parse(await readFile(join(HOME, 'dsh-expenses', 'sessions.json'), 'utf8'))
    archive = parsed?.sessions ?? {}
  } catch {
    archive = {}
  }
  const snapshots = []
  for (const [id, log] of byId) {
    const row = archive[id] ?? {}
    snapshots.push({
      header: {
        id,
        createdAt: Number(row.createdAt) || 0,
        cwd: 'E:\\DeepSeek Harness',
        origin: row.subagent === true ? 'subagent' : undefined,
        delegationDepth: row.subagent === true ? 1 : 0,
      },
      location: { kind: 'jsonl', path: log.path },
      sizeBytes: log.sizeBytes,
      eventCount: 0,
    })
  }
  return { snapshots, archive }
}

function post(path, payload) {
  return new Request(`http://127.0.0.1${path}`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(payload ?? {}),
  })
}

async function main() {
  const routes = new Map()
  const tools = new Map()
  const { snapshots } = await buildSnapshots()
  const ctx = {
    effect(fn) { const dispose = fn(); return typeof dispose === 'function' ? dispose : () => {} },
    connection: { fetch: { register(options) { routes.set(options.path, options); return () => {} } } },
    tools: { register(definition) { tools.set(definition.name, definition); return () => {} } },
    get(service) {
      if (service === 'sessionPersistence') return { list: async () => snapshots }
      return undefined
    },
  }
  apply(ctx)
  console.log(`сессий в списке: ${snapshots.length}; маршрутов: ${routes.size}; инструмент: ${[...tools.keys()].join(', ')}`)

  const call = async (path, payload) => {
    const started = Date.now()
    const response = await routes.get(path).fetch(post(path, payload))
    const body = await response.json()
    return { status: response.status, body, ms: Date.now() - started }
  }

  for (const period of ['today', 'yesterday', '7d']) {
    const result = await call('/api/dsh-compact/digest', { period })
    const totals = result.body.totals ?? {}
    console.log(`дайджест ${period}: status=${result.status} ок=${result.body.ok} за ${result.ms} мс · сессий ${totals.sessions} · субагентов ${totals.subagents} · траты $${Number(totals.costUsd ?? 0).toFixed(2)} · Markdown ${String(result.body.markdown ?? '').length} симв.`)
    if (period === 'today') {
      const markdown = String(result.body.markdown ?? '')
      const sections = ['## Сессии', '## Траты', '## Субагенты', '## Примечания'].filter((heading) => markdown.includes(heading))
      console.log(`  разделы: ${sections.join(', ') || 'нет'}`)
      const withSummary = (result.body.sessions ?? []).filter((session) => (session.done ?? []).length > 0).length
      console.log(`  сессий с итогом: ${withSummary} · архив расходов: ${result.body.expensesRecords} записей`)
    }
  }

  const latest = snapshots
    .slice()
    .sort((left, right) => (right.header.createdAt ?? 0) - (left.header.createdAt ?? 0))[0]
  const largest = snapshots
    .slice()
    .sort((left, right) => (right.sizeBytes ?? 0) - (left.sizeBytes ?? 0))[0]
  const targets = [latest, largest].filter((snapshot, index, list) => (
    snapshot !== undefined && list.findIndex((other) => other?.header.id === snapshot.header.id) === index
  ))
  for (const target of targets) {
    const result = await call('/api/dsh-compact/export', { sessionId: target.header.id })
    const body = result.body
    console.log(`экспорт ${target.header.id.slice(0, 8)} (журнал ${(target.sizeBytes / 1024 / 1024).toFixed(1)} МБ): status=${result.status} ок=${body.ok} за ${result.ms} мс · ${body.chars} симв. · вложений ${body.stats?.attachments ?? 0} · сообщений ${body.stats?.messages ?? 0} · сокращён ${body.truncated === true} · файл ${body.fileName}`)
    const sections = ['## Итоги', '## Сообщения', '## Вложения', '## Файлы', '## Инструменты'].filter((heading) => String(body.markdown ?? '').includes(heading))
    console.log(`  разделы: ${sections.join(', ') || 'нет'}`)
  }

  const disk = await call('/api/dsh-compact/disk', {})
  const body = disk.body
  console.log(`диск: status=${disk.status} ок=${body.ok} readOnly=${body.readOnly} за ${disk.ms} мс · всего ${body.totals?.bytesText} / ${body.totals?.filesText} файлов`)
  for (const area of body.areas ?? []) {
    console.log(`  ${area.key}: ${area.exists === false ? 'нет каталога' : `${area.bytesText} / ${area.filesText} файлов / ${Math.round(area.share * 100)}%`}`)
  }
  console.log(`  топ: ${(body.top ?? []).slice(0, 3).map((item) => `${item.name} ${item.bytesText}`).join('; ') || 'нет'}`)
  console.log(`  рекомендаций: ${(body.recommendations ?? []).length}`)
}

await main()
