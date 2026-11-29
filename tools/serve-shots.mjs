/**
 * Крошечный статический сервер для headless-съёмки стендов
 * `docs/screenshots/ideas`: браузеру агента запрещён `file:`, а PNG снимает
 * Playwright по http. Только чтение каталога стендов, порт 6130.
 */
import { createServer } from 'node:http'
import { readFile, stat } from 'node:fs/promises'
import { dirname, extname, join, normalize, sep } from 'node:path'
import { fileURLToPath } from 'node:url'

const here = dirname(fileURLToPath(import.meta.url))
const root = join(here, '..', '..', '..', 'docs', 'screenshots', 'ideas')
const port = Number(process.env.DSH_SHOTS_PORT) || 6130

const TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.png': 'image/png',
  '.svg': 'image/svg+xml',
  '.json': 'application/json; charset=utf-8',
}

createServer(async (request, response) => {
  try {
    const url = new URL(request.url ?? '/', 'http://127.0.0.1')
    const relative = normalize(decodeURIComponent(url.pathname)).replace(/^([/\\])+/, '')
    const path = join(root, relative === '' ? 'index.html' : relative)
    if (!path.startsWith(root + sep)) {
      response.writeHead(403).end('forbidden')
      return
    }
    const info = await stat(path).catch(() => null)
    if (info === null || !info.isFile()) {
      response.writeHead(404).end('not found')
      return
    }
    const body = await readFile(path)
    response.writeHead(200, { 'content-type': TYPES[extname(path)] ?? 'application/octet-stream', 'cache-control': 'no-store' })
    response.end(body)
  } catch {
    response.writeHead(500).end('error')
  }
}).listen(port, '127.0.0.1', () => {
  console.log(`стенды на http://127.0.0.1:${port}/ (${root})`)
})
