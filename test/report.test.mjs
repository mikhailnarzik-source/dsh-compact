/**
 * Чистые отчёты `lib/report.mjs`: периоды, форматирование, дайджест,
 * полный экспорт сессии и гигиена диска. Файловая система не нужна —
 * все входные данные передаются объектами.
 */
import test from 'node:test'
import assert from 'node:assert/strict'

import {
  DISK_TOP,
  EXPORT_MAX_CHARS,
  PERIODS,
  addDays,
  buildDigest,
  buildDiskReport,
  buildExport,
  clampInt,
  collectAttachmentNames,
  digestHighlights,
  diskRecommendations,
  displayPath,
  formatBytes,
  formatCount,
  formatDuration,
  formatMoney,
  formatShare,
  periodRange,
  plural,
  startOfDay,
} from '../lib/report.mjs'

const NOW = new Date(2026, 10, 29, 15, 30).getTime()
const TODAY_START = new Date(2026, 10, 29).getTime()
const YESTERDAY_START = new Date(2026, 10, 28).getTime()
const WEEK_START = new Date(2026, 10, 23).getTime()

test('периоды: границы сегодня/вчера/7 дней и подписи', () => {
  const today = periodRange('today', NOW)
  assert.equal(today.key, 'today')
  assert.equal(today.from, TODAY_START)
  assert.equal(today.to, new Date(2026, 10, 30).getTime())
  assert.equal(today.label, 'сегодня')
  assert.equal(today.title, 'Дайджест дня')
  assert.equal(today.dayText, '29.11.2026')

  const yesterday = periodRange('yesterday', NOW)
  assert.equal(yesterday.from, YESTERDAY_START)
  assert.equal(yesterday.to, TODAY_START)
  assert.equal(yesterday.label, 'вчера')
  assert.equal(yesterday.title, 'Дайджест за вчера')
  assert.equal(yesterday.dayText, '28.11.2026')

  const week = periodRange('7d', NOW)
  assert.equal(week.from, WEEK_START)
  assert.equal(week.to, new Date(2026, 10, 30).getTime())
  assert.equal(week.label, '7 дней')
  assert.equal(week.title, 'Дайджест за 7 дней')
  assert.equal(week.dayText, '23.11.2026 — 29.11.2026')
  assert.equal(week.days, 7)
})

test('периоды: неизвестный период считается сегодняшним, addDays не теряет день', () => {
  assert.equal(periodRange('неделя', NOW).key, 'today')
  assert.equal(periodRange(undefined, NOW).key, 'today')
  const monthEnd = new Date(2026, 10, 30, 12).getTime()
  assert.equal(new Date(addDays(startOfDay(monthEnd), 1)).getDate(), 1)
  assert.equal(new Date(addDays(startOfDay(monthEnd), 1)).getMonth(), 11)
  assert.equal(addDays(TODAY_START, -6), WEEK_START)
  assert.deepEqual(PERIODS, ['today', 'yesterday', '7d'])
})

test('форматирование объёма: байты, килобайты, гигабайты', () => {
  assert.equal(formatBytes(0), '0 Б')
  assert.equal(formatBytes(-5), '0 Б')
  assert.equal(formatBytes(900), '900 Б')
  assert.equal(formatBytes(1024), '1 КБ')
  assert.equal(formatBytes(1536), '1,5 КБ')
  assert.equal(formatBytes(1048576), '1 МБ')
  assert.equal(formatBytes(2900000000), '2,7 ГБ')
  assert.equal(formatBytes(Number.NaN), '0 Б')
})

test('форматирование длительности, денег, счётчиков и долей', () => {
  assert.equal(formatDuration(0), '—')
  assert.equal(formatDuration(1200), '1 с')
  assert.equal(formatDuration(59000), '59 с')
  assert.equal(formatDuration(60000), '1 мин')
  assert.equal(formatDuration(3600000), '1 ч')
  assert.equal(formatDuration(4020000), '1 ч 7 мин')

  assert.equal(formatMoney(0), '$0')
  assert.equal(formatMoney(0.42), '$0,42')
  assert.equal(formatMoney(0.001234), '$0,0012')
  assert.equal(formatMoney(1.5), '$1,5')

  assert.equal(formatCount(0), '0')
  assert.equal(formatCount(2343), '2 343')
  assert.equal(formatCount(1234567), '1 234 567')

  assert.equal(formatShare(0), '0%')
  assert.equal(formatShare(0.77), '77%')
  assert.equal(formatShare(1.5), '100%')

  assert.equal(plural(1, 'сессия', 'сессии', 'сессий'), '1 сессия')
  assert.equal(plural(2, 'сессия', 'сессии', 'сессий'), '2 сессии')
  assert.equal(plural(5, 'сессия', 'сессии', 'сессий'), '5 сессий')
  assert.equal(plural(21, 'сессия', 'сессии', 'сессий'), '21 сессия')
  assert.equal(plural(111, 'сессия', 'сессии', 'сессий'), '111 сессий')
})

