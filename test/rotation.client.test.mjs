/**
 * Клиентский сценарий ротации: «Сжать» сначала спрашивает действие, затем
 * вызывает /action; удаление идёт вторым запросом в dsh-sessions только после
 * успешного создания файлов; новая сессия и pending-список используют
 * uiWorkspace.openSession. DOM/браузер не нужны — проверяется дерево и вызовы.
 */
import test from 'node:test'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import vm from 'node:vm'

const SOURCE = await readFile(new URL('../client.js', import.meta.url), 'utf8')
const flush = async () => { for (let index = 0; index < 8; index += 1) await new Promise((resolve) => setImmediate(resolve)) }

function makeReact(initialStates) {
  const buckets = new Map([['main', { states: [...initialStates], index: 0 }]])
  let bucket = buckets.get('main')
  let rerender = () => {}
  return {
    reset(name = 'main') {
      if (!buckets.has(name)) buckets.set(name, { states: [], index: 0 })
      bucket = buckets.get(name)
      bucket.index = 0
    },
    setRerender(fn) { rerender = fn },
    api: {
      createElement(type, props, ...children) { return { type, props: props ?? {}, children: children.flat(Infinity) } },
      useState(initial) {
        const ownBucket = bucket
        const position = ownBucket.index++
        if (ownBucket.states.length <= position) ownBucket.states.push(typeof initial === 'function' ? initial() : initial)
        return [ownBucket.states[position], (value) => {
          ownBucket.states[position] = typeof value === 'function' ? value(ownBucket.states[position]) : value
          rerender()
        }]
      },
      useEffect() {},
      useCallback(fn) { return fn },
      useMemo(fn) { return fn() },
      useRef(value) { return { current: value } },
    },
  }
}

function survey(node, acc = { nodes: [], texts: [] }) {
  if (node === null || node === undefined || node === false || node === true) return acc
  if (typeof node === 'string' || typeof node === 'number') { acc.texts.push(String(node)); return acc }
  if (Array.isArray(node)) { for (const item of node) survey(item, acc); return acc }
  if (typeof node !== 'object') return acc
  if (typeof node.type === 'function') {
    survey(node.type({ ...(node.props ?? {}), children: node.children }), acc)
    return acc
  }
  acc.nodes.push(node)
  for (const child of node.children ?? []) survey(child, acc)
  return acc
}

function textsOf(node, out = []) {
  for (const child of node.children ?? []) {
    if (typeof child === 'string' || typeof child === 'number') out.push(String(child))
    else if (child !== null && typeof child === 'object') textsOf(child, out)
  }
  return out
}

function loadedState(extra = {}) {
  return {
    sessions: [{ id: 'abc12345', title: 'DSH HOME - от 15.12.26', createdAt: 1700000000000, archived: false }],
    zstd: true,
    settings: { minBudget: 300, maxBudget: 200000 },
    pendingHandoffs: [],
    unfinishedHandoffs: [],
    ...extra,
  }
}

