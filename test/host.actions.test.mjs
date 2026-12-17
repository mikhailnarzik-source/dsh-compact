/**
 * Host-действия ротации. DSH-сервисы подменены небольшим файловым двойником:
 * настоящие сессии, Downloads и зеркало не затрагиваются.
 */
import test from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { appendFileSync, readFileSync, statSync } from 'node:fs'
import { appendFile, mkdir, mkdtemp, readFile, readdir, rm, stat, utimes, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { apply, runCompactAction } from '../index.js'
import { dateStamp, extractPendingHandoffs, HANDOFF_SOURCE_KIND } from '../lib/rotation.mjs'
import { listHandoffRecords } from '../lib/handoff-journal.mjs'

const decode = (text) => text.split('\n').filter(Boolean).map((line) => JSON.parse(line))

async function setup() {
  const root = await mkdtemp(join(tmpdir(), 'dsh-compact-actions-'))
  const home = join(root, 'home')
  const downloads = join(root, 'downloads')
  const backup = join(root, 'backup')
  await mkdir(home, { recursive: true })
  await mkdir(downloads, { recursive: true })
  await mkdir(backup, { recursive: true })
  const previous = {
    DSH_HOME: process.env.DSH_HOME,
    DSH_COMPACT_DOWNLOAD_DIR: process.env.DSH_COMPACT_DOWNLOAD_DIR,
    DSH_BACKUP_DIR: process.env.DSH_BACKUP_DIR,
  }
  process.env.DSH_HOME = home
  process.env.DSH_COMPACT_DOWNLOAD_DIR = downloads
  process.env.DSH_BACKUP_DIR = backup

  const workspace = { id: 'ws-test', path: 'C:\\harness', title: 'Harness', sessionIds: [] }
  const archived = []
  const snapshots = []
  const paths = new Map()
  const agents = new Map()
  const routes = new Map()
  const state = { home, downloads, backup, workspace, archived, snapshots, paths, agents, routes, flushCalls: 0, flushResult: true, archiveError: null }

  async function refresh(id) {
    const snapshot = snapshots.find((item) => item.header.id === id)
    const info = await stat(paths.get(id))
    snapshot.sizeBytes = info.size
    snapshot.eventCount = decode(await readFile(paths.get(id), 'utf8')).length
  }
  async function appendEvent(id, event) {
    const line = `${JSON.stringify(event)}\n`
    await appendFile(paths.get(id), line, 'utf8')
    await refresh(id)
  }
  function agentFor(id) {
    let agent = agents.get(id)
    if (agent !== undefined) return agent
    agent = {
      id,
      status: 'idle',
      inbox: {
        nextStep: readFileSync(paths.get(id), 'utf8').split('\n').filter(Boolean).map((line) => JSON.parse(line))
          .filter((event) => event.type === 'agent/inbox/spliced' && event.data?.target === 'next-step')
          .flatMap((event) => event.data.inserted ?? []),
        nextTurn: [],
      },
      session: { header: snapshots.find((item) => item.header.id === id)?.header },
      inject(message) {
        this.inbox.nextStep.push(message)
        state.agents.get(id).lastInject = message
        appendFileSync(paths.get(id), `${JSON.stringify({ type: 'agent/inbox/spliced', data: { target: 'next-step', start: 0, inserted: [message] } })}\n`, 'utf8')
        const snapshot = snapshots.find((item) => item.header.id === id)
        snapshot.sizeBytes = statSync(paths.get(id)).size
        snapshot.eventCount += 1
      },
    }
    agents.set(id, agent)
    return agent
  }
  async function addSession(title, index = 0) {
    const id = `session-${randomUUID()}`
    const createdAt = Date.now() - (100 - index) * 1000
    const directory = join(home, 'sessions', '--C-harness--', id)
    await mkdir(directory, { recursive: true })
    const path = join(directory, 'session.v4.jsonl')
    const events = [
      { type: 'session', id, createdAt, cwd: workspace.path, isSeeded: false, agentPreset: 'standard' },
      { type: 'session/title', seq: 1, time: createdAt + 1, data: { title, source: { kind: 'user' } } },
      {
        type: 'user/message',
        seq: 2,
        time: createdAt + 2,
        data: { id: randomUUID(), role: 'user', content: [{ type: 'text', text: `Сообщение сессии ${title}: проверка ротации.` }], source: { kind: 'user' } },
      },
      { type: 'assistant/message', seq: 3, time: createdAt + 3, data: { message: { content: [{ type: 'text', text: 'Готово.' }] } } },
    ]
    await writeFile(path, `${events.map((event) => JSON.stringify(event)).join('\n')}\n`, 'utf8')
    await utimes(path, (createdAt + 10) / 1000, (createdAt + 10) / 1000)
    paths.set(id, path)
    const snapshot = {
      header: { id, createdAt, cwd: workspace.path, isSeeded: false, agentPreset: 'standard' },
      location: { path },
      sizeBytes: 0,
      eventCount: events.length,
    }
    snapshots.push(snapshot)
    workspace.sessionIds.push(id)
    await refresh(id)
    return id
  }

  const sessionController = {
    async rename({ sessionId, title }) {
      const parsed = decode(await readFile(paths.get(sessionId), 'utf8'))
      const seq = parsed.reduce((max, event) => Math.max(max, Number(event.seq) || 0), 0) + 1
      await appendEvent(sessionId, { type: 'session/title', seq, time: Date.now(), data: { title, source: { kind: 'user' } } })
      return { title, seq }
    },
    async create(request) {
      const id = request.sessionId ?? `session-${randomUUID()}`
      if (paths.has(id)) return { sessionId: id, agentPreset: request.agentPreset ?? 'standard' }
      const createdAt = Date.now()
      const directory = join(home, 'sessions', '--C-harness--', id)
      await mkdir(directory, { recursive: true })
      const path = join(directory, 'session.v4.jsonl')
      const events = [{ type: 'session', id, createdAt, cwd: workspace.path, isSeeded: false, agentPreset: request.agentPreset ?? 'standard' }]
      await writeFile(path, `${events.map((event) => JSON.stringify(event)).join('\n')}\n`, 'utf8')
      paths.set(id, path)
      const snapshot = {
        header: { id, createdAt, cwd: workspace.path, isSeeded: false, agentPreset: request.agentPreset ?? 'standard' },
        location: { path },
        sizeBytes: 0,
        eventCount: 1,
      }
      snapshots.push(snapshot)
      workspace.sessionIds.push(id)
      await refresh(id)
      agentFor(id)
      return { sessionId: id, agentPreset: request.agentPreset ?? 'standard' }
    },
    async resolveAgent(sessionId) {
      if (!paths.has(sessionId)) return { error: new Error('session not found') }
      return { agent: agentFor(sessionId) }
    },
  }
  const ctx = {
    effect(fn) { fn(); return () => {} },
    connection: { fetch: { register(options) { routes.set(options.path, options); return () => {} } } },
    tools: { register() { return () => {} } },
    get(key) {
      if (key === 'sessionPersistence') return { list: async () => snapshots }
      if (key === 'sessionController') return sessionController
      if (key === 'workspaceRegistry') {
        return {
          list: () => [workspace],
          archivedSessionIds: archived,
          async archiveSession(id) {
            if (state.archiveError !== null) throw new Error(state.archiveError)
            if (!archived.includes(id)) archived.push(id)
          },
        }
      }
      if (key === 'sessions') {
        return {
          async flush() {
            state.flushCalls += 1
            return state.flushResult
          },
        }
      }
      if (key === 'agents') return { get: (id) => agents.get(id) }
      if (key === 'sessionQuery') {
        return { readSession: async (id) => ({ events: decode(await readFile(paths.get(id), 'utf8')) }) }
      }
      return undefined
    },
  }
  apply(ctx)
  return {
    state,
    get flushCalls() { return state.flushCalls },
    get flushResult() { return state.flushResult },
    set flushResult(value) { state.flushResult = value },
    get archiveError() { return state.archiveError },
    set archiveError(value) { state.archiveError = value },
    get archived() { return state.archived },
    get snapshots() { return state.snapshots },
    get workspace() { return state.workspace },
    get home() { return state.home },
    get downloads() { return state.downloads },
    get agents() { return state.agents },
    get paths() { return state.paths },
    ctx, addSession, appendEvent, agentFor,
    async readEvents(id) { return decode(await readFile(paths.get(id), 'utf8')) },
    async call(path, payload = {}) {
      const request = new Request(`http://127.0.0.1${path}`, {
        method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(payload),
      })
      const response = await routes.get(path).fetch(request)
      return { status: response.status, body: await response.json() }
    },
    async cleanup() {
      for (const [key, value] of Object.entries(previous)) {
        if (value === undefined) delete process.env[key]
        else process.env[key] = value
      }
      await rm(root, { recursive: true, force: true })
    },
  }
}

test('«только сжать»: файлы и выжимка без изменения сессии', async () => {
  const env = await setup()
  try {
    const sourceId = await env.addSession('Обычная сессия')
    const result = await runCompactAction(env.ctx, { action: 'compress', sessionId: sourceId, budget: 1500 })
    assert.equal(result.action, 'compress')
    assert.equal(result.files.length, 2)
    assert.equal(env.archived.length, 0)
    assert.equal(env.flushCalls, 0)
    assert.equal((await env.readEvents(sourceId)).filter((event) => event.type === 'session/title').at(-1).data.title, 'Обычная сессия')
  } finally {
    await env.cleanup()
  }
})

test('архивирование: новые имена, архив, файлы и выбор следующей активной сессии', async () => {
  const env = await setup()
  try {
    const otherId = await env.addSession('Другая сессия', 0)
    const sourceId = await env.addSession('DSH HOME - от 15.12.26', 1)
    const stamp = dateStamp(new Date())
    const result = await runCompactAction(env.ctx, { action: 'archive', sessionId: sourceId, budget: 2000 })
    assert.equal(result.action, 'archive')
    assert.equal(result.files.length, 2)
    assert.equal(result.rotation.archiveTitle, `DSH HOME - архив (до ${stamp})`)
    assert.ok(env.archived.includes(sourceId))
    assert.equal(result.rotation.nextSessionId, otherId)
    assert.equal(result.rotation.workspaceId, env.workspace.id)
    assert.equal(env.agentFor(sourceId).inbox.nextStep.length, 0)
    assert.equal(result.rotation.nextSessionId === sourceId, false)
  } finally {
    await env.cleanup()
  }
})

test('архив без других сессий возвращает workspaceId и null вместо самоперехода', async () => {
  const env = await setup()
  try {
    const sourceId = await env.addSession('Одинокая сессия')
    const result = await runCompactAction(env.ctx, { action: 'archive', sessionId: sourceId, budget: 2000 })
    assert.equal(result.rotation.nextSessionId, null)
    assert.equal(result.rotation.workspaceId, env.workspace.id)
  } finally {
    await env.cleanup()
  }
})

test('новая сессия: 10k-выжимка уходит в durable next-step, файл только длинный', async () => {
  const env = await setup()
  try {
    const sourceId = await env.addSession('DSH HOME - от 15.12.26')
    const stamp = dateStamp(new Date())
    const result = await runCompactAction(env.ctx, { action: 'new', sessionId: sourceId, budget: 1500 })
    assert.equal(result.action, 'new')
    assert.equal(result.rotation.archiveTitle, `DSH HOME - архив (до ${stamp})`)
    assert.equal(result.rotation.newSessionTitle, `DSH HOME - от ${stamp}`)
    assert.equal(result.files.length, 1, 'короткий 10k-файл в Загрузки не сохраняется')
    assert.match(result.files[0].name, /200 000/)
    assert.ok(result.markdown.length > 0)
    assert.ok(result.after <= 10_000 + 200)
    assert.ok(env.archived.includes(sourceId))
    assert.equal(env.flushCalls, 1)

    assert.notEqual(result.rotation.newSessionId, sourceId)
    const newEvents = await env.readEvents(result.rotation.newSessionId)
    const pending = extractPendingHandoffs(newEvents)
    assert.equal(pending.length, 1)
    assert.equal(pending[0].handoffId, result.rotation.handoffId)
    assert.equal(pending[0].sourceSessionId, sourceId)
    assert.equal(pending[0].sourceTitle, 'DSH HOME - от 15.12.26')
    assert.equal(pending[0].targetTitle, `DSH HOME - от ${stamp}`)
    assert.ok(pending[0].textChars > 0)
    assert.equal(pending[0].sourceTitle, 'DSH HOME - от 15.12.26')
    assert.equal(env.agentFor(result.rotation.newSessionId).status, 'idle')
    const injected = newEvents.find((event) => event.type === 'agent/inbox/spliced').data.inserted[0]
    assert.equal(injected.role, 'user')
    assert.equal(injected.source.kind, HANDOFF_SOURCE_KIND)
    assert.equal(injected.source.form, 'recall')
    assert.match(injected.content[0].text, /Не выполняй старые задачи самостоятельно/)
    assert.equal(newEvents.some((event) => event.type === 'turn/start' || event.type === 'assistant/message'), false)

    const state = await env.call('/api/dsh-compact/state')
    assert.equal(state.status, 200)
    assert.equal(state.body.pendingHandoffs.length, 1)
    assert.equal(state.body.pendingHandoffs[0].sessionId, result.rotation.newSessionId)
    assert.equal(state.body.pendingHandoffs[0].handoffId, result.rotation.handoffId)
    const source = state.body.sessions.find((session) => session.id === sourceId)
    const target = state.body.sessions.find((session) => session.id === result.rotation.newSessionId)
    assert.equal(source.archived, true)
    assert.equal(target.title, `DSH HOME - от ${stamp}`)
    assert.equal(state.body.unfinishedHandoffs.length, 0)
    const records = await listHandoffRecords(env.home)
    assert.equal(records[0].status, 'delivered')
  } finally {
    await env.cleanup()
  }
})

test('совпадающие имена получают (2), затем (3), ничего не перезаписывается', async () => {
  const env = await setup()
  try {
    const stamp = dateStamp(new Date())
    const oldArchive = await env.addSession(`Дом - архив (до ${stamp})`, 0)
    const oldNew = await env.addSession(`Дом - от ${stamp}`, 1)
    const sourceId = await env.addSession(`Дом - от 15.12.26`, 2)
    const result = await runCompactAction(env.ctx, { action: 'new', sessionId: sourceId, budget: 10000 })
    assert.equal(result.rotation.archiveTitle, `Дом - архив (до ${stamp}) (2)`)
    assert.equal(result.rotation.newSessionTitle, `Дом - от ${stamp} (2)`)
    assert.notEqual(oldArchive, sourceId)
    assert.notEqual(oldNew, result.rotation.newSessionId)
    assert.equal(env.archived.includes(oldArchive), false)
    assert.equal(env.archived.includes(oldNew), false)
    assert.equal(env.archived.includes(sourceId), true)
  } finally {
    await env.cleanup()
  }
})

test('сбой после inject: повтор продолжает операцию без дубля сессии и сообщения', async () => {
  const env = await setup()
  try {
    const sourceId = await env.addSession('DSH HOME - от 15.12.26')
    env.flushResult = false
    await assert.rejects(runCompactAction(env.ctx, { action: 'new', sessionId: sourceId, budget: 10000 }), /flush=false/)
    const afterFailure = await listHandoffRecords(env.home)
    assert.equal(afterFailure.length, 1)
    assert.equal(afterFailure[0].status, 'created')
    const newId = afterFailure[0].targetSessionId
    assert.equal(env.archived.includes(sourceId), true)
    assert.equal(env.agentFor(newId).inbox.nextStep.length, 1)
    const filesAfterFailure = await readdir(env.downloads)
    assert.equal(filesAfterFailure.length, 1)
    const stateAfterFailure = await env.call('/api/dsh-compact/state')
    assert.equal(stateAfterFailure.body.unfinishedHandoffs.length, 1)
    assert.equal(stateAfterFailure.body.unfinishedHandoffs[0].targetSessionId, newId)

    // Имитируем перезапуск DSH: агенты в памяти потеряны, pending должен
    // восстановиться из файла, а повтор action — не добавить второе сообщение.
    env.agents.clear()
    env.flushResult = true
    const retry = await runCompactAction(env.ctx, { action: 'new', sessionId: sourceId, budget: 10000 })
    assert.equal(retry.action, 'new')
    assert.equal(retry.rotation.newSessionId, newId)
    const snapshots = env.snapshots.filter((snapshot) => snapshot.header.id !== sourceId)
    assert.equal(snapshots.length, 1, 'новая сессия ровно одна')
    assert.equal((await env.readEvents(newId)).filter((event) => event.type === 'user/message').length, 0)
    assert.equal(extractPendingHandoffs(await env.readEvents(newId)).length, 1)
    assert.deepEqual(await readdir(env.downloads), filesAfterFailure, 'повтор не создаёт новых файлов')
    assert.equal((await env.call('/api/dsh-compact/state')).body.unfinishedHandoffs.length, 0)
  } finally {
    await env.cleanup()
  }
})

test('удаление: host только создаёт оба файла и не удаляет сессию сам', async () => {
  const env = await setup()
  try {
    const sourceId = await env.addSession('Удаляемая сессия')
    const result = await runCompactAction(env.ctx, { action: 'delete', sessionId: sourceId, budget: 1000 })
    assert.equal(result.action, 'delete')
    assert.equal(result.files.length, 2)
    assert.equal(result.deleteEndpoint, '/api/session-delete/delete')
    assert.equal(result.rotation, undefined)
    assert.equal(env.archived.length, 0)
    assert.equal(env.paths.has(sourceId), true)
    assert.equal(env.flushCalls, 0)
  } finally {
    await env.cleanup()
  }
})

test('ошибки: неизвестное действие, архивная сессия и занятость архива не теряют файлы', async () => {
  const env = await setup()
  try {
    const sourceId = await env.addSession('DSH HOME - от 15.12.26')
    await assert.rejects(runCompactAction(env.ctx, { action: 'explode', sessionId: sourceId }), /неизвестное действие/)
    env.archiveError = 'сессия выполняется'
    await assert.rejects(runCompactAction(env.ctx, { action: 'archive', sessionId: sourceId, budget: 1000 }), /выполняется/)
    const title = (await env.readEvents(sourceId)).filter((event) => event.type === 'session/title').at(-1).data.title
    assert.equal(title, 'DSH HOME - от 15.12.26', 'при отказе архива имя откатано')
    assert.equal(env.archived.length, 0)
    assert.equal((await readdir(env.downloads)).length, 2, 'файлы остались')

    env.archiveError = null
    const archived = await runCompactAction(env.ctx, { action: 'archive', sessionId: sourceId, budget: 1000 })
    assert.equal(archived.action, 'archive')
    const before = (await readdir(env.downloads)).length
    await assert.rejects(runCompactAction(env.ctx, { action: 'archive', sessionId: sourceId }), /уже находится в архиве/)
    assert.equal((await readdir(env.downloads)).length, before, 'повторный отказ не плодит файлы')
  } finally {
    await env.cleanup()
  }
})

test('pending исчезает после первого сообщения, завершённый журнал убирается', async () => {
  const env = await setup()
  try {
    const sourceId = await env.addSession('Дом - от 15.12.26')
    const result = await runCompactAction(env.ctx, { action: 'new', sessionId: sourceId, budget: 10000 })
    const newId = result.rotation.newSessionId
    await env.appendEvent(newId, { type: 'agent/inbox/spliced', data: { target: 'next-step', start: 0, removedCount: 1, inserted: [] } })
    await env.appendEvent(newId, { type: 'turn/start', data: { turn: 1 } })
    const state = await env.call('/api/dsh-compact/state')
    assert.equal(state.body.pendingHandoffs.length, 0)
    assert.equal((await listHandoffRecords(env.home)).length, 0)
  } finally {
    await env.cleanup()
  }
})
