/**
 * Проверки новых страниц плагина: вкладки «Сжатие / Дайджест / Экспорт / Диск»,
 * дайджест с метриками и Markdown, полный экспорт с размером и сокращением,
 * отчёт по диску (области, топ-10, рекомендации, «только чтение»).
 *
 * `client.js` исполняется в vm с поддельным `window.__ModuleLoader__` и
 * минимальным React, как и остальные рендер-тесты плагина.
 */
import test from 'node:test'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import vm from 'node:vm'

const SOURCE = await readFile(new URL('../client.js', import.meta.url), 'utf8')
const PLUGIN = 'dsh-compact'

function makeReact(states = []) {
  let index = 0
  return {
    createElement(type, props, ...children) {
      return { type, props: props ?? {}, children: children.flat(Infinity) }
    },
    useState(initial) {
      const value = index < states.length
        ? states[index]
        : (typeof initial === 'function' ? initial() : initial)
      index += 1
      return [value, () => {}]
    },
    useEffect() {},
    useCallback(fn) { return fn },
    useMemo(fn) { return fn() },
    useRef(value) { return { current: value } },
  }
}

function loadClient() {
  let registration
  const sandbox = {
    window: { __ModuleLoader__: { load(options) { registration = options } } },
    console,
  }
  vm.runInNewContext(SOURCE, sandbox, { filename: 'client.js' })
  assert.ok(registration !== undefined, 'client.js не вызвал window.__ModuleLoader__.load')
  return registration
}