function boot({ chooserOpen = false, confirmDelete = false, state = loadedState(), response, deleteResponse } = {}) {
  const calls = []
  const opened = []
  const started = []
  let fetchImpl = async () => { throw new Error('fetch not expected') }
  let registration
  vm.runInNewContext(SOURCE, {
    window: { __ModuleLoader__: { load(options) { registration = options } } },
    console,
    fetch: (...args) => fetchImpl(...args),
  }, { filename: 'client.js' })
  const initial = [
    true, state, false, 'abc12345', '10000', true, null, false, '', '',
    'compress', 'today', null, false, null, false, null, false,
    chooserOpen, confirmDelete, '',
  ]
  const react = makeReact(initial)
  const module = registration.factory((name) => {
    if (name === 'react') return react.api
    throw new Error(`unexpected require: ${name}`)
  })
  const slots = []
  const uiWorkspace = {
    openSession(id) { opened.push(id) },
    async startSession(workspaceId) { started.push(workspaceId) },
  }
  const ctx = {
    locale: { register() {}, bind() { return (key) => `t:${key}` } },
    slots: { inject(_name, callback) { callback() }, register(options, component) { slots.push({ options, component }); return () => {} } },
    uiWorkspace,
    get(name) { return name === 'uiWorkspace' ? uiWorkspace : undefined },
  }
  module.apply(ctx)
  const section = slots.find((item) => item.options.name === 'plugins.detail.section')
  const overlay = slots.find((item) => item.options.name === 'shell.overlay')
  let current = { nodes: [], texts: [] }
  let currentOverlay = { nodes: [], texts: [] }
  const render = () => {
    react.reset('main')
    current = survey(section.component({ subject: { kind: 'bundle', pkg: { name: 'dsh-compact' } } }))
    if (overlay !== undefined) {
      react.reset('overlay')
      currentOverlay = survey(overlay.component({}))
    }
    return current
  }
  react.setRerender(render)
  render()
  fetchImpl = async (path, init) => {
    const body = JSON.parse(init.body)
    calls.push({ path, body })
    if (path === '/api/session-delete/delete') {
      return { ok: true, status: 200, text: async () => JSON.stringify(deleteResponse ?? { overall: 'done', layers: {} }) }
    }
    return { ok: true, status: 200, text: async () => JSON.stringify(response ?? { ok: true, files: [], markdown: '' }) }
  }
  return {
    calls, opened, started, react,
    get nodes() { return current.nodes },
    get texts() { return current.texts },
    get overlayTexts() { return currentOverlay.texts },
    overlayButton(text) { return currentOverlay.nodes.find((node) => node.type === 'button' && textsOf(node).includes(text)) },
    button(text) { return current.nodes.find((node) => node.type === 'button' && textsOf(node).includes(text)) },
    async click(button) { assert.ok(button?.props?.onClick, 'button has onClick'); button.props.onClick(); await flush() },
  }
}

test('«Сжать» сначала открывает выбор из четырёх действий и ничего не вызывает', async () => {
  const app = boot()
  await app.click(app.button('t:compress'))
  for (const key of ['actionCompress', 'actionArchive', 'actionNew', 'actionDelete']) {
    assert.ok(app.button(`t:${key}`), `нет кнопки ${key}`)
  }
  assert.ok(app.texts.includes('t:actionTitle'))
  assert.ok(app.texts.includes('t:actionIntro'))
  assert.equal(app.calls.length, 0, 'до выбора действия запросов нет')
  assert.equal(app.button('t:actionNew').props.title, 't:actionNewHint')
  assert.equal(app.button('t:actionDelete').props.title, 't:actionDeleteHint')
  for (const hint of ['actionCompressHint', 'actionArchiveHint', 'actionNewHint', 'actionDeleteHint']) {
    assert.ok(app.texts.includes(`t:${hint}`), `пояснение ${hint} видно без наведения`)
  }
  assert.ok(app.button('t:actionCancel'))
})

test('рабочий экран: пустой результат скрыт, бюджет меняется быстрыми кнопками', async () => {
  const app = boot()
  assert.ok(!app.texts.includes('t:resultLabel'), 'до сжатия нет пустой карточки результата')
  assert.equal(app.nodes.filter((node) => node.props?.['data-dsh-compact-budget'] !== undefined).length, 4)
  const active = app.nodes.find((node) => node.props?.['data-dsh-compact-budget'] === '10000')
  assert.equal(active.props['aria-pressed'], 'true')
  await app.click(app.button('25 000'))
  const input = app.nodes.find((node) => node.type === 'input' && node.props?.type === 'number')
  assert.equal(input.props.value, '25000')
  assert.equal(app.nodes.find((node) => node.props?.['data-dsh-compact-budget'] === '25000').props['aria-pressed'], 'true')
  assert.equal(app.calls.length, 0, 'выбор размера ещё не запускает сжатие')
})

