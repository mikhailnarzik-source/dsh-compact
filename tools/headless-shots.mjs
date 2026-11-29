/**
 * Headless-стенд для скриншотов новых страниц `dsh-compact`.
 *
 * Скрипт сам собирает данные отчётов настоящим движком `lib/report.mjs`
 * (дайджест, экспорт, диск), рендерит клиентскую часть плагина в статический
 * HTML с поддельным React и кладёт страницы в `docs/screenshots/ideas/`.
 * Токены темы берутся из уже снятого аудит-стенда DSH, поэтому цвета 1:1 с
 * живым интерфейсом, а браузер нужен только для съёмки PNG.
 *
 *   node tools/headless-shots.mjs
 */
import { readFile, writeFile, mkdir } from 'node:fs/promises'
import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import vm from 'node:vm'

import { buildDigest, buildDiskReport, buildExport } from '../lib/report.mjs'

const here = dirname(fileURLToPath(import.meta.url))
const pluginDir = join(here, '..')
const workspace = join(pluginDir, '..', '..')
const outDir = join(workspace, 'docs', 'screenshots', 'ideas')
const tokenSourceCandidates = [
  join(workspace, 'docs', 'screenshots', 'ui-audit', 'dsh-compact.dark.html'),
  join(workspace, 'docs', 'screenshots', 'ui-waves', 'dsh-compact.dark.html'),
]

/** Демо-сессии дайджеста: вымышленные, без данных пользователя. */
function demoDigest() {
  const now = new Date(2026, 10, 29, 19, 30).getTime()
  const summary = (done, questions = '', errors = '') => [
    '# Выжимка диалога',
    '',
    '## Задача',
    '- демонстрационная задача для дайджеста',
    '',
    '## Что сделано',
    ...done.map((line) => `- ${line}`),
    '',
    '## Открытые вопросы',
    questions === '' ? '- не найдено' : questions,
    '',
    '## Ошибки',
    errors === '' ? '- не найдено' : errors,
    '',
  ].join('\n')
  const sessions = [
    {
      id: 'demo-a1',
      title: 'Сборка дайджеста',
      createdAt: now - 3 * 3600_000,
      updatedAt: now - 2 * 3600_000,
      eventCount: 284,
      root: true,
      summary: summary(['собрал страницу «Дайджест»', 'добавил траты из архива расходов', 'прогнал тесты: 85 зелёных']),
    },
    {
      id: 'demo-a2',
      title: 'Экспорт сессии в Markdown',
      createdAt: now - 5 * 3600_000,
      updatedAt: now - 4 * 3600_000,
      eventCount: 196,
      root: true,
      summary: summary(['собрал полный экспорт .md', 'добавил скачивание и копирование', 'учел предел размера']),
    },
    {
      id: 'demo-a3',
      title: 'Отчёт по диску',
      createdAt: now - 7 * 3600_000,
      updatedAt: now - 6 * 3600_000,
      eventCount: 142,
      root: true,
      summary: summary(['посчитал зеркало, карантин, сессии и вложения', 'собрал топ-10 крупнейших файлов', 'написал рекомендации без удаления']),
    },
    {
      id: 'demo-a4',
      title: 'Субагент: проверка рендера',
      createdAt: now - 3 * 3600_000,
      updatedAt: now - 2.5 * 3600_000,
      eventCount: 58,
      root: false,
      summary: summary(['проверил headless-рендер 1280/480', 'нашёл переносы кнопок']),
    },
    {
      id: 'demo-a5',
      title: 'Субагент: тесты host-части',
      createdAt: now - 4 * 3600_000,
      updatedAt: now - 3.4 * 3600_000,
      eventCount: 41,
      root: false,
      summary: summary(['написал тесты маршрутов', 'проверил read-only отчёт по диску']),
    },
    {
      id: 'demo-a6',
      title: 'Ревью изменений плагина',
      createdAt: now - 9 * 3600_000,
      updatedAt: now - 8 * 3600_000,
      eventCount: 63,
      root: true,
      summary: summary(['проверил diff', 'замечаний нет']),
    },
    {
      id: 'demo-a7',
      title: 'Заметки по релизу 1.0.21',
      createdAt: now - 10 * 3600_000,
      updatedAt: now - 9 * 3600_000,
      eventCount: 28,
      root: true,
      summary: summary(['подготовил release notes']),
    },
  ]
  const archive = {
    'demo-a1': { costUsd: 0.62 },
    'demo-a2': { costUsd: 0.41 },
    'demo-a3': { costUsd: 0.28 },
    'demo-a4': { costUsd: 0.09 },
    'demo-a5': { costUsd: 0.07 },
  }
  return buildDigest({ period: 'today', now, sessions, archive })
}

