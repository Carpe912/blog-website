import { NEW_CONCEPT_ENGLISH_2, type ArticleCatalog } from '../../backend/src/modules/posts/article-catalog'

export const NEW_CONCEPT_LESSON_COUNT = 96

export function lessonAudioFilename(lesson: number) {
  return `${String(lesson).padStart(2, '0')}.mp3`
}

export function newConceptLessonAudio(post: {
  title: string
  series?: string | null
  memberships?: ArticleCatalog[] | null
}) {
  const inSeries = post.series === NEW_CONCEPT_ENGLISH_2
    || post.memberships?.some(({ series }) => series === NEW_CONCEPT_ENGLISH_2)
  if (!inSeries) return

  const lesson = Number(post.title.match(/^新概念英语第二册\s*·\s*Lesson\s+(\d{1,2})\s*[：:]/i)?.[1])
  if (lesson >= 1 && lesson <= NEW_CONCEPT_LESSON_COUNT) {
    return `/media/new-concept-english-2/${lessonAudioFilename(lesson)}`
  }
}