test('clampInt держит границы и не пропускает мусор', () => {
  assert.equal(clampInt(undefined, 100, 10, 200), 100)
  assert.equal(clampInt('abc', 100, 10, 200), 100)
  assert.equal(clampInt(5, 100, 10, 200), 10)
  assert.equal(clampInt(500, 100, 10, 200), 200)
  assert.equal(clampInt(42.9, 100, 10, 200), 42)
})

test('разбор выжимки: итоги, вопросы и ошибки без заглушек', () => {
  const markdown = [
    '# Выжимка диалога',
    '',
    '## Задача',
    '- сделать дайджест и экспорт',
    '- сообщений пользователя не найдено',
    '',
    '## Что сделано',
    '- собрал страницу',
    '- прогнал тесты',
    '- —',
    '',
    '## Открытые вопросы',
    '- не найдено',
    '',
    '## Ошибки',
    '- [exit code: 1] node --test',
    '',
  ].join('\n')
  const highlights = digestHighlights(markdown)
  assert.deepEqual(highlights.task, ['сделать дайджест и экспорт'])
  assert.deepEqual(highlights.done, ['собрал страницу', 'прогнал тесты'])
  assert.deepEqual(highlights.questions, [])
  assert.deepEqual(highlights.errors, ['[exit code: 1] node --test'])
  assert.deepEqual(digestHighlights(''), { task: [], done: [], questions: [], errors: [] })
  const clipped = digestHighlights('## Что сделано\n- ' + 'x'.repeat(500))
  assert.ok(clipped.done[0].length <= 200)
  assert.ok(clipped.done[0].endsWith('…'))
})

function digestSessions() {
  return [
    {
      id: 'today-1',
      title: 'Сборка плагина',
      createdAt: NOW - 3600_000,
      updatedAt: NOW - 600_000,
      eventCount: 183,
      sizeBytes: 30_000,
      root: true,
      summary: '## Что сделано\n- собрал страницу\n- прогнал тесты\n',
    },
    {
      id: 'today-2',
      title: 'Субагент',
      createdAt: NOW - 7200_000,
      updatedAt: NOW - 1200_000,
      eventCount: 40,
      root: false,
    },
    {
      id: 'yesterday-1',
      title: 'Вчерашняя',
      createdAt: YESTERDAY_START + 3_600_000,
      updatedAt: YESTERDAY_START + 7_200_000,
      eventCount: 12,
      root: true,
    },
    {
      id: 'week-1',
      title: 'Давняя',
      createdAt: WEEK_START + 3_600_000,
      updatedAt: WEEK_START + 5_400_000,
      eventCount: 7,
      root: true,
    },
    {
      id: 'old-1',
      title: 'Позапрошлая неделя',
      createdAt: WEEK_START - 86_400_000,
      updatedAt: WEEK_START - 86_400_000,
      eventCount: 5,
      root: true,
    },
  ]
}

const ARCHIVE = {
  'today-1': { costUsd: 0.1234 },
  'today-2': { costUsd: 0.02 },
  'yesterday-1': { costUsd: 0.5 },
}