test('архивная сессия: подсказка и только «сжать» / «удалить»', () => {
  const app = boot({
    chooserOpen: true,
    state: loadedState({
      sessions: [{ id: 'abc12345', title: 'Старая сессия', createdAt: 1700000000000, archived: true }],
    }),
  })
  assert.ok(app.texts.includes('t:archivedActionsHint'))
  assert.ok(app.button('t:actionCompress'))
  assert.ok(app.button('t:actionDelete'))
  assert.equal(app.button('t:actionArchive'), undefined, 'архивировать повторно не предлагается')
  assert.equal(app.button('t:actionNew'), undefined, 'новая сессия из архивной не предлагается')
})

test('выбор «только сжать» шлёт action=compress, не трогая навигацию', async () => {
  const app = boot({
    chooserOpen: true,
    response: {
      ok: true, action: 'compress', markdown: '# short', files: [{ name: 'short.md' }, { name: 'long.md' }],
    },
  })
  await app.click(app.button('t:actionCompress'))
  assert.equal(app.calls.length, 1)
  assert.equal(app.calls[0].path, '/api/dsh-compact/action')
  assert.equal(app.calls[0].body.action, 'compress')
  assert.equal(app.calls[0].body.sessionId, 'abc12345')
  assert.equal(app.calls[0].body.save, true)
  assert.equal(app.texts.includes('t:savedFiles'), true)
  assert.equal(app.opened.length, 0)
  assert.equal(app.started.length, 0)
})

test('новая сессия: action=new и automatic openSession по id', async () => {
  const app = boot({
    chooserOpen: true,
    response: {
      ok: true,
      action: 'new',
      markdown: '# short',
      files: [{ name: 'DSH - 200 000.md' }],
      rotation: {
        newSessionId: 'session-new-1', newSessionTitle: 'DSH HOME - от 16.12.26',
        archiveTitle: 'DSH HOME - архив (до 16.12.26)', handoffChars: 10042,
      },
    },
  })
  await app.click(app.button('t:actionNew'))
  assert.equal(app.calls.length, 1)
  assert.equal(app.calls[0].body.action, 'new')
  assert.deepEqual(app.opened, ['session-new-1'])
  assert.equal(app.started.length, 0)
  assert.ok(app.texts.some((text) => text.includes('t:newDone')))
  assert.ok(app.overlayTexts.includes('t:transferDoneTitle'), 'глобальный статус виден после перехода в новую сессию')
  assert.ok(app.overlayTexts.some((text) => text.includes('t:newDone')), 'статус объясняет, что контекст ждёт первого сообщения')
  assert.ok(app.overlayButton('t:statusDismiss'), 'статус можно закрыть вручную')
  assert.ok(app.button('t:copy'), 'предпросмотр новой выжимки остаётся доступен')
})

test('архивирование: переход в nextSessionId, иначе startSession(workspaceId)', async () => {
  const withNext = boot({
    chooserOpen: true,
    response: { ok: true, action: 'archive', markdown: '#x', files: [{ name: 'a.md' }], rotation: { archiveTitle: 'A', nextSessionId: 'session-other', workspaceId: 'ws-1' } },
  })
  await withNext.click(withNext.button('t:actionArchive'))
  assert.deepEqual(withNext.opened, ['session-other'])
  assert.deepEqual(withNext.started, [])
  assert.equal(withNext.calls[0].body.action, 'archive')

  const withoutNext = boot({
    chooserOpen: true,
    response: { ok: true, action: 'archive', markdown: '#x', files: [{ name: 'a.md' }], rotation: { archiveTitle: 'A', nextSessionId: null, workspaceId: 'ws-1' } },
  })
  await withoutNext.click(withoutNext.button('t:actionArchive'))
  assert.deepEqual(withoutNext.opened, [])
  assert.deepEqual(withoutNext.started, ['ws-1'])
})

