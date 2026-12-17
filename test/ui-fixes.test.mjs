/**
 * Регрессии по итогам аудита: честные сообщения при отказе буфера и
 * скачивания, подписи полей для скринридера и озвучивание ошибок/успеха.
 */
import test from 'node:test'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import vm from 'node:vm'

const SOURCE = await readFile(new URL('../client.js', import.meta.url), 'utf8')
const PLUGIN = 'dsh-compact'
const SESSION = { id: 'abc12345', title: 'Сессия', createdAt: 1795800000000, updatedAt: 1795803600000, root: true }

function makeReact(cells = []) {
  let index = 0
  return {
    createElement(type, props, ...children) {
      return { type, props: props ?? {}, children: children.flat(Infinity) }
    },
    useState(initial) {
      const current = index++
      if (current >= cells.length) {
        cells[current] = { value: typeof initial === 'function' ? initial() : initial }
      }
      return [cells[current].value, (next) => {
        cells[current].value = typeof next === 'function' ? next(cells[current].value) : next
      }]
    },
    useEffect() {},
    useCallback(fn) { return fn },
    useMemo(fn) { return fn() },
    useRef(value) { return { current: value } },
  }
}

function survey(node, acc = { nodes: [], texts: [] }) {
  if (node === null || node === undefined || node === false || node === true) return acc
  if (typeof node === 'string' || typeof node === 'number') {
    acc.texts.push(String(node))
    return acc
  }
  if (Array.isArray(node)) {
    for (const item of node) survey(item, acc)
    return acc
  }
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

function baseCells(overrides = {}) {
  const values = {
    0: true, // open
    1: { sessions: [SESSION], zstd: true, settings: { minBudget: 300, maxBudget: 200000 } }, // state
    2: false, // loading
    3: SESSION.id, // selectedId
    4: '6000', // budget
    5: false, // saveFile
    6: null, // result
    7: false, // busy
    8: '', // error
    9: '', // notice
    10: 'compress', // tab
    11: 'today', // digestPeriod
    12: null, // digestResult
    13: false, // digestBusy
    14: null, // exportResult
    15: false, // exportBusy
    16: null, // diskReport
    17: false, // diskBusy
  }
  for (const [key, value] of Object.entries(overrides)) values[Number(key)] = value
  return Object.keys(values)
    .map(Number)
    .sort((a, b) => a - b)
    .map((key) => ({ value: values[key] }))
}

function render(overrides = {}, clipboardOk = true) {
  const cells = baseCells(overrides)
  let registration
  const sandbox = {
    window: { __ModuleLoader__: { load(options) { registration = options } } },
    navigator: {
      clipboard: {
        writeText: async () => {
          if (!clipboardOk) throw new Error('clipboard denied')
        },
      },
    },
    console,
  }
  vm.runInNewContext(SOURCE, sandbox, { filename: 'client.js' })
  const module = registration.factory((name) => {
    if (name === 'react') return makeReact(cells)
    throw new Error(`неожиданный require: ${name}`)
  })
  const locales = []
  const slots = []
  module.apply({
    locale: {
      register(namespace, dictionaries) { locales.push(dictionaries) },
      bind() { return (key) => `t:${key}` },
    },
    slots: {
      inject(name, callback) { callback() },
      register(options, component) { slots.push({ options, component }); return () => {} },
    },
  })
  const section = slots.find((item) => item.options.name === 'plugins.detail.section')
  const view = survey(section.component({ subject: { kind: 'bundle', pkg: { name: PLUGIN } } }))
  return { ...view, cells, locales }
}

test('сжатие: отказ буфера показывает ошибку, а не тишину или ложный успех', async () => {
  const reply = { markdown: '# Выжимка\n\n- пункт', before: 100, after: 20 }
  const failed = render({ 6: reply }, false)
  failed.nodes.find((node) => node.type === 'button' && node.props?.title === 't:copyTitle').props.onClick()
  await new Promise((resolve) => setImmediate(resolve))
  assert.equal(failed.cells[8].value, 't:copyFailed', 'ошибка копирования видна пользователю')
  assert.equal(failed.cells[9].value, '', 'ложного «скопировано» нет')

  const ok = render({ 6: reply }, true)
  ok.nodes.find((node) => node.type === 'button' && node.props?.title === 't:copyTitle').props.onClick()
  await new Promise((resolve) => setImmediate(resolve))
  assert.equal(ok.cells[8].value, '', 'старая ошибка сбрасывается при успехе')
  assert.equal(ok.cells[9].value, 't:copied')
})

test('дайджест и экспорт: отказ буфера даёт понятную ошибку', async () => {
  const digest = render({ 10: 'digest', 12: { markdown: '# Дайджест' } }, false)
  digest.nodes.find((node) => node.type === 'button' && node.props?.title === 't:digestCopyTitle').props.onClick()
  await new Promise((resolve) => setImmediate(resolve))
  assert.equal(digest.cells[8].value, 't:copyFailed')

  const exported = render({
    10: 'export',
    14: { fileName: 'a.md', markdown: '# Экспорт', chars: 9, stats: { messages: 1, dropped: 0 } },
  }, false)
  exported.nodes.find((node) => node.type === 'button' && node.props?.title === 't:exportCopyTitle').props.onClick()
  await new Promise((resolve) => setImmediate(resolve))
  assert.equal(exported.cells[8].value, 't:copyFailed')
})

test('скачивание экспорта: при заблокированном браузером файле показывается ошибка', () => {
  const view = render({
    10: 'export',
    14: { fileName: 'a.md', markdown: '# Экспорт', chars: 9, stats: { messages: 1, dropped: 0 } },
  })
  const download = view.nodes.find((node) => node.type === 'button' && node.props?.title === 't:exportDownloadTitle')
  download.props.onClick()
  assert.equal(view.cells[8].value, 't:exportDownloadFailed')
  assert.equal(view.cells[9].value, '')
})

test('ошибка и успех озвучиваются, поля сессии и размера подписаны', () => {
  const error = render({ 8: 'Не удалось загрузить список сессий' })
  const errorBox = error.nodes.find((node) => node.type === 'div' && node.props?.role === 'alert')
  assert.ok(errorBox, 'ошибка имеет role=alert')
  assert.match(textsOf(errorBox).join(''), /Не удалось загрузить/)

  const ok = render({ 9: 'Выжимка скопирована в буфер обмена' })
  const statusBox = ok.nodes.find((node) => node.type === 'div' && node.props?.role === 'status' && textsOf(node).join('').includes('скопирована'))
  assert.ok(statusBox, 'успешное сообщение имеет role=status')
  assert.equal(statusBox.props['aria-live'], 'polite')

  const select = ok.nodes.find((node) => node.type === 'select')
  assert.equal(select.props['aria-label'], 't:sessionLabel')
  const budget = ok.nodes.find((node) => node.type === 'input' && node.props?.type === 'number')
  assert.equal(budget.props['aria-label'], 't:budgetLabel')
})

test('словари: новые ключи ошибок есть в en и ru', () => {
  const { locales } = render()
  const dictionaries = locales[0]
  assert.deepEqual(Object.keys(dictionaries.en).sort(), Object.keys(dictionaries.ru).sort())
  for (const key of ['copyFailed', 'exportDownloadFailed']) {
    assert.ok(dictionaries.en[key].length > 0, `en.${key}`)
    assert.ok(dictionaries.ru[key].length > 0, `ru.${key}`)
  }
})

test('изменение бюджета сбрасывает старую выжимку, ошибку и уведомление', () => {
  const view = render({
    4: '6000',
    6: { markdown: '# Старая выжимка', before: 1000, after: 100 },
    8: 'старая ошибка',
    9: 'старое уведомление',
  })
  const budget = view.nodes.find((node) => node.type === 'input' && node.props?.type === 'number')
  assert.ok(budget, 'поле бюджета на месте')
  budget.props.onChange({ target: { value: '8000' } })
  assert.equal(view.cells[4].value, '8000', 'новый бюджет введён')
  assert.equal(view.cells[6].value, null, 'старый предпросмотр очищен')
  assert.equal(view.cells[8].value, '', 'старая ошибка очищена')
  assert.equal(view.cells[9].value, '', 'старое уведомление очищено')
})

test('во время запроса параметры, вкладки и обновление заблокированы', () => {
  const compress = render({ 7: true, 6: { markdown: '# Старая выжимка', before: 1000, after: 100 } })
  assert.equal(compress.nodes.find((node) => node.type === 'select').props.disabled, true, 'сессия заблокирована во время сжатия')
  const budget = compress.nodes.find((node) => node.type === 'input' && node.props?.type === 'number')
  assert.equal(budget.props.disabled, true, 'бюджет заблокирован во время сжатия')
  const compressTabs = compress.nodes.filter((node) => node.props?.['data-dsh-compact-tab'] !== undefined)
  assert.equal(compressTabs.length, 4, 'вкладки и ссылка «Экспорт» на месте')
  assert.ok(compressTabs.every((node) => node.props.disabled === true), 'вкладки заблокированы во время сжатия')
  const refresh = compress.nodes.find((node) => node.type === 'button' && String(node.props?.className ?? '').includes('dshcm-page-refresh'))
  assert.equal(refresh.props.disabled, true, 'обновление заблокировано во время сжатия')

  const digest = render({ 10: 'digest', 13: true })
  const periods = digest.nodes.filter((node) => node.props?.['data-dsh-compact-period'] !== undefined)
  assert.equal(periods.length, 3, 'три периода дайджеста')
  assert.ok(periods.every((node) => node.props.disabled === true), 'периоды заблокированы во время сборки дайджеста')

  const exported = render({ 10: 'export', 15: true })
  assert.equal(exported.nodes.find((node) => node.type === 'select').props.disabled, true, 'сессия заблокирована во время экспорта')
})