/** Демо-сессия для экспорта: сообщения, инструменты и вложение. */
function demoExport() {
  const now = new Date(2026, 10, 29, 18, 10).getTime()
  const events = [
    { type: 'session', id: 'demo-export', createdAt: now - 3600_000, cwd: 'E:\\DeepSeek Harness' },
    { type: 'session/title', seq: 1, data: { title: 'Экспорт сессии в Markdown' } },
    {
      type: 'user/message',
      seq: 2,
      time: now - 3600_000,
      data: { content: [{ type: 'text', text: 'Добавь полный экспорт сессии в Markdown: заголовок, дата, сообщения, итоги и имена вложений. Файл lib/report.mjs, вложение C:\\Users\\demo\\.dsh\\attachments\\v1\\schema.png' }], source: { kind: 'user' } },
    },
    {
      type: 'assistant/message',
      seq: 3,
      time: now - 3500_000,
      data: { message: { content: [{ type: 'text', text: 'Итог: экспорт готов. Разделы «Итоги», «Сообщения», «Вложения», «Файлы», «Инструменты»; размер ограничен 400 000 символов.' }] } },
    },
    { type: 'tool/call', seq: 4, data: { name: 'read', arguments: '{"file_path":"lib/compact.mjs"}' } },
    { type: 'tool/call', seq: 5, data: { name: 'pwsh', arguments: '{"command":"node --test test/"}' } },
    {
      type: 'assistant/message',
      seq: 6,
      time: now - 1800_000,
      data: { message: { content: [{ type: 'text', text: 'Проверил на живой сессии: 44 МБ журнала → 400 000 символов Markdown за 3 секунды.' }] } },
    },
  ]
  return buildExport({
    events,
    header: {
      id: 'demo-export',
      title: 'Экспорт сессии в Markdown',
      createdAt: now - 3600_000,
      updatedAt: now - 300_000,
      cwd: 'E:\\DeepSeek Harness',
    },
    maxChars: 400_000,
    journalBytes: 5_800_000,
  })
}