test('дайджест: фильтр по периоду и счётчики', () => {
  const sessions = digestSessions()
  const today = buildDigest({ period: 'today', now: NOW, sessions, archive: ARCHIVE })
  assert.equal(today.totals.sessions, 2)
  assert.equal(today.totals.subagents, 1)
  assert.equal(today.totals.events, 223)
  assert.equal(today.totals.summarized, 1)
  assert.equal(today.totals.costUsd.toFixed(4), '0.1434')
  assert.ok(today.totals.durationMs > 0)
  assert.ok(today.sessions[0].updatedAt >= today.sessions[1].updatedAt, 'свежие сессии первыми')

  const yesterday = buildDigest({ period: 'yesterday', now: NOW, sessions, archive: ARCHIVE })
  assert.equal(yesterday.totals.sessions, 1)
  assert.equal(yesterday.totals.costUsd, 0.5)

  const week = buildDigest({ period: '7d', now: NOW, sessions, archive: ARCHIVE })
  assert.equal(week.totals.sessions, 4, 'в 7 дней попадают и сегодняшние')
  assert.equal(week.totals.subagents, 1)
})

test('дайджест: лимит показанных сессий не теряет счётчики', () => {
  const sessions = digestSessions()
  const digest = buildDigest({ period: '7d', now: NOW, sessions, archive: ARCHIVE, limit: 2 })
  assert.equal(digest.totals.sessions, 4)
  assert.equal(digest.totals.shown, 2)
  assert.equal(digest.sessions.length, 2)
  assert.match(digest.markdown, /показаны последние 2/)
})