function makeContext(realI18n = false) {
  const locales = []
  const slots = []
  let registered = null
  const ctx = {
    locale: {
      register(namespace, dictionaries) {
        registered = dictionaries
        locales.push({ namespace, dictionaries })
      },
      bind() {
        if (!realI18n) return (key) => `t:${key}`
        return (key, params) => {
          const template = registered?.ru?.[key] ?? key
          return String(template).replace(/\{(\w+)\}/g, (_, name) => (params?.[name] === undefined ? `{${name}}` : String(params[name])))
        }
      },
    },
    slots: {
      inject(name, callback) { callback() },
      register(options, component) { slots.push({ options, component }); return () => {} },
    },
  }
  return { ctx, locales, slots }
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

function pageCss(nodes) {
  return nodes
    .filter((node) => node.type === 'style')
    .flatMap((node) => node.children)
    .join('\n')
}

const SESSION = {
  id: 'abc12345',
  title: 'Тестовая сессия',
  createdAt: 1795800000000,
  updatedAt: 1795803600000,
  path: 'C:\\Users\\x\\.dsh\\sessions\\p\\abc12345\\session.v4.jsonl.zstd',
  cwd: 'E:\\DeepSeek Harness',
  sizeBytes: 120000,
  eventCount: 183,
  root: true,
}

function baseStates(overrides = {}) {
  const defaults = {
    open: true,
    state: { sessions: [SESSION], zstd: true, settings: { minBudget: 300, maxBudget: 200000 } },
    loading: false,
    selectedId: SESSION.id,
    budget: '10000',
    saveFile: true,
    result: null,
    busy: false,
    error: '',
    notice: '',
    tab: 'compress',
    digestPeriod: 'today',
    digestResult: null,
    digestBusy: false,
    exportResult: null,
    exportBusy: false,
    diskReport: null,
    diskBusy: false,
  }
  const merged = { ...defaults, ...overrides }
  return [
    merged.open,
    merged.state,
    merged.loading,
    merged.selectedId,
    merged.budget,
    merged.saveFile,
    merged.result,
    merged.busy,
    merged.error,
    merged.notice,
    merged.tab,
    merged.digestPeriod,
    merged.digestResult,
    merged.digestBusy,
    merged.exportResult,
    merged.exportBusy,
    merged.diskReport,
    merged.diskBusy,
  ]
}

function renderFeature(overrides = {}, realI18n = false) {
  const registration = loadClient()
  const module = registration.factory((name) => {
    if (name === 'react') return makeReact(baseStates(overrides))
    throw new Error(`неожиданный require: ${name}`)
  })
  const { ctx, locales, slots } = makeContext(realI18n)
  module.apply(ctx)
  const section = slots.find((item) => item.options.name === 'plugins.detail.section')
  assert.ok(section, 'секция plugins.detail.section не зарегистрирована')
  const tree = section.component({ subject: { kind: 'bundle', pkg: { name: PLUGIN } } })
  return { ...survey(tree), locales }
}

const DIGEST = {
  ok: true,
  period: 'today',
  label: 'сегодня',
  dayText: '29.11.2026',
  title: 'Дайджест дня',
  totals: {
    sessions: 5,
    shown: 5,
    limit: 8,
    subagents: 2,
    durationMs: 4020000,
    events: 183,
    costUsd: 0.42,
    summarized: 4,
  },
  sessions: [
    { id: 's1', title: 'Сборка плагина', durationMs: 1200000, eventCount: 183, costUsd: 0.12, subagent: false, done: ['собрал страницу'] },
  ],
  markdown: '# Дайджест дня · 29.11.2026\n\n- сессий: 5\n\n## Сессии\n1. **Сборка плагина** — 20 мин',
}

/** Ответ дайджеста, когда dsh-expenses не установлен: трат нет, блок пропущен. */
const DIGEST_NO_EXPENSES = {
  ...DIGEST,
  expenses: { available: false, reason: 'missing', records: 0, sourcePath: 'C:\\Users\\x\\.dsh\\dsh-expenses\\sessions.json' },
  totals: { ...DIGEST.totals, costUsd: 0 },
  markdown: '# Дайджест дня · 29.11.2026\n\n- сессий: 5\n\n## Сессии\n1. **Сборка плагина** — 20 мин',
}

const EXPORT = {
  ok: true,
  sessionId: 'abc12345',
  title: 'Тестовая сессия',
  fileName: 'abc12345.md',
  markdown: '# Тестовая сессия\n\n## Сообщения\n\n### Пользователь\n\nпривет',
  chars: 1234,
  truncated: true,
  stats: { messages: 40, dropped: 30, users: 2, assistants: 2, toolCalls: 3, files: 1, attachments: 1 },
}

const DISK = {
  ok: true,
  readOnly: true,
  generatedAt: 1795810000000,
  generatedText: '29.11.2026, 15:30',
  totals: { bytes: 3762000000, files: 4107, bytesText: '3,5 ГБ', filesText: '4 107', areas: 5 },
  areas: [
    { key: 'mirror', label: 'Зеркало dsh-sync', displayPath: '~/.dsh/dsh-sync/repo', exists: true, bytes: 2900000000, files: 2343, share: 0.77, bytesText: '2,7 ГБ', filesText: '2 343' },
    { key: 'quarantine', label: 'Карантин (_deleted)', displayPath: '', exists: false, bytes: 0, files: 0, share: 0, bytesText: '0 Б', filesText: '0' },
    { key: 'sessions', label: 'Сессии', displayPath: '~/.dsh/sessions', exists: true, bytes: 108000000, files: 64, share: 0.03, bytesText: '103 МБ', filesText: '64' },
    { key: 'attachments', label: 'Вложения', displayPath: '~/.dsh/attachments', exists: true, bytes: 226000000, files: 1100, share: 0.06, bytesText: '216 МБ', filesText: '1 100' },
    { key: 'backups', label: 'Бэкапы', displayPath: 'E:\\_dsh_backup', exists: true, bytes: 528000000, files: 592, share: 0.14, bytesText: '504 МБ', filesText: '592' },
    { key: 'digests', label: 'Выжимки и отчёты', displayPath: '~/.dsh/dsh-compact', exists: true, bytes: 120000, files: 8, share: 0, bytesText: '117 КБ', filesText: '8' },
  ],
  top: [
    { path: 'E:\\_dsh_backup\\big.rar', displayPath: 'E:\\_dsh_backup\\big.rar', name: 'big.rar', bytes: 500000000, bytesText: '477 МБ', area: 'backups' },
    { path: 'C:\\x\\.dsh\\dsh-sync\\repo\\a.zip', displayPath: '~/.dsh/dsh-sync/repo/a.zip', name: 'a.zip', bytes: 300000000, bytesText: '286 МБ', area: 'mirror' },
  ],
  recommendations: [
    { tone: 'info', text: 'Зеркало dsh-sync занимает 2,7 ГБ.' },
    { tone: 'ok', text: 'Отчёт только читает размеры: ничего не удаляется.' },
  ],
}

test('вкладки: все четыре раздела равноправны, 32/10, активная — мягкая заливка brand', () => {
  const { nodes } = renderFeature()
  const tabs = nodes.filter((node) => node.props?.['data-dsh-compact-tab'] !== undefined)
  assert.deepEqual(
    tabs.map((node) => node.props['data-dsh-compact-tab']),
    ['compress', 'digest', 'export', 'disk'],
    'на виду «Сжатие», «Дайджест», «Экспорт» и «Диск»',
  )
  for (const tab of tabs) {
    assert.equal(tab.type, 'button', 'вкладка — кнопка')
    assert.equal(tab.props.style.height, 32, 'вкладка 32 px')
    assert.equal(tab.props.style.borderRadius, 10, 'радиус вкладки 10')
    assert.equal(tab.props.style.fontSize, 12.5)
    assert.equal(tab.props.style.fontWeight, 600)
    assert.equal(tab.props.role, 'tab')
    assert.ok(typeof tab.props.onClick === 'function', 'вкладка переключается кликом')
    assert.ok(String(tab.props.title).startsWith('t:tab'), 'у вкладки есть title-подсказка')
  }
  const active = tabs.find((node) => node.props['data-dsh-compact-tab'] === 'compress')
  assert.equal(active.props['aria-selected'], 'true', 'по умолчанию открыто «Сжатие»')
  assert.match(String(active.props.style.background), /brand-primary\) 18%/)
  const inactive = tabs.find((node) => node.props['data-dsh-compact-tab'] === 'digest')
  assert.equal(inactive.props['aria-selected'], 'false')
  assert.equal(inactive.props.style.background, 'transparent')
  const exportEntry = tabs.find((node) => node.props['data-dsh-compact-tab'] === 'export')
  assert.equal(exportEntry.props['aria-selected'], 'false', 'экспорт доступен, но не активен на «Сжатии»')
  assert.ok(textsOf(exportEntry).includes('t:tabExport'), 'подпись «Экспорт»')

  const list = nodes.find((node) => node.props?.role === 'tablist')
  assert.ok(list, 'вкладки в контейнере role=tablist')
  assert.equal(list.props.style.flexWrap, 'wrap', 'вкладки переносятся')
  assert.equal(list.props.style.minWidth, 0)
  for (const key of ['tabCompress', 'tabDigest', 'tabExport', 'tabDisk']) {
    assert.ok(nodes.some((node) => textsOf(node).includes(`t:${key}`)), `нет подписи ${key}`)
  }

  // На самой странице экспорта тот же полный ряд, активна его вкладка.
  const exportPageTabs = renderFeature({ tab: 'export' }).nodes
    .filter((node) => node.props?.['data-dsh-compact-tab'] !== undefined)
  assert.deepEqual(
    exportPageTabs.map((node) => node.props['data-dsh-compact-tab']),
    ['compress', 'digest', 'export', 'disk'],
    'на странице экспорта тот же ряд из четырёх вкладок',
  )
  const exportActive = exportPageTabs.find((node) => node.props['data-dsh-compact-tab'] === 'export')
  assert.equal(exportActive.props['aria-selected'], 'true', 'экспорт активен на своей странице')

  const subtitle = nodes.find((node) => node.type === 'p' && node.props?.className === 'dshcm-page-subtitle')
  assert.ok(subtitle, 'нет подзаголовка шапки')
  assert.ok(textsOf(subtitle).includes('t:hint'), 'у «Сжатия» прежний подзаголовок')
  const digestSubtitle = renderFeature({ tab: 'digest' }).nodes
    .find((node) => node.type === 'p' && node.props?.className === 'dshcm-page-subtitle')
  assert.ok(textsOf(digestSubtitle).includes('t:hintDigest'), 'у «Дайджеста» свой подзаголовок')
  const diskSubtitle = renderFeature({ tab: 'disk' }).nodes
    .find((node) => node.type === 'p' && node.props?.className === 'dshcm-page-subtitle')
  assert.ok(textsOf(diskSubtitle).includes('t:hintDisk'), 'у «Диска» свой подзаголовок')
})

