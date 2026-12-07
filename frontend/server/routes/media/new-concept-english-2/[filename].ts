import { open } from 'node:fs/promises'
import { join } from 'node:path'
import { pipeline } from 'node:stream/promises'
import { NEW_CONCEPT_LESSON_COUNT } from '~/utils/newConceptEnglish'

export default defineEventHandler(async (event) => {
  assertMethod(event, 'GET', true)
  const filename = getRouterParam(event, 'filename') ?? ''
  const lesson = Number(filename.match(/^(\d{2})\.mp3$/)?.[1])
  if (!(lesson >= 1 && lesson <= NEW_CONCEPT_LESSON_COUNT)) {
    throw createError({ statusCode: 404 })
  }

  const { newConceptAudioDir } = useRuntimeConfig(event)
  const file = await open(join(newConceptAudioDir, filename), 'r').catch((error: NodeJS.ErrnoException) => {
    if (error.code === 'ENOENT') throw createError({ statusCode: 404 })
    throw error
  })

  try {
    const info = await file.stat()
    if (!info.isFile() || !info.size) throw createError({ statusCode: 404 })
    const { size } = info

    setResponseHeaders(event, {
      'content-type': 'audio/mpeg',
      'accept-ranges': 'bytes',
    })

    let start = 0
    let end = size - 1
    const range = event.method === 'GET' && !getRequestHeader(event, 'if-range')
      ? getRequestHeader(event, 'range')?.match(/^bytes=(\d*)-(\d*)$/)
      : null
    if (range && (range[1] || range[2])) {
      if (range[1]) {
        start = Number(range[1])
        if (range[2]) end = Math.min(end, Number(range[2]))
      } else {
        start = Math.max(0, size - Number(range[2]))
      }
      if (start > end) {
        setResponseStatus(event, 416)
        setResponseHeader(event, 'content-range', `bytes */${size}`)
        return send(event, '')
      }
      setResponseStatus(event, 206)
      setResponseHeader(event, 'content-range', `bytes ${start}-${end}/${size}`)
    }

    setResponseHeaders(event, {
      'cache-control': 'public, max-age=86400',
      'content-length': end - start + 1,
    })
    if (event.method === 'HEAD') return send(event, '')

    await pipeline(file.createReadStream({ start, end }), event.node.res).catch((error: NodeJS.ErrnoException) => {
      if (error.code !== 'ERR_STREAM_PREMATURE_CLOSE' && error.code !== 'ECONNRESET') throw error
    })
  } finally {
    await file.close()
  }
})
