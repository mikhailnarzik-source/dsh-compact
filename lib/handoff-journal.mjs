/**
 * Локальный журнал незавершённых переносов dsh-compact.
 *
 * Каждая операция — отдельный JSON-файл в ~/.dsh/dsh-compact/handoffs.
 * Запись атомарная: временный файл в том же каталоге, fsync и rename.
 * Журнал нужен только для восстановления после сбоя на этом устройстве;
 * перенесённый контекст для другого устройства лежит в самом журнале сессии.
 */
import { mkdir, open, readdir, readFile, rename, unlink } from 'node:fs/promises'
import { join } from 'node:path'

const SAFE_ID = /^[a-zA-Z0-9_-]{8,100}$/

export function handoffJournalDir(home) {
  return join(home, 'dsh-compact', 'handoffs')
}

function recordPath(home, id) {
  if (!SAFE_ID.test(id)) throw new Error('некорректный id журнала переноса')
  return join(handoffJournalDir(home), `${id}.json`)
}

export async function saveHandoffRecord(home, record) {
  if (record === null || typeof record !== 'object' || !SAFE_ID.test(String(record.id ?? ''))) {
    throw new Error('некорректная запись журнала переноса')
  }
  const directory = handoffJournalDir(home)
  await mkdir(directory, { recursive: true })
  const target = recordPath(home, record.id)
  const temp = `${target}.${process.pid}.${Date.now()}.tmp`
  const body = JSON.stringify(record)
  const handle = await open(temp, 'w', 0o600)
  try {
    await handle.writeFile(body, 'utf8')
    await handle.sync()
  } finally {
    await handle.close()
  }
  await rename(temp, target)
  return target
}

export async function listHandoffRecords(home) {
  let names
  try {
    names = await readdir(handoffJournalDir(home))
  } catch (error) {
    if (error?.code === 'ENOENT') return []
    throw error
  }
  const records = []
  for (const name of names) {
    if (!name.endsWith('.json')) continue
    const id = name.slice(0, -5)
    if (!SAFE_ID.test(id)) continue
    try {
      const parsed = JSON.parse(await readFile(join(handoffJournalDir(home), name), 'utf8'))
      if (parsed?.id === id) records.push(parsed)
    } catch {
      // повреждённая или недописанная запись не должна ломать список сессий
    }
  }
  return records.sort((left, right) => String(left.createdAt).localeCompare(String(right.createdAt)))
}

export async function deleteHandoffRecord(home, id) {
  try {
    await unlink(recordPath(home, id))
    return true
  } catch (error) {
    if (error?.code === 'ENOENT') return false
    throw error
  }
}