test('вкладки не показываются в свёрнутой странице', () => {
  const { nodes } = renderFeature({ open: false })
  assert.equal(
    nodes.filter((node) => node.props?.['data-dsh-compact-tab'] !== undefined).length,
    0,
    'в свёрнутом виде вкладок нет',
  )
})

test('дайджест: периоды — чипы 32/10 с aria-pressed и data-атрибутом', () => {
  const { nodes } = renderFeature({ tab: 'digest' })
  const periods = nodes.filter((node) => node.props?.['data-dsh-compact-period'] !== undefined)
  assert.deepEqual(periods.map((node) => node.props['data-dsh-compact-period']), ['today', 'yesterday', '7d'])
  for (const period of periods) {
    assert.equal(period.type, 'button')
    assert.equal(period.props.style.height, 32)
    assert.equal(period.props.style.borderRadius, 10)
    assert.equal(period.props.style.fontSize, 12.5)
    assert.ok(String(period.props.title).startsWith('t:period'))
  }
  const active = periods.find((node) => node.props['data-dsh-compact-period'] === 'today')
  assert.equal(active.props['aria-pressed'], 'true')
  const other = periods.find((node) => node.props['data-dsh-compact-period'] === 'yesterday')
  assert.equal(other.props['aria-pressed'], 'false')

  const build = nodes.find((node) => node.type === 'button' && textsOf(node).includes('t:digestBuild'))
  assert.ok(build, 'нет кнопки «Собрать дайджест»')
  assert.equal(build.props.style.height, 36)
  assert.equal(build.props.style.borderRadius, 10)
  assert.equal(build.props.title, 't:digestBuildTitle')
  assert.ok(nodes.some((node) => textsOf(node).includes('t:digestEmpty')), 'нет пустого состояния дайджеста')
})