test('удаление: сначала файлы, затем отдельное подтверждение и только потом delete с confirm=delete', async () => {
  const app = boot({
    chooserOpen: true,
    response: { ok: true, action: 'delete', markdown: '#saved', files: [{ name: 'short.md' }, { name: 'long.md' }], deleteEndpoint: '/api/session-delete/delete' },
    deleteResponse: { overall: 'done', layers: { local: { status: 'done' }, mirror: { status: 'done' }, primary: { status: 'done' } } },
  })
  await app.click(app.button('t:actionDelete'))
  assert.deepEqual(app.calls.map((call) => call.path), ['/api/dsh-compact/action'], 'сначала только выжимка и файлы')
  assert.equal(app.calls[0].body.action, 'delete')
  assert.ok(app.texts.includes('t:actionConfirmDeleteTitle'))
  assert.ok(app.texts.includes('t:savedFiles'), 'сообщение о сохранённых файлах видно до подтверждения')
  assert.ok(app.button('t:copy'), 'предпросмотр и файлы уже готовы')
  assert.equal(app.calls.some((call) => call.path === '/api/session-delete/delete'), false, 'без подтверждения удаления нет')
  await app.click(app.button('t:actionDeleteConfirm'))
  assert.deepEqual(app.calls.map((call) => call.path), ['/api/dsh-compact/action', '/api/session-delete/delete'])
  assert.equal(app.calls[0].body.action, 'delete')
  assert.deepEqual(app.calls[1].body, { sessionId: 'abc12345', confirm: 'delete', deleteFiles: false })
  assert.ok(app.texts.includes('t:deleteDone'))
})

test('частичное удаление: файлы остаются, текст честный, есть повтор без нового сжатия', async () => {
  const app = boot({
    chooserOpen: true,
    response: { ok: true, action: 'delete', markdown: '#saved', files: [{ name: 'short.md' }, { name: 'long.md' }] },
    deleteResponse: {
      overall: 'partial',
      layers: {
        local: { status: 'done' }, primary: { status: 'done' },
        secondary: { status: 'failed', error: 'нет доступа к Яндекс.Диску' },
      },
    },
  })
  await app.click(app.button('t:actionDelete'))
  await app.click(app.button('t:actionDeleteConfirm'))
  assert.ok(app.texts.includes('t:deletePartial'))
  assert.ok(app.texts.includes('#saved'), 'файлы/предпросмотр не потеряны')
  assert.equal(app.calls.filter((call) => call.path === '/api/dsh-compact/action').length, 1)
  await app.click(app.button('t:deleteRetry'))
  assert.equal(app.calls.filter((call) => call.path === '/api/dsh-compact/action').length, 1, 'повтор не пересжимает')
  assert.equal(app.calls.filter((call) => call.path === '/api/session-delete/delete').length, 2)
})

test('«Незавершённые переносы»: видны на пустой сессии и открываются по id', async () => {
  const app = boot({
    state: loadedState({
      pendingHandoffs: [{
        sessionId: 'session-synced-1',
        title: 'DSH HOME - от 16.12.26',
        textChars: 10420,
        sourceTitle: 'DSH HOME - от 15.12.26',
        sourceSessionId: 'session-old',
        messageId: 'm-1',
        handoffId: 'h-1',
      }],
      unfinishedHandoffs: [{ id: 'h-2', targetTitle: 'Дом - от 16.12.26' }],
    }),
  })
  assert.ok(app.texts.includes('t:pendingTitle'))
  assert.ok(app.texts.includes('t:pendingHint'))
  assert.ok(app.texts.some((text) => text.includes('t:pendingState')), 'у ожидающей сессии явная пометка о переносе')
  assert.ok(app.texts.includes('t:unfinishedTitle'))
  await app.click(app.button('t:pendingOpen'))
  assert.deepEqual(app.opened, ['session-synced-1'])
})
