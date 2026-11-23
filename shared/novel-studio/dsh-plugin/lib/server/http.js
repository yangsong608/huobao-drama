import { createReadStream } from 'node:fs'
import { stat } from 'node:fs/promises'

export function sendJson(res, status, body) {
  const bytes = Buffer.from(JSON.stringify(body))
  res.writeHead(status, {
    'content-type': 'application/json; charset=utf-8',
    'cache-control': 'no-store',
    'content-length': bytes.length,
  })
  res.end(bytes)
}

export async function readBody(req, limit = 16 * 1024 * 1024) {
  const chunks = []
  let size = 0
  for await (const chunk of req) {
    size += chunk.length
    if (size > limit)
      throw Object.assign(new Error('请求体过大'), { status: 413 })
    chunks.push(chunk)
  }
  if (!size) return {}
  const bytes = Buffer.concat(chunks)
  const type = req.headers['content-type'] || ''
  if (type.startsWith('application/json')) {
    try {
      return JSON.parse(bytes.toString('utf8'))
    } catch {
      throw Object.assign(new Error('请求 JSON 格式错误'), { status: 400 })
    }
  }
  if (type.startsWith('multipart/form-data')) {
    const boundary = /boundary=(?:"([^"]+)"|([^;]+))/i.exec(type)
    if (!boundary)
      throw Object.assign(new Error('上传缺少 multipart boundary'), {
        status: 400,
      })
    const delimiter = Buffer.from(`--${boundary[1] || boundary[2]}`),
      body = {}
    let start = bytes.indexOf(delimiter)
    while (start !== -1) {
      start += delimiter.length
      const end = bytes.indexOf(delimiter, start)
      if (end === -1) break
      const part = bytes.subarray(start + 2, end - 2)
      const headerEnd = part.indexOf('\r\n\r\n')
      if (headerEnd !== -1) {
        const header = part.subarray(0, headerEnd).toString('utf8')
        const name = /\bname="([^"]+)"/.exec(header)?.[1]
        const filename = /\bfilename="([^"]*)"/.exec(header)?.[1]
        const content = part.subarray(headerEnd + 4)
        if (name)
          body[name] =
            filename === undefined
              ? content.toString('utf8')
              : { filename, content }
      }
      start = end
    }
    return body
  }
  throw Object.assign(new Error('请使用 JSON 或文件上传请求'), { status: 415 })
}

export function checkOrigin(req) {
  if (['GET', 'HEAD', 'OPTIONS'].includes(req.method)) return
  if (!req.headers.origin) return
  let host
  try {
    host = new URL(req.headers.origin).host
  } catch {
    /* Invalid origins are denied below. */
  }
  if (!host || host !== req.headers.host)
    throw Object.assign(new Error('拒绝跨站写入'), { status: 403 })
}

export async function sendFile(req, res, path, headers = {}) {
  const info = await stat(path)
  res.writeHead(200, { 'content-length': info.size, ...headers })
  if (req.method === 'HEAD') return res.end()
  const stream = createReadStream(path)
  stream.on('error', () => res.destroy())
  res.on('close', () => stream.destroy())
  stream.pipe(res)
}