/** Демо-отчёт по диску: вымышленные объёмы, как на рабочей машине. */
function demoDisk() {
  const home = 'C:\\Users\\demo'
  const areas = [
    { key: 'mirror', path: join(home, '.dsh', 'dsh-sync', 'repo'), exists: true, bytes: 2_900_000_000, files: 2397 },
    { key: 'quarantine', path: join(home, '.dsh', 'dsh-sync', 'deleted'), exists: true, bytes: 205_000_000, files: 339 },
    { key: 'sessions', path: join(home, '.dsh', 'sessions'), exists: true, bytes: 106_000_000, files: 65 },
    { key: 'attachments', path: join(home, '.dsh', 'attachments'), exists: true, bytes: 217_000_000, files: 1120 },
    { key: 'backups', path: 'E:\\_dsh_backup', exists: true, bytes: 504_000_000, files: 592 },
    { key: 'digests', path: join(home, '.dsh', 'dsh-compact'), exists: true, bytes: 1_200_000, files: 14 },
  ]
  const top = [
    { path: 'E:\\_dsh_backup\\dsh-sync-repo-2026-11-29-1501.bundle', bytes: 502_000_000, area: 'backups' },
    { path: join(home, '.dsh', 'dsh-sync', 'repo', 'sessions', 'pack-8fa2.pack'), bytes: 479_000_000, area: 'mirror' },
    { path: join(home, '.dsh', 'dsh-sync', 'repo', 'sessions', 'tmp_pack_7K2.bin'), bytes: 478_000_000, area: 'mirror' },
    { path: join(home, '.dsh', 'dsh-sync', 'repo', 'sessions', 'session-9f11.jsonl.zstd'), bytes: 44_700_000, area: 'mirror' },
    { path: join(home, '.dsh', 'attachments', 'v1', 'schema.png'), bytes: 12_400_000, area: 'attachments' },
    { path: join(home, '.dsh', 'sessions', '--E-Project--', 'session-3c07', 'session.v4.jsonl.zstd'), bytes: 9_800_000, area: 'sessions' },
    { path: 'E:\\_dsh_backup\\expenses-2026-11-29.json', bytes: 6_200_000, area: 'backups' },
    { path: join(home, '.dsh', 'dsh-sync', 'deleted', 'session-7a2', 'log.jsonl.zstd'), bytes: 4_100_000, area: 'quarantine' },
    { path: join(home, '.dsh', 'dsh-compact', 'session-demo.md'), bytes: 120_000, area: 'digests' },
    { path: join(home, '.dsh', 'attachments', 'v1', 'diagram.svg'), bytes: 84_000, area: 'attachments' },
  ]
  return buildDiskReport({ home, areas, top, generatedAt: new Date(2026, 10, 29, 19, 45).getTime() })
}

// --- рендер клиента в статический HTML -------------------------------------

function makeReact(states) {
  let index = 0
  return {
    createElement(type, props, ...children) {
      return { type, props: props ?? {}, children: children.flat(Infinity) }
    },
    useState(initial) {
      const value = index < states.length ? states[index] : (typeof initial === 'function' ? initial() : initial)
      index += 1
      return [value, () => {}]
    },
    useEffect() {},
    useCallback(fn) { return fn },
    useMemo(fn) { return fn() },
    useRef(value) { return { current: value } },
  }
}

const UNITLESS = new Set([
  'lineHeight', 'fontWeight', 'opacity', 'zIndex', 'flex', 'flexGrow', 'flexShrink',
  'order', 'WebkitLineClamp', 'WebkitBoxOrient', 'zoom', 'aspectRatio', 'gridRow', 'gridColumn',
])

function styleToCss(style) {
  const parts = []
  for (const [key, value] of Object.entries(style ?? {})) {
    if (value === undefined || value === null || value === '') continue
    const property = key
      .replace(/^Webkit/, '-webkit-')
      .replace(/^ms/, '-ms-')
      .replace(/[A-Z]/g, (letter) => `-${letter.toLowerCase()}`)
    const rendered = typeof value === 'number' && !UNITLESS.has(key) ? `${value}px` : String(value)
    parts.push(`${property}:${rendered}`)
  }
  return parts.join(';')
}

function escapeText(value) {
  return String(value).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
}

function escapeAttribute(value) {
  return String(value).replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;')
}

const VOID_TAGS = new Set(['br', 'hr', 'img', 'input', 'meta', 'link', 'source', 'area', 'base', 'col', 'embed', 'param', 'track', 'wbr'])
const BOOLEAN_ATTRIBUTES = new Set(['checked', 'disabled', 'selected', 'readonly', 'required'])

