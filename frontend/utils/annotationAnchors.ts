export interface AnnotationAnchor {
  start: number
  quote: string
  prefix: string
  suffix: string
}

export interface ArticleAnnotation extends AnnotationAnchor {
  id: string
  content: string
  revision: number
}

type TextSegment = { node: Text; start: number; end: number }

function indexText(root: HTMLElement) {
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT, {
    acceptNode: node => node.parentElement?.closest('.code-toolbar, script, style, template, [hidden]')
      ? NodeFilter.FILTER_REJECT
      : NodeFilter.FILTER_ACCEPT,
  })
  const segments: TextSegment[] = []
  const parts: string[] = []
  let offset = 0
  for (let node = walker.nextNode() as Text | null; node; node = walker.nextNode() as Text | null) {
    if (!node.length) continue
    segments.push({ node, start: offset, end: offset + node.length })
    parts.push(node.data)
    offset += node.length
  }
  return { segments, text: parts.join('') }
}

export function captureAnnotation(root: HTMLElement, range: Range): AnnotationAnchor | null {
  if (range.collapsed || !root.contains(range.startContainer) || !root.contains(range.endContainer)) return null
  const { segments, text } = indexText(root)
  let start = -1
  let end = -1
  for (const segment of segments) {
    if (!range.intersectsNode(segment.node)) continue
    const from = segment.node === range.startContainer ? range.startOffset : 0
    const to = segment.node === range.endContainer ? range.endOffset : segment.node.length
    if (from >= to) continue
    if (start < 0) start = segment.start + from
    end = segment.start + to
  }
  if (start < 0 || end <= start) return null
  const quote = text.slice(start, end)
  if (!quote.trim()) return null
  const prefix = text.slice(Math.max(0, start - 64), start)
  const suffix = text.slice(end, end + 64)
  return { start, quote, prefix, suffix }
}

function findQuote(text: string, { start, quote, prefix, suffix }: AnnotationAnchor) {
  const end = start + quote.length
  if (text.slice(start, end) === quote
    && text.slice(0, start).endsWith(prefix)
    && text.slice(end, end + suffix.length) === suffix) return start

  // 正文移动时用前后文消歧。多处完全一样时将批注留在列表中待查看。
  let best = -1
  let score = -1
  for (let index = text.indexOf(quote); index >= 0; index = text.indexOf(quote, index + 1)) {
    const left = text.slice(Math.max(0, index - prefix.length), index)
    const right = text.slice(index + quote.length, index + quote.length + suffix.length)
    let match = 0
    while (match < left.length && left.at(-1 - match) === prefix.at(-1 - match)) match++
    let next = 0
    while (next < right.length && right[next] === suffix[next]) next++
    const weight = match + next
    if (weight > score) {
      score = weight
      best = index
    } else if (weight === score) {
      best = -1
    }
  }
  return best
}

export function locateAnnotations(root: HTMLElement, notes: ArticleAnnotation[]) {
  const { segments, text } = indexText(root)
  const ranges = new Map<string, Range>()
  for (const note of notes) {
    if (!note.quote) continue
    const start = findQuote(text, note)
    if (start < 0) continue
    const end = start + note.quote.length
    const first = segments.find(segment => segment.end > start)
    const last = segments.find(segment => segment.end >= end)
    if (!first || !last) continue
    const range = document.createRange()
    range.setStart(first.node, start - first.start)
    range.setEnd(last.node, end - last.start)
    ranges.set(note.id, range)
  }
  return ranges
}
