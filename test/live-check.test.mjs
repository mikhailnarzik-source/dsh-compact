/**
 * Живой прогон `tools/live-check.mjs` на временном `DSH_HOME` без
 * `dsh-expenses`: инструмент не должен требовать соседний плагин.
 *
 *   node --test test/live-check.test.mjs
 */
import test from 'node:test'
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = fileURLToPath(new URL('..', import.meta.url))

/** Простая сессия: дайджест, экспорт и отчёт по диску на ней проходят. */
function sessionEvents(id, now) {
  return [
    { type: 'session', id, createdAt: now, cwd: 'E:\\DeepSeek Harness', isSeeded: false },
    { type: 'session/title', seq: 1, time: now + 1, data: { title: 'Живая проверка без dsh-expenses' } },
    {
      type: 'user/message',
      seq: 2,
      time: now + 100,
      data: { content: [{ type: 'text', text: 'Задача: проверить дайджест без архива расходов.' }], source: { kind: 'user' } },
    },
    {
      type: 'assistant/message',
      seq: 3,
      time: now + 200,
      data: { message: { content: [{ type: 'text', text: 'Итог: проверка прошла.' }] } },
    },
  ]
}

test('live-check: временный DSH_HOME без dsh-expenses проходит', async () => {
  const home = await mkdtemp(join(tmpdir(), 'dsh-compact-live-'))
  try {
    const id = 'live-session-1'
    const directory = join(home, 'sessions', '--E-Project--', id)
    await mkdir(directory, { recursive: true })
    const events = sessionEvents(id, Date.now())
    await writeFile(join(directory, 'session.v4.jsonl'), `${events.map((event) => JSON.stringify(event)).join('\n')}\n`, 'utf8')

    const result = spawnSync(process.execPath, [join(ROOT, 'tools', 'live-check.mjs')], {
      env: {
        ...process.env,
        DSH_HOME: home,
        DSH_BACKUP_DIR: join(home, 'backup-missing'),
      },
      encoding: 'utf8',
      timeout: 120_000,
    })
    assert.equal(result.status, 0, `live-check завершился с ошибкой: ${result.stderr}`)
    const output = `${result.stdout}\n${result.stderr}`
    assert.match(output, /сессий в списке: 1/, 'сессия найдена на временном DSH_HOME')
    assert.match(output, /источник трат: не установлен/, 'статус источника понятен без dsh-expenses')
    assert.match(output, /дайджест today: status=200/, 'дайджест строится')
    assert.match(output, /дайджест yesterday: status=200/)
    assert.match(output, /дайджест 7d: status=200/)
    assert.match(output, /диск: status=200/, 'отчёт по диску строится')
    assert.ok(!output.includes('## Траты'), 'в дайджесте без источника нет блока трат')
    assert.ok(!/траты \$\d/.test(output), 'трат нет — суммы не выдумываются')
  } finally {
    await rm(home, { recursive: true, force: true })
  }
})