test('дайджест: результат, метрики и копирование Markdown', () => {
  const { nodes } = renderFeature({ tab: 'digest', digestResult: DIGEST })
  const metrics = nodes.filter((node) => String(node.props?.['data-dsh-compact-chip'] ?? '').startsWith('digest-'))
  assert.equal(metrics.length, 4, 'четыре метрики: сессии, субагенты, время, траты')
  for (const metric of metrics) {
    assert.equal(metric.props.style.borderRadius, 10, 'метрика — чип 10')
    assert.equal(metric.props.style.height, 32)
    assert.equal(metric.props.style.fontSize, 12.5)
  }
  const sessionsMetric = metrics.find((node) => node.props['data-dsh-compact-chip'] === 'digest-sessions')
  assert.ok(textsOf(sessionsMetric).join('').includes('5'), 'в метрике число сессий')
  const spendMetric = metrics.find((node) => node.props['data-dsh-compact-chip'] === 'digest-spend')
  assert.ok(textsOf(spendMetric).join('').includes('$0,42'), 'траты в метрике')
  const subagentsMetric = metrics.find((node) => node.props['data-dsh-compact-chip'] === 'digest-subagents')
  assert.ok(textsOf(subagentsMetric).join('').includes('2'), 'субагенты в метрике')

  const copy = nodes.find((node) => node.type === 'button' && textsOf(node).includes('t:copy'))
  assert.ok(copy, 'нет кнопки копирования дайджеста')
  assert.equal(copy.props.title, 't:digestCopyTitle')
  assert.equal(copy.props.style.background, 'transparent')
  const pre = nodes.find((node) => node.type === 'pre' && textsOf(node).join('\n').includes('# Дайджест дня'))
  assert.ok(pre, 'Markdown дайджеста отрисован')
})

