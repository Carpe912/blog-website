import { chmod, copyFile, mkdir, mkdtemp, readdir, rename, rm, stat } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const lessonCount = 96
const source = process.argv[2]
const target = resolve(process.env.NUXT_NEW_CONCEPT_AUDIO_DIR
  || fileURLToPath(new URL('../frontend/media/new-concept-english-2/', import.meta.url)))

async function importAudio() {
  if (!source) throw new Error('用法：node scripts/import-new-concept-audio.mjs <音频文件夹>')

  const tracks = new Map()
  for (const entry of await readdir(source, { withFileTypes: true })) {
    const lesson = Number(entry.name.match(/^(\d{2})(?:[－-].+)?\.mp3$/i)?.[1])
    if (!entry.isFile() || !(lesson >= 1 && lesson <= lessonCount)) continue
    if (tracks.has(lesson)) throw new Error(`第 ${lesson} 课有重复的音频文件`)
    const path = join(source, entry.name)
    if (!(await stat(path)).size) throw new Error(`音频文件为空：${entry.name}`)
    tracks.set(lesson, path)
  }

  const missing = Array.from({ length: lessonCount }, (_, index) => index + 1).filter(lesson => !tracks.has(lesson))
  if (missing.length) throw new Error(`缺少课次：${missing.join('、')}`)

  await mkdir(target, { recursive: true })
  const staging = await mkdtemp(join(target, '.import-'))
  try {
    const names = []
    for (const [lesson, path] of tracks) {
      const name = `${String(lesson).padStart(2, '0')}.mp3`
      const staged = join(staging, name)
      await copyFile(path, staged)
      await chmod(staged, 0o644)
      names.push(name)
    }
    for (const name of names) await rename(join(staging, name), join(target, name))
  } finally {
    await rm(staging, { recursive: true, force: true })
  }
  process.stdout.write(`已导入 ${tracks.size} 课音频到 ${target}\n`)
}

importAudio().catch(error => {
  process.stderr.write(`${error.message}\n`)
  process.exitCode = 1
})