function renderNode(node, context = {}) {
  if (node === null || node === undefined || typeof node === 'boolean') return ''
  if (typeof node === 'string' || typeof node === 'number') return escapeText(node)
  if (Array.isArray(node)) return node.map((child) => renderNode(child, context)).join('')
  if (typeof node !== 'object') return ''
  if (typeof node.type === 'function') {
    return renderNode(node.type({ ...(node.props ?? {}), children: node.children }), context)
  }
  if (typeof node.type !== 'string') return ''
  const tag = node.type
  const props = node.props ?? {}
  const attributes = []
  for (const [key, value] of Object.entries(props)) {
    if (key === 'children' || key === 'key' || key === 'style' || key === 'onClick' || key === 'onChange') continue
    if (key.startsWith('on') && typeof value === 'function') continue
    if (value === undefined || value === null || value === false) continue
    if (key === 'className') {
      attributes.push(`class="${escapeAttribute(value)}"`)
      continue
    }
    if (key === 'htmlFor') {
      attributes.push(`for="${escapeAttribute(value)}"`)
      continue
    }
    if (BOOLEAN_ATTRIBUTES.has(key)) {
      if (value === true) attributes.push(key)
      continue
    }
    if (key === 'selected') continue
    attributes.push(`${key}="${escapeAttribute(value === true ? 'true' : value)}"`)
  }
  if (props.style !== undefined) attributes.push(`style="${escapeAttribute(styleToCss(props.style))}"`)

  if (tag === 'select') {
    const selectedValue = props.value === undefined ? undefined : String(props.value)
    const options = (node.children ?? []).map((child) => {
      if (child === null || typeof child !== 'object' || child.type !== 'option') return renderNode(child, context)
      const value = child.props?.value === undefined ? '' : String(child.props.value)
      const selected = selectedValue !== undefined && value === selectedValue
      return renderNode(
        { type: 'option', props: { ...(child.props ?? {}), selected }, children: child.children },
        context,
      )
    }).join('')
    return `<select ${attributes.join(' ')}>${options}</select>`
  }
  if (VOID_TAGS.has(tag)) {
    const valueAttribute = tag === 'input' && props.value !== undefined ? ` value="${escapeAttribute(props.value)}"` : ''
    return `<${tag} ${attributes.join(' ')}${valueAttribute}>`
  }
  const children = (node.children ?? []).map((child) => renderNode(child, context)).join('')
  return `<${tag} ${attributes.join(' ')}>${children}</${tag}>`
}

async function loadClient() {
  const source = await readFile(join(pluginDir, 'client.js'), 'utf8')
  let registration
  const sandbox = {
    window: { __ModuleLoader__: { load(options) { registration = options } } },
    console,
  }
  vm.runInNewContext(source, sandbox, { filename: 'client.js' })
  if (registration === undefined) throw new Error('client.js не вызвал window.__ModuleLoader__.load')
  return registration
}

const SESSION = {
  id: 'demo-a1',
  title: 'Сборка дайджеста',
  createdAt: 1795950000000,
  updatedAt: 1795953600000,
  path: 'C:\\Users\\demo\\.dsh\\sessions\\--E-Project--\\demo-a1\\session.v4.jsonl.zstd',
  cwd: 'E:\\DeepSeek Harness',
  sizeBytes: 5_800_000,
  eventCount: 284,
  root: true,
}