test('дайджест без dsh-expenses: траты «—», подсказка, без красной ошибки', () => {
  const { nodes } = renderFeature({ tab: 'digest', digestResult: DIGEST_NO_EXPENSES })
  const metrics = nodes.filter((node) => String(node.props?.['data-dsh-compact-chip'] ?? '').startsWith('digest-'))
  assert.equal(metrics.length, 4, 'метрики на месте, траты не исчезают бесследно')
  const spend = metrics.find((node) => node.props['data-dsh-compact-chip'] === 'digest-spend')
  assert.ok(spend, 'метрика трат есть')
  const text = textsOf(spend).join('')
  assert.ok(text.includes('—'), 'вместо суммы — прочерк')
  assert.ok(!text.includes('$'), 'нулевой суммы нет')
  assert.equal(spend.props.style.color, 'var(--dsw-alias-label-secondary)', 'нейтральный тон вместо зелёного')
  assert.ok(
    nodes.some((node) => textsOf(node).includes('t:digestSpendUnavailable')),
    'подсказка «плагин не установлен/нет данных»',
  )
  assert.ok(
    nodes.some((node) => textsOf(node).includes('t:digestSourceUnavailable')),
    'вместо строки источника — нейтральное пояснение',
  )
  assert.ok(!nodes.some((node) => textsOf(node).includes('t:digestSourceSpend')), 'строки источника трат нет')
  assert.ok(!nodes.some((node) => textsOf(node).includes('t:digestError')), 'ошибки нет')
})

test('дайджест до сборки: state без dsh-expenses даёт подсказку, а не ошибку', () => {
  const state = {
    sessions: [SESSION],
    zstd: true,
    settings: { minBudget: 300, maxBudget: 200000 },
    expenses: { available: false, reason: 'missing', records: 0 },
  }
  const { nodes } = renderFeature({ tab: 'digest', state })
  assert.ok(nodes.some((node) => textsOf(node).includes('t:digestSourceUnavailable')), 'пояснение вместо строки источника')
  assert.ok(nodes.some((node) => textsOf(node).includes('t:digestSpendUnavailable')), 'подсказка про расходы')
  assert.ok(!nodes.some((node) => textsOf(node).includes('t:digestError')), 'красной ошибки нет')
})

test('дайджест: выбран «вчера», результат сбрасывается', () => {
  const { nodes } = renderFeature({ tab: 'digest', digestPeriod: 'yesterday' })
  const active = nodes.find((node) => node.props?.['data-dsh-compact-period'] === 'yesterday')
  assert.equal(active.props['aria-pressed'], 'true')
  assert.ok(nodes.some((node) => textsOf(node).includes('t:digestEmpty')), 'без результата — пустое состояние')
  assert.equal(
    nodes.filter((node) => node.type === 'button' && textsOf(node).includes('t:copy')).length,
    0,
    'кнопки копирования нет без результата',
  )
})