test('дайджест: Markdown с итогами, тратами и субагентами', () => {
  const digest = buildDigest({ period: 'today', now: NOW, sessions: digestSessions(), archive: ARCHIVE })
  assert.match(digest.markdown, /^# Дайджест дня · 29\.11\.2026/)
  for (const heading of ['## Сессии', '## Траты', '## Субагенты', '## Примечания']) {
    assert.ok(digest.markdown.includes(heading), `нет раздела «${heading}»`)
  }
  assert.ok(digest.markdown.includes('**Сборка плагина**'))
  assert.ok(digest.markdown.includes('собрал страницу'))
  assert.ok(digest.markdown.includes('$0,14'), 'траты за период')
  assert.ok(digest.markdown.includes('1 из 2 сессий — субагенты'))
  assert.ok(digest.markdown.includes('dsh-expenses'))
  assert.ok(digest.markdown.endsWith('\n'))
})

test('дайджест: пустой период и отсутствие архива не роняют отчёт', () => {
  const empty = buildDigest({ period: 'today', now: NOW, sessions: [] })
  assert.equal(empty.totals.sessions, 0)
  assert.equal(empty.totals.costUsd, 0)
  assert.ok(empty.markdown.includes('за период сессий нет'))
  assert.ok(empty.markdown.includes('сессий субагентов за период нет'))
  assert.ok(!empty.markdown.includes('## Траты'), 'без источника расходов раздела трат нет')
  assert.ok(!empty.markdown.includes('трат за период нет'), 'строки трат нет без источника')
  assert.ok(empty.markdown.includes('плагин dsh-expenses не установлен'), 'нейтральная подсказка вместо ошибки')

  const withoutArchive = buildDigest({ period: 'today', now: NOW, sessions: digestSessions() })
  assert.equal(withoutArchive.totals.costUsd, 0)
  assert.deepEqual(withoutArchive.expenses, { available: false, reason: 'missing', records: 0 })
  assert.ok(!withoutArchive.markdown.includes('## Траты'), 'блок трат отсутствует, остальные разделы на месте')
  assert.ok(withoutArchive.markdown.includes('## Сессии'))
  assert.ok(withoutArchive.markdown.includes('## Субагенты'))
  assert.ok(withoutArchive.markdown.includes('## Примечания'))
  assert.ok(withoutArchive.markdown.includes('плагин dsh-expenses не установлен'), 'подсказка нейтральная')
  assert.ok(!withoutArchive.markdown.includes('архив расходов не найден'), 'нет «ошибки» из-за отсутствия соседа')
})

test('дайджест: статус источника трат — битый и пустой архив', () => {
  const broken = buildDigest({
    period: 'today',
    now: NOW,
    sessions: digestSessions(),
    expenses: { available: false, reason: 'invalid', records: 0, sessions: {} },
  })
  assert.equal(broken.expenses.available, false)
  assert.equal(broken.expenses.reason, 'invalid')
  assert.equal(broken.totals.costUsd, 0)
  assert.ok(!broken.markdown.includes('## Траты'), 'битый архив — блока трат нет')
  assert.ok(broken.markdown.includes('повреждён'), 'причина видна в примечаниях')

  const emptyArchive = buildDigest({
    period: 'today',
    now: NOW,
    sessions: digestSessions(),
    expenses: { available: true, reason: '', records: 0, sessions: {} },
  })
  assert.equal(emptyArchive.expenses.available, true)
  assert.ok(emptyArchive.markdown.includes('## Траты'), 'источник есть — раздел на месте')
  assert.ok(emptyArchive.markdown.includes('архив расходов пуст'), 'пустой архив — нейтральная пометка')
})

test('вложения: имена из путей attachments и аргументов инструментов', () => {
  const events = [
    {
      type: 'user/message',
      seq: 1,
      data: {
        content: [
          { type: 'text', text: 'Посмотри файл C:\\Users\\x\\.dsh\\attachments\\v1\\photo.png и отчёт.pdf' },
          { type: 'image', name: 'screenshot.webp' },
        ],
        source: { kind: 'user' },
      },
    },
  ]
  const calls = [{ name: 'read', args: '{"path":"/home/x/.dsh/attachments/v1/note.txt"}' }]
  const names = collectAttachmentNames(events, calls)
  assert.ok(names.includes('photo.png'), 'картинка из текста')
  assert.ok(names.includes('note.txt'), 'вложение из аргументов инструмента')
  assert.ok(names.includes('screenshot.webp'), 'имя блока-картинки')
  assert.equal(new Set(names).size, names.length, 'имена уникальны')
  assert.deepEqual(collectAttachmentNames([], []), [])
})

function exportEvents() {
  return [
    { type: 'session', id: 'export-1', createdAt: NOW - 3600_000, cwd: 'E:\\DeepSeek Harness' },
    { type: 'session/title', seq: 1, data: { title: 'Экспорт сессии' } },
    {
      type: 'user/message',
      seq: 2,
      time: NOW - 3600_000,
      data: { content: [{ type: 'text', text: 'Собери отчёт, файл lib/report.mjs, вложение C:\\x\\.dsh\\attachments\\v1\\pic.png' }], source: { kind: 'user' } },
    },
    {
      type: 'assistant/message',
      seq: 3,
      time: NOW - 3500_000,
      data: { message: { content: [{ type: 'reasoning', text: 'не попадает' }, { type: 'text', text: 'Итог: готово. Тесты зелёные.' }] } },
    },
    { type: 'tool/call', seq: 4, data: { name: 'pwsh', arguments: '{"command":"node --check lib/report.mjs"}' } },
    { type: 'tool/call', seq: 5, data: { name: 'pwsh', arguments: '{"command":"node --test"}' } },
    { type: 'tool/call', seq: 6, data: { name: 'read', arguments: '{"file_path":"lib/compact.mjs"}' } },
  ]
}

test('экспорт: заголовок, дата, итоги, сообщения, вложения и файлы', () => {
  const result = buildExport({
    events: exportEvents(),
    header: { id: 'export-1', title: 'Экспорт сессии', createdAt: NOW - 3600_000, updatedAt: NOW - 60_000, cwd: 'E:\\DeepSeek Harness' },
    now: NOW,
    journalBytes: 42_000,
  })
  assert.match(result.markdown, /^# Экспорт сессии/)
  assert.ok(result.markdown.includes('сессия `export-1`'))
  assert.ok(result.markdown.includes('проект: `E:\\DeepSeek Harness`'))
  assert.ok(result.markdown.includes('журнал 41 КБ'))
  assert.ok(result.markdown.includes('## Итоги'))
  assert.ok(result.markdown.includes('## Сообщения'))
  assert.ok(result.markdown.includes('### Пользователь · 14:30'))
  assert.ok(result.markdown.includes('### Ассистент · 14:31'))
  assert.ok(result.markdown.includes('## Вложения'))
  assert.ok(result.markdown.includes('- pic.png'))
  assert.ok(result.markdown.includes('## Файлы'))
  assert.ok(result.markdown.includes('`lib/report.mjs`'))
  assert.ok(result.markdown.includes('## Инструменты'))
  assert.ok(result.markdown.includes('pwsh — 2'), 'инструменты сгруппированы по имени')
  assert.ok(!result.markdown.includes('не попадает'), 'reasoning не попадает в экспорт')
  assert.equal(result.truncated, false)
  assert.equal(result.stats.messages, 2)
  assert.equal(result.stats.users, 1)
  assert.equal(result.stats.assistants, 1)
  assert.equal(result.stats.toolCalls, 3)
  assert.equal(result.stats.attachments, 1)
  assert.equal(result.chars, result.markdown.length)
  assert.equal(result.bytes, Buffer.byteLength(result.markdown, 'utf8'))
  assert.ok(result.bytes > result.chars, 'кириллица занимает больше байт, чем символов')
})

test('экспорт: длинные сообщения обрезаются, размер учитывается', () => {
  const events = [{ type: 'session', id: 's' }]
  for (let index = 0; index < 40; index += 1) {
    events.push({
      type: 'user/message',
      seq: index + 1,
      time: NOW + index * 1000,
      data: { content: [{ type: 'text', text: `Сообщение ${index} ${'x'.repeat(300)}` }], source: { kind: 'user' } },
    })
  }
  const result = buildExport({ events, header: { id: 's', title: 'Тест' }, now: NOW, maxChars: 5000 })
  assert.equal(result.truncated, true)
  assert.ok(result.chars <= 5000, `экспорт должен влезать в 5000 символов, а не ${result.chars}`)
  assert.ok(result.stats.dropped > 0)
  assert.match(result.markdown, /Экспорт сокращён: показаны первые \d+ из 40 сообщений/)
  assert.ok(result.markdown.includes('## Вложения'), 'хвостовые разделы не отрезаны')

  const longText = `Начало ${'y'.repeat(1500)}`
  const longEvents = [
    { type: 'session', id: 'export-1' },
    { type: 'user/message', seq: 1, time: NOW, data: { content: [{ type: 'text', text: longText }], source: { kind: 'user' } } },
  ]
  const clipped = buildExport({
    events: longEvents,
    header: { id: 'export-1' },
    now: NOW,
    maxChars: EXPORT_MAX_CHARS,
    messageClip: 200,
  })
  assert.ok(clipped.markdown.includes(longText.slice(0, 200)), 'сообщение обрезано до messageClip')
  assert.ok(clipped.markdown.includes('…'), 'в конце обрезанного сообщения многоточие')
  assert.ok(!clipped.markdown.includes(longText), 'полный длинный текст в экспорт не попал')
})

test('экспорт: пустая сессия даёт корректный Markdown без падений', () => {
  const result = buildExport({ events: [], header: {}, now: NOW })
  assert.match(result.markdown, /^# Сессия без названия/)
  assert.ok(result.markdown.includes('## Сообщения'))
  assert.ok(result.markdown.includes('- сообщений в журнале нет'))
  assert.ok(result.markdown.includes('- вложений нет'))
  assert.ok(result.markdown.includes('- файлов не найдено'))
  assert.ok(result.markdown.includes('- вызовов инструментов не было'))
  assert.equal(result.stats.messages, 0)
  assert.equal(result.truncated, false)
})

function diskAreas() {
  return [
    { key: 'mirror', path: 'C:\\Users\\x\\.dsh\\dsh-sync\\repo', exists: true, bytes: 2_900_000_000, files: 2343 },
    { key: 'quarantine', path: '', exists: false, bytes: 0, files: 0 },
    { key: 'sessions', path: 'C:\\Users\\x\\.dsh\\sessions', exists: true, bytes: 108_000_000, files: 64 },
    { key: 'attachments', path: 'C:\\Users\\x\\.dsh\\attachments', exists: true, bytes: 60_000_000, files: 100 },
    { key: 'backups', path: 'E:\\_dsh_backup', exists: true, bytes: 3_000_000_000, files: 592 },
    { key: 'digests', path: 'C:\\Users\\x\\.dsh\\dsh-compact', exists: true, bytes: 120_000, files: 8 },
  ]
}

test('диск: порядок областей, итоги, доли и короткие пути', () => {
  const report = buildDiskReport({
    home: 'C:\\Users\\x',
    areas: diskAreas(),
    top: [
      { path: 'E:\\_dsh_backup\\small.rar', bytes: 1_000 },
      { path: 'C:\\Users\\x\\.dsh\\dsh-sync\\repo\\big.zip', bytes: 500_000_000 },
    ],
    generatedAt: NOW,
  })
  assert.equal(report.areas.length, 6)
  assert.deepEqual(report.areas.map((area) => area.key), ['mirror', 'quarantine', 'sessions', 'attachments', 'backups', 'digests'])
  assert.equal(report.totals.bytes, 6_068_120_000)
  assert.equal(report.totals.bytesText, '5,7 ГБ')
  assert.equal(report.totals.areas, 5, 'пустые области в счётчик не входят')
  const mirror = report.areas[0]
  assert.equal(mirror.displayPath, '~/.dsh/dsh-sync/repo')
  assert.ok(mirror.share > 0.4 && mirror.share < 0.6)
  const backup = report.areas.find((area) => area.key === 'backups')
  assert.equal(backup.displayPath, 'E:\\_dsh_backup', 'путь вне дома не сокращается')
  const quarantine = report.areas.find((area) => area.key === 'quarantine')
  assert.equal(quarantine.exists, false)
  assert.equal(quarantine.displayPath, '')

  assert.equal(report.top.length, 2)
  assert.equal(report.top[0].displayPath, '~/.dsh/dsh-sync/repo/big.zip')
  assert.equal(report.top[0].bytesText, '477 МБ')
  assert.equal(report.top[1].name, 'small.rar')
  assert.ok(report.generatedText.length > 0)
})

test('диск: топ ограничен десятью крупнейшими файлами', () => {
  const top = []
  for (let index = 0; index < 25; index += 1) top.push({ path: `C:\\x\\.dsh\\f${index}.bin`, bytes: index * 1_000_000 })
  const report = buildDiskReport({ home: 'C:\\x', areas: diskAreas(), top })
  assert.equal(report.top.length, DISK_TOP)
  assert.ok(report.top[0].bytes > report.top[DISK_TOP - 1].bytes, 'по убыванию')
})

test('диск: рекомендации по объёмам, карантину и бэкапам', () => {
  const report = buildDiskReport({ home: 'C:\\Users\\x', areas: diskAreas(), top: [], generatedAt: NOW })
  const texts = report.recommendations.map((item) => item.text).join('\n')
  assert.ok(texts.includes('Зеркало dsh-sync занимает'), 'зеркало упомянуто')
  assert.ok(texts.includes('Карантин пуст'))
  assert.ok(texts.includes('Бэкапы занимают 2,8 ГБ'), 'крупные бэкапы — warn')
  assert.ok(report.recommendations.some((item) => item.tone === 'warn'))
  assert.ok(
    report.recommendations.some((item) => item.text.includes('только читает размеры')),
    'есть напоминание, что отчёт ничего не удаляет',
  )

  const cramped = buildDiskReport({
    home: 'C:\\Users\\x',
    areas: diskAreas().map((area) => (area.key === 'quarantine' ? { ...area, exists: true, bytes: 600_000_000, files: 97 } : area)),
    top: [{ path: 'C:\\Users\\x\\.dsh\\big.rar', bytes: 800_000_000 }],
    generatedAt: NOW,
  })
  const crampedTexts = cramped.recommendations.map((item) => item.text).join('\n')
  assert.ok(crampedTexts.includes('В карантине'), 'карантин с файлами упомянут')
  assert.ok(crampedTexts.includes('Крупнейший файл'), 'крупнейший файл упомянут')
})

test('диск: пустой отчёт — нули и понятные рекомендации', () => {
  const report = buildDiskReport({ home: 'C:\\Users\\x', areas: [], top: [], generatedAt: NOW })
  assert.equal(report.totals.bytes, 0)
  assert.equal(report.totals.bytesText, '0 Б')
  assert.equal(report.areas.length, 6, 'строки областей остаются с нулями')
  assert.ok(report.recommendations.some((item) => item.text.includes('Объёмы не найдены')))
  assert.ok(diskRecommendations({ totalBytes: 0, areas: [], top: [] }).length >= 2)
})

test('displayPath: дом сокращается, чужие пути остаются как есть', () => {
  assert.equal(displayPath('C:\\Users\\x', 'C:\\Users\\x\\.dsh\\sessions'), '~/.dsh/sessions')
  assert.equal(displayPath('C:\\Users\\x\\', 'c:\\users\\x\\.dsh'), '~/.dsh')
  assert.equal(displayPath('C:\\Users\\x', 'C:\\Users\\x'), '~')
  assert.equal(displayPath('C:\\Users\\x', 'E:\\_dsh_backup'), 'E:\\_dsh_backup')
  assert.equal(displayPath('C:\\Users\\x', ''), '')
})