function baseStates(overrides = {}) {
  const defaults = {
    open: true,
    state: { sessions: [SESSION], zstd: true, settings: { minBudget: 300, maxBudget: 200000 } },
    loading: false,
    selectedId: SESSION.id,
    budget: '6000',
    saveFile: false,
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
  const values = { ...defaults, ...overrides }
  return [
    values.open, values.state, values.loading, values.selectedId, values.budget, values.saveFile,
    values.result, values.busy, values.error, values.notice, values.tab, values.digestPeriod,
    values.digestResult, values.digestBusy, values.exportResult, values.exportBusy, values.diskReport, values.diskBusy,
  ]
}

async function renderStand(overrides) {
  const registration = await loadClient()
  const module = registration.factory((name) => {
    if (name === 'react') return makeReact(baseStates(overrides))
    throw new Error(`неожиданный require: ${name}`)
  })
  let registered = null
  const slots = []
  const ctx = {
    locale: {
      register(namespace, dictionaries) { registered = dictionaries },
      bind() {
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
  module.apply(ctx)
  const detail = slots.find((item) => item.options.name === 'plugins.detail.section')
  if (detail === undefined) throw new Error('секция plugins.detail.section не зарегистрирована')
  return renderNode(detail.component({ subject: { kind: 'bundle', pkg: { name: 'dsh-compact' } } }))
}

/** CSS-обёртка стенда: страница целиком, без обрезки и горизонтального скролла. */
const STAND_CSS = `
html,body{margin:0;padding:0;background:var(--dsw-alias-bg-base);color:var(--dsw-alias-label-primary);
font-family:-apple-system,BlinkMacSystemFont,"Segoe UI","PingFang SC","Microsoft YaHei",Helvetica,Arial,sans-serif;
font-size:13px;line-height:20px;-webkit-font-smoothing:antialiased;}
#host-main{display:flex;flex-direction:column;min-height:100vh;height:auto;}
/* Стенд снимает страницу целиком: внутренний скролл выключен, высота — по контенту. */
.dshcm-page{flex:0 0 auto !important;max-height:none !important;height:auto !important;overflow:visible !important;}
`

function extractHeadStyles(source) {
  const headEnd = source.indexOf('<body')
  const head = headEnd === -1 ? source : source.slice(0, headEnd)
  const styles = []
  const regex = /<style[^>]*>([\s\S]*?)<\/style>/gi
  let match = regex.exec(head)
  while (match !== null) {
    styles.push(match[1])
    match = regex.exec(head)
  }
  return styles.join('\n')
}

async function tokenStyles() {
  for (const candidate of tokenSourceCandidates) {
    try {
      const source = await readFile(candidate, 'utf8')
      const styles = extractHeadStyles(source)
      if (styles.includes('--dsw-alias-bg-base')) return styles
    } catch {
      // пробуем следующий источник
    }
  }
  throw new Error('не найден аудит-стенд DSH с токенами темы — нужен docs/screenshots/ui-audit/dsh-compact.dark.html')
}

function pageDocument({ title, markup, tokens, dark }) {
  return `<!doctype html>
<html lang="ru">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${escapeText(title)}</title>
<style>${tokens}</style>
<style>${STAND_CSS}</style>
</head>
<body${dark ? ' data-ds-dark-theme' : ''}>
<div id="host-main">${markup}</div>
</body>
</html>
`
}

async function main() {
  await mkdir(outDir, { recursive: true })
  const tokens = await tokenStyles()
  const digest = demoDigest()
  const exported = demoExport()
  const disk = demoDisk()

  const screens = [
    { key: 'digest', overrides: { tab: 'digest', digestResult: digest } },
    { key: 'export', overrides: { tab: 'export', exportResult: exported } },
    { key: 'disk', overrides: { tab: 'disk', diskReport: disk } },
  ]

  const written = []
  for (const screen of screens) {
    const markup = await renderStand(screen.overrides)
    for (const dark of [true, false]) {
      const suffix = dark ? 'dark' : 'light'
      const path = join(outDir, `dsh-compact-${screen.key}.${suffix}.html`)
      await writeFile(path, pageDocument({
        title: `dsh-compact — ${screen.key} (${suffix})`,
        markup,
        tokens,
        dark,
      }), 'utf8')
      written.push(path)
    }
  }

  // Метрики, которые проверяет браузерный прогон (кладутся рядом со стендом).
  const metrics = {
    generatedAt: new Date().toISOString(),
    digestMarkdownChars: digest.markdown.length,
    digestTotals: digest.totals,
    exportChars: exported.chars,
    exportTruncated: exported.truncated,
    diskTotals: disk.totals,
    diskAreas: disk.areas.map((area) => ({ key: area.key, bytesText: area.bytesText, share: area.share })),
    pages: written.map((path) => path.replace(workspace + '\\', '').replace(workspace + '/', '')),
  }
  await writeFile(join(outDir, 'dsh-compact-shots.json'), JSON.stringify(metrics, null, 2), 'utf8')
  console.log(`готово: ${written.length} html + metrics в ${outDir}`)
  for (const path of written) console.log(`  ${path}`)
}

await main()