test('экспорт: сессия, кнопки скачивания и копирования, размер и сокращение', () => {
  const { nodes } = renderFeature({ tab: 'export', exportResult: EXPORT })
  const build = nodes.find((node) => node.type === 'button' && textsOf(node).includes('t:exportBuild'))
  assert.ok(build, 'нет кнопки «Собрать Markdown»')
  assert.equal(build.props.style.height, 36)
  assert.equal(build.props.title, 't:exportBuildTitle')

  const download = nodes.find((node) => node.type === 'button' && textsOf(node).includes('t:exportDownload'))
  assert.ok(download, 'нет кнопки «Скачать .md»')
  assert.equal(download.props.title, 't:exportDownloadTitle')
  const copy = nodes.find((node) => node.type === 'button' && textsOf(node).includes('t:copy'))
  assert.ok(copy, 'нет кнопки «Скопировать» экспорта')
  assert.equal(copy.props.title, 't:exportCopyTitle')

  const size = nodes.find((node) => node.props?.['data-dsh-compact-export-size'] === 'size')
  assert.ok(size, 'нет строки размера экспорта')
  const sizeText = textsOf(size).join('')
  assert.ok(sizeText.includes('t:exportSize'), 'строка размера использует ключ exportSize')

  const warning = nodes.find((node) => node.type === 'div' && textsOf(node).join('').includes('t:exportTruncated'))
  assert.ok(warning, 'нет предупреждения о сокращении')
  const pre = nodes.find((node) => node.type === 'pre' && textsOf(node).join('\n').includes('# Тестовая сессия'))
  assert.ok(pre, 'Markdown экспорта отрисован')
})

test('экспорт: без результата — пустое состояние и никаких кнопок файла', () => {
  const { nodes } = renderFeature({ tab: 'export' })
  assert.ok(nodes.some((node) => textsOf(node).includes('t:exportEmpty')), 'нет подсказки экспорта')
  assert.equal(
    nodes.filter((node) => node.type === 'button' && textsOf(node).includes('t:exportDownload')).length,
    0,
    'кнопка скачивания скрыта до результата',
  )
  const select = nodes.find((node) => node.type === 'select')
  assert.ok(select, 'сессия для экспорта выбирается тем же селектом')
  assert.equal(select.props.style.height, 34, 'поле 34/9')
  assert.equal(select.props.style.borderRadius, 9)
})

test('диск: области, метрики, топ-10 и рекомендации с тонами', () => {
  const { nodes } = renderFeature({ tab: 'disk', diskReport: DISK })
  const areas = nodes.filter((node) => node.props?.['data-dsh-disk-area'] !== undefined)
  assert.equal(areas.length, 6, 'все шесть областей: зеркало, карантин, сессии, вложения, бэкапы, выжимки')
  assert.deepEqual(
    areas.map((node) => node.props['data-dsh-disk-area']),
    ['mirror', 'quarantine', 'sessions', 'attachments', 'backups', 'digests'],
  )
  const mirror = areas[0]
  assert.ok(textsOf(mirror).join(' ').includes('2,7 ГБ'), 'объём области виден')
  assert.ok(textsOf(mirror).join(' ').includes('~/.dsh/dsh-sync/repo'), 'путь области виден')
  const bar = mirror.children.find((child) => child !== null && typeof child === 'object' && child.props?.style?.height === 6)
  assert.ok(bar, 'есть полоса доли области')
  assert.equal(bar.props.style.overflow, 'hidden')

  const readonly = nodes.find((node) => node.props?.['data-dsh-compact-chip'] === 'disk-readonly')
  assert.ok(readonly, 'есть чип «только чтение»')
  assert.equal(readonly.props.style.borderRadius, 10)

  const top = nodes.find((node) => node.props?.['data-dsh-disk-top'] === 'list')
  assert.ok(top, 'нет списка топ-10')
  assert.equal(top.children.length, 2, 'в списке крупнейшие файлы')
  assert.ok(textsOf(top).join(' ').includes('477 МБ'))

  const recommendations = nodes.find((node) => node.props?.['data-dsh-disk-recommendations'] === 'list')
  assert.ok(recommendations, 'нет списка рекомендаций')
  const tones = recommendations.children.map((child) => child.props['data-dsh-disk-tone'])
  assert.deepEqual(tones, ['info', 'ok'], 'тон рекомендации сохраняется')

  const build = nodes.find((node) => node.type === 'button' && textsOf(node).includes('t:diskBuild'))
  assert.ok(build, 'кнопка «Обновить отчёт»')
  assert.equal(build.props.style.height, 36)
})

