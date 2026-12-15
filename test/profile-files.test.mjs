/**
 * Декларация данных профиля: `dsh.profile.files` в package.json.
 *
 * Синхронизация профиля переносит между устройствами только то, что плагин
 * объявил в манифесте. У «Сжатия диалога» переносить нечего:
 *  - постоянных настроек нет: бюджет и «сохранить в файл» приходят аргументами
 *    инструмента `dialog_compact`, в файл плагин их не пишет (в `/state`
 *    отдаются только пределы, а не сохранённые значения);
 *  - единственные записи на диск — две выжимки `.md` в папке Загрузки
 *    пользователя (название сессии + лимит символов), производный результат
 *    из журнала сессии: он большой, у каждого свой, и легко пересобирается,
 *    поэтому в профиль не объявляется.
 * Поэтому `files` — пустой массив; тест сторожит это решение и проверяет по
 * коду, что других файлов у плагина не появилось.
 *
 *   node --test test/profile-files.test.mjs
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = fileURLToPath(new URL('..', import.meta.url))
const PACKAGE = JSON.parse(await readFile(join(ROOT, 'package.json'), 'utf8'))

/** Поля объявления данных профиля — ровно эти четыре. */
const ALLOWED_KEYS = ['limit', 'merge', 'path', 'schema']
/** Допустимые режимы слияния. */
const MERGE_MODES = ['byId', 'replace', 'byKey']
/** Признаки секрета в объявленном пути. */
const SECRET_PARTS = ['token', 'secret', 'password', 'credential', 'private', '.env', 'apikey']
/** Runtime-файлы плагина (без тестов и инструментов). */
const SOURCES = ['index.js', 'lib/compact.mjs', 'lib/report.mjs']
/** Чужие файлы, которые плагин только читает (не наши данные). */
const READ_ONLY_FILES = ['package.json', 'sessions.json']
/** Строковый литерал, похожий на имя файла данных. */
const FILE_LITERAL = /['"`]([^'"`\r\n]*\.(?:json|env|yaml|yml|md|txt))['"`]/g

/** Прочитать исходники плагина одним текстом. */
async function sourceText(files = SOURCES) {
  const parts = await Promise.all(files.map((file) => readFile(join(ROOT, file), 'utf8')))
  return parts.join('\n')
}

/** Имена файлов, которые встречаются в исходниках как строковые литералы. */
function fileLiterals(text) {
  const names = new Set()
  for (const match of text.matchAll(FILE_LITERAL)) names.add(match[1].split(/[\\/]/).pop())
  return [...names].sort()
}

/**
 * Причина, по которой объявление не годится, или `null`.
 * Проверка схемой `{path, merge, schema, limit}` из плана P1-1.
 */
function declarationProblem(value) {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) return 'объявление должно быть объектом'
  for (const key of Object.keys(value)) {
    if (!ALLOWED_KEYS.includes(key)) return `лишнее поле «${key}»`
  }
  if (typeof value.path !== 'string' || value.path.trim() === '') return 'path — непустая строка'
  const path = value.path.replace(/\\/g, '/')
  if (path.startsWith('/') || /^[A-Za-z]:/.test(path)) return 'path должен быть относительным'
  if (path.split('/').includes('..')) return 'path не должен выходить за каталог данных'
  if (!MERGE_MODES.includes(value.merge)) return 'merge — byId, replace или byKey'
  if (value.schema !== 1) return 'schema должен быть 1'
  if (!Number.isInteger(value.limit) || value.limit < 1 || value.limit > 100_000) return 'limit — целое 1..100000'
  const lower = path.toLowerCase()
  const secret = SECRET_PARTS.find((part) => lower.includes(part))
  if (secret !== undefined) return `секрет в объявлении (${secret})`
  return null
}

test('package.json: UTF-8 без BOM, отступ 2, валидный JSON', async () => {
  const text = await readFile(join(ROOT, 'package.json'), 'utf8')
  assert.ok(!text.startsWith('\uFEFF'), 'файл без BOM')
  assert.ok(text.endsWith('\n'), 'файл заканчивается переводом строки')
  assert.ok(text.startsWith('{\n'), 'объект начинается с новой строки')
  for (const line of text.split('\n')) {
    const spaces = /^ */.exec(line)[0].length
    if (spaces > 0) assert.equal(spaces % 2, 0, `отступ кратен 2: ${JSON.stringify(line)}`)
  }
  assert.equal(typeof PACKAGE, 'object')
})

test('dsh.profile.files — массив объявлений', () => {
  assert.equal(typeof PACKAGE.dsh, 'object', 'в манифесте есть объект dsh')
  assert.ok(!Array.isArray(PACKAGE.dsh), 'dsh — объект')
  assert.equal(typeof PACKAGE.dsh.profile, 'object', 'есть dsh.profile')
  assert.ok(Array.isArray(PACKAGE.dsh.profile.files), 'dsh.profile.files — массив')
})

test('существующие части dsh сохранены: bundle.patch и client', () => {
  assert.deepEqual(
    Object.keys(PACKAGE.dsh).sort(),
    ['bundle', 'client', 'profile'],
    'dsh: bundle, client и добавленный profile — ничего не потеряно',
  )
  assert.equal(PACKAGE.dsh.bundle.patch, './cordis.patch.yml')
  assert.equal(PACKAGE.dsh.client.platform, 'web')
  assert.equal(PACKAGE.dsh.client.immediately, true)
  for (const dependency of [
    '@deepseek-ai/dsh-client-locale',
    '@deepseek-ai/dsh-client-ui-plugin-manager',
    '@deepseek-ai/dsh-client-ui-slots',
  ]) {
    assert.ok(PACKAGE.dsh.client.inject.includes(dependency), `inject содержит ${dependency}`)
  }
})

test('каждое объявление валидно по схеме {path, merge, schema, limit}', () => {
  for (const [index, value] of PACKAGE.dsh.profile.files.entries()) {
    const problem = declarationProblem(value)
    assert.equal(problem, null, `элемент ${index} (${JSON.stringify(value)}): ${problem}`)
  }
})

test('валидатор схемы ловит неверные объявления', () => {
  const valid = { path: 'dsh-compact/settings.json', merge: 'replace', schema: 1, limit: 40 }
  assert.equal(declarationProblem(valid), null, 'корректное объявление проходит')
  assert.ok(declarationProblem({ ...valid, merge: 'coalesce' }) !== null, 'неизвестный merge отклонён')
  assert.ok(declarationProblem({ ...valid, schema: 2 }) !== null, 'чужая schema отклонена')
  assert.ok(declarationProblem({ ...valid, limit: 0 }) !== null, 'нулевой limit отклонён')
  assert.ok(declarationProblem({ ...valid, path: '' }) !== null, 'пустой path отклонён')
  assert.ok(declarationProblem({ ...valid, path: 'C:/tmp/x.json' }) !== null, 'абсолютный путь отклонён')
  assert.ok(declarationProblem({ ...valid, path: '../x.json' }) !== null, 'выход из каталога отклонён')
  assert.ok(declarationProblem({ ...valid, file: 'x.json' }) !== null, 'лишнее поле отклонено')
  assert.ok(declarationProblem({ ...valid, path: 'dsh-compact/token.json' }) !== null, 'секрет в пути отклонён')
  assert.ok(declarationProblem('x.json') !== null, 'строка вместо объекта отклонена')
})

test('секретные файлы не объявлены', async () => {
  const code = await sourceText()
  const declared = PACKAGE.dsh.profile.files.map((value) => String(value.path).replace(/\\/g, '/').toLowerCase())
  for (const path of declared) {
    for (const part of SECRET_PARTS) {
      assert.ok(!path.includes(part), `в объявлении нет секрета «${part}»: ${path}`)
    }
  }
  // Плагин не работает с секретами вовсе — в коде нет обращений к токенам.
  assert.doesNotMatch(code, /PYRUS|GITHUB_TOKEN|api[_-]?key/i, 'в коде нет секретных ссылок')
})

test('объявленные файлы встречаются в коде плагина', async () => {
  const code = await sourceText()
  for (const value of PACKAGE.dsh.profile.files) {
    const name = String(value.path).split(/[\\/]/).pop()
    assert.ok(code.includes(name), `имя файла ${name} встречается в исходниках`)
  }
})

test('кэш выжимок не объявлен: это производный и большой файл', () => {
  for (const value of PACKAGE.dsh.profile.files) {
    const path = String(value.path).replace(/\\/g, '/').toLowerCase()
    assert.ok(!path.endsWith('.md'), `выжимка ${path} не объявляется`)
    assert.ok(!path.includes('dsh-compact/'), 'каталог выжимок целиком не объявляется')
  }
})

test('объявление пустое: постоянных файлов данных у плагина нет', async () => {
  assert.deepEqual(PACKAGE.dsh.profile.files, [], 'переносить между устройствами нечего')

  const code = await sourceText()
  const literals = fileLiterals(code)
  for (const name of literals) {
    assert.ok(
      name.endsWith('.md') || READ_ONLY_FILES.includes(name),
      `литерал ${name} — либо выжимка (.md), либо чужой файл только для чтения`,
    )
  }
  // В коде действительно есть и выжимка, и чтение чужих данных — значит,
  // проверка списка выше не пустая.
  assert.ok(literals.includes('package.json'), 'сканер видит чтение package.json')
  assert.ok(literals.includes('sessions.json'), 'сканер видит чтение dsh-expenses/sessions.json')
  assert.ok(literals.some((name) => name.endsWith('.md')), 'сканер видит выжимку .md')
})

test('единственная запись на диск — выжимки .md в Downloads по названию сессии и лимиту', async () => {
  const code = await sourceText()
  const writes = [...code.matchAll(/writeFile\s*\(/g)]
  assert.equal(writes.length, 1, 'ровно одна запись файла — сохранение выжимки')
  assert.match(code, /join\(homedir\(\), 'Downloads'\)/, 'по умолчанию — ~/Downloads')
  assert.match(code, /summaryFileName\(title, entry\.budget\)/, 'имя файла — название сессии и лимит символов')
  assert.match(code, /writeFile\(path, entry\.markdown, 'utf8'\)/, 'пишется markdown выжимки')
})
