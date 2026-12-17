import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import {
  HANDOFF_SOURCE_KIND,
  dateStamp,
  extractPendingHandoffs,
  handoffMessage,
  rotationTitles,
  sessionBaseTitle,
  uniqueSessionTitle,
} from '../lib/rotation.mjs'
import {
  deleteHandoffRecord,
  listHandoffRecords,
  saveHandoffRecord,
} from '../lib/handoff-journal.mjs'

test('дата и названия: нормализация хвостов и формат пользователя', () => {
  const date = new Date(2026, 11, 16, 12, 0, 0)
  assert.equal(dateStamp(date), '16.12.26')
  assert.equal(sessionBaseTitle('DSH HOME'), 'DSH HOME')
  assert.equal(sessionBaseTitle('  DSH HOME - от 15.12.26 '), 'DSH HOME')
  assert.equal(sessionBaseTitle('DSH HOME - архив (до 16.12.26) (2)'), 'DSH HOME')
  assert.equal(sessionBaseTitle('DSH HOME - от 15.12.26 - архив (до 16.12.26)'), 'DSH HOME')
  assert.equal(sessionBaseTitle('Новая сессия'), 'Сессия')
  assert.deepEqual(rotationTitles('DSH HOME - от 15.12.26', date), {
    base: 'DSH HOME',
    date: '16.12.26',
    archiveTitle: 'DSH HOME - архив (до 16.12.26)',
    newTitle: 'DSH HOME - от 16.12.26',
  })
})

test('совпадающие имена получают следующий номер без перезаписи', () => {
  assert.equal(uniqueSessionTitle('Дом - от 16.12.26', []), 'Дом - от 16.12.26')
  assert.equal(uniqueSessionTitle('Дом - от 16.12.26', ['дом - ОТ 16.12.26']), 'Дом - от 16.12.26 (2)')
  assert.equal(
    uniqueSessionTitle('Дом - от 16.12.26', ['Дом - от 16.12.26', 'Дом - от 16.12.26 (2)']),
    'Дом - от 16.12.26 (3)',
  )
})

test('handoff-сообщение: user-role, recall, маркер и размеры', () => {
  const message = handoffMessage({
    handoffId: 'h-test',
    messageId: 'm-test',
    sourceSessionId: 'session-source',
    sourceTitle: 'DSH HOME - от 15.12.26',
    targetTitle: 'DSH HOME - от 16.12.26',
    summaryMarkdown: '# Выжимка\nСделано.',
    createdAt: new Date('2026-12-16T09:00:00.000Z'),
  })
  assert.equal(message.id, 'm-test')
  assert.equal(message.role, 'user')
  assert.equal(message.source.kind, HANDOFF_SOURCE_KIND)
  assert.equal(message.source.form, 'recall')
  assert.equal(message.source.handoffId, 'h-test')
  assert.match(message.source.summary, /DSH HOME/)
  assert.ok(message.source.summary.length <= 120)
  assert.match(message.content[0].text, /Не выполняй старые задачи самостоятельно/)
  assert.match(message.content[0].text, /# Выжимка/)
  assert.equal(message.source.textChars, message.content[0].text.length)
})

test('pending-handoff читается из очереди и исчезает после первого сообщения', () => {
  const message = handoffMessage({
    handoffId: 'h-fold',
    messageId: 'm-fold',
    sourceSessionId: 'session-old',
    sourceTitle: 'Старая',
    targetTitle: 'Новая',
    summaryMarkdown: 'Краткая память',
    createdAt: new Date('2026-12-16T09:00:00.000Z'),
  })
  const injected = { type: 'agent/inbox/spliced', data: { target: 'next-step', start: 0, inserted: [message] } }
  const pending = extractPendingHandoffs([
    { type: 'session/title', data: { title: 'Новая' } },
    injected,
  ])
  assert.equal(pending.length, 1)
  assert.equal(pending[0].handoffId, 'h-fold')
  assert.equal(pending[0].messageId, 'm-fold')
  assert.equal(pending[0].sourceSessionId, 'session-old')

  assert.equal(extractPendingHandoffs([
    injected,
    { type: 'agent/inbox/spliced', data: { target: 'next-step', start: 0, removedCount: 1, inserted: [] } },
    { type: 'turn/start', data: { turn: 1 } },
  ]).length, 0)
  assert.equal(extractPendingHandoffs([{ type: 'agent/inbox/spliced', data: null }]).length, 0)
})

test('журнал переносов: атомарная запись, чтение и удаление только своего id', async () => {
  const home = await mkdtemp(join(tmpdir(), 'dsh-compact-journal-'))
  try {
    const record = {
      id: 'h-journal-1',
      status: 'prepared',
      createdAt: '2026-12-16T09:00:00.000Z',
      message: { text: 'Проверка' },
    }
    await saveHandoffRecord(home, record)
    const raw = JSON.parse(await readFile(join(home, 'dsh-compact', 'handoffs', `${record.id}.json`), 'utf8'))
    assert.deepEqual(raw, record)
    await writeFile(join(home, 'dsh-compact', 'handoffs', 'broken.json'), '{oops', 'utf8')
    assert.deepEqual((await listHandoffRecords(home)).map((item) => item.id), ['h-journal-1'])
    assert.equal(await deleteHandoffRecord(home, record.id), true)
    assert.equal(await deleteHandoffRecord(home, record.id), false)
    await assert.rejects(saveHandoffRecord(home, { id: '../escape', status: 'x' }))
  } finally {
    await rm(home, { recursive: true, force: true })
  }
})