test('диск: до отчёта — пустое состояние и чип «только чтение»', () => {
  const { nodes } = renderFeature({ tab: 'disk' })
  assert.ok(nodes.some((node) => textsOf(node).includes('t:diskEmpty')), 'нет пустого состояния отчёта')
  assert.ok(nodes.some((node) => node.props?.['data-dsh-compact-chip'] === 'disk-readonly'))
  assert.equal(nodes.filter((node) => node.props?.['data-dsh-disk-area'] !== undefined).length, 0)
})

test('адаптив вкладок: перенос, карточки и скролл корня', () => {
  const { nodes } = renderFeature({ tab: 'digest', digestResult: DIGEST })
  const css = pageCss(nodes)
  assert.match(css, /\.dshcm-page-tab\{flex:0 0 auto;min-width:0;\}/, 'вкладка не сжимается')
  assert.match(css, /\.dshcm-page-tabs\{[^}]*flex-wrap:wrap/, 'вкладки переносятся')
  assert.match(css, /\.dshcm-page-tab:hover:not\(:disabled\)/, 'есть hover у вкладки')
  assert.match(css, /\.dshcm-page-tab:focus-visible/, 'есть фокус у вкладки')
  assert.match(css, /@media \(max-width: 480px\)/, 'адаптив 480 px')
  assert.match(
    css,
    /\.dshcm-page-head-right\{flex:1 1 100% !important;margin-left:0 !important;\}/,
    'на 640 px статус и «Обновить» уходят на свою строку — правило перебивает inline flex',
  )
  assert.match(css, /\.dshcm-page\{overflow-wrap:anywhere;[^}]*overflow-y:auto[^}]*\}/, 'корень прокручивается')

  // Дайджест — две карточки во всю ширину страницы: под ними нет пустой
  // половины ряда, которую давала сетка из двух колонок.
  const sections = nodes.filter((node) => node.type === 'section' && node.props?.style?.borderRadius === 14)
  assert.equal(sections.length, 2, 'период и результат — отдельные карточки')
  assert.equal(
    nodes.filter((node) => node.props?.className === 'dshcm-page-cards').length,
    0,
    'в дайджесте карточки не делят ряд пополам',
  )

  // У «Сжатия» — вертикальный рабочий стол: сессия, выбор действия и результат
  // не делят ряд пополам и не оставляют пустую половину.
  const compress = renderFeature({ tab: 'compress' })
  const compressStack = compress.nodes.find((node) => node.props?.className === 'dshcm-page-stack')
  assert.ok(compressStack, 'у сжатия — вертикальный рабочий стол')
  assert.equal(compressStack.props.style.display, 'flex')
  assert.equal(compressStack.props.style.flexDirection, 'column')
  assert.equal(compressStack.props.style.gap, 16)
  assert.equal(
    compress.nodes.filter((node) => node.props?.className === 'dshcm-page-cards').length,
    0,
    'на сжатии нет двухколоночной сетки карточек',
  )
  const disk = renderFeature({ tab: 'disk', diskReport: DISK })
  assert.equal(
    disk.nodes.filter((node) => node.props?.className === 'dshcm-page-cards').length,
    1,
    'у диска остаётся один ряд из областей и топа',
  )
})

test('метрики и вкладки не ломают единую систему кнопок и токены темы', () => {
  const { nodes } = renderFeature({ tab: 'disk', diskReport: DISK })
  for (const button of nodes.filter((node) => node.type === 'button')) {
    const style = button.props.style ?? {}
    assert.ok([32, 36].includes(style.height), `высота кнопки 32 или 36, а не ${style.height}`)
    assert.equal(style.borderRadius, 10)
    assert.equal(style.fontWeight, 600)
    assert.equal(style.fontSize, 12.5)
    assert.doesNotMatch(String(style.color ?? ''), /#fff|label-primary-inverted/i)
  }
  const dump = JSON.stringify(nodes.map((node) => node.props?.style).filter(Boolean))
  assert.doesNotMatch(dump, /#[0-9a-fA-F]{3,8}\b/, 'в новых стилях нет жёстких hex-цветов')
  assert.match(dump, /var\(--dsw-alias-/, 'стили на токенах темы')
})

test('словари: новые ключи есть в en и ru, наборы совпадают', () => {
  const { locales } = renderFeature()
  const dictionaries = locales[0].dictionaries
  assert.deepEqual(Object.keys(dictionaries.en).sort(), Object.keys(dictionaries.ru).sort())
  for (const key of [
    'tabCompress', 'tabDigest', 'tabExport', 'tabDisk', 'tabsLabel',
    'periodToday', 'periodYesterday', 'periodWeek',
    'digestBuild', 'digestEmpty', 'digestCopyTitle', 'digestSource',
    'digestSourceUnavailable', 'digestSpendUnavailable',
    'exportBuild', 'exportDownload', 'exportCopyTitle', 'exportSize', 'exportTruncated', 'exportResultLabel',
    'hintDigest', 'hintExport', 'hintDisk',
    'diskBuild', 'diskHint', 'diskTop', 'diskRecommendations', 'diskReadonly', 'diskEmpty', 'diskFilesTotal',
  ]) {
    assert.ok(key in dictionaries.en, `en: нет ключа ${key}`)
    assert.ok(key in dictionaries.ru, `ru: нет ключа ${key}`)
    assert.notEqual(dictionaries.en[key], '', `en.${key} пустой`)
    assert.notEqual(dictionaries.ru[key], '', `ru.${key} пустой`)
  }
  for (const [lang, dictionary] of Object.entries(dictionaries)) {
    assert.match(dictionary.journal, /\{path\}/, `${lang}.journal должен показывать путь журнала`)
  }
  const ruView = renderFeature({}, true)
  assert.ok(ruView.texts.join(' ').includes(SESSION.path), 'ru: путь журнала виден в интерфейсе')
})

test('форматирование: размеры, длительность и деньги подставляются в подписи', () => {
  const exportView = renderFeature({ tab: 'export', exportResult: { ...EXPORT, chars: 1234 } }, true)
  const size = exportView.nodes.find((node) => node.props?.['data-dsh-compact-export-size'] === 'size')
  const sizeText = textsOf(size).join('')
  assert.equal(sizeText, '1 234 символов · 98 Б', 'размер экспорта: символы и настоящие UTF-8 байты Markdown, а не число символов')

  const explicitBytes = renderFeature({
    tab: 'export',
    exportResult: { ...EXPORT, chars: 1234, bytes: 2048 },
  }, true)
  const explicitSize = explicitBytes.nodes.find((node) => node.props?.['data-dsh-compact-export-size'] === 'size')
  assert.match(textsOf(explicitSize).join(''), /2 КБ/, 'host-поле bytes имеет приоритет')

  const digestView = renderFeature({ tab: 'digest', digestResult: DIGEST }, true)
  const spend = digestView.nodes.find((node) => node.props?.['data-dsh-compact-chip'] === 'digest-spend')
  assert.ok(textsOf(spend).join(' ').includes('$0,42'), 'деньги: $0,42')
  const duration = digestView.nodes.find((node) => node.props?.['data-dsh-compact-chip'] === 'digest-duration')
  assert.ok(textsOf(duration).join(' ').includes('1 ч 7 мин'), 'длительность: 1 ч 7 мин')

  const diskView = renderFeature({ tab: 'disk', diskReport: DISK }, true)
  const mirror = diskView.nodes.find((node) => node.props?.['data-dsh-disk-area'] === 'mirror')
  const mirrorText = textsOf(mirror).join(' ')
  assert.ok(mirrorText.includes('2 343 файлов'), 'число файлов с разрядами')
  const sessionsArea = diskView.nodes.find((node) => node.props?.['data-dsh-disk-area'] === 'sessions')
  assert.ok(textsOf(sessionsArea).join(' ').includes('64 файлов'))
  const quarantine = diskView.nodes.find((node) => node.props?.['data-dsh-disk-area'] === 'quarantine')
  assert.ok(textsOf(quarantine).join(' ').includes('нет'), 'у отсутствующей области подпись «нет»')
})
