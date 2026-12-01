export interface ArticleHeading {
  id: string;
  text: string;
  level: 1 | 2 | 3;
}

export function slugifyHeading(text: string): string {
  return text.toLowerCase().trim()
    .replace(/\s+/g, '-')
    .replace(/[^\w\u4e00-\u9fa5-]/g, '')
    .replace(/-+/g, '-')
    .replace(/^-|-$/g, '')
    .slice(0, 80);
}

const entities: Record<string, string> = {
  amp: '&', apos: "'", gt: '>', lt: '<', quot: '"', nbsp: ' ',
  ndash: '–', mdash: '—', hellip: '…', lsquo: '‘', rsquo: '’', ldquo: '“', rdquo: '”',
};

function decodeHeadingText(text: string): string {
  return text.replace(/&(#(?:x[\da-f]+|\d+)|[a-z]+);/gi, (entity, name: string) => {
    if (name[0] !== '#') {
      return Object.prototype.hasOwnProperty.call(entities, name) ? entities[name] : entity;
    }
    const radix = name[1].toLowerCase() === 'x' ? 16 : 10;
    const point = Number.parseInt(name.slice(radix === 16 ? 2 : 1), radix);
    return point > 0 && point <= 0x10ffff ? String.fromCodePoint(point) : '\ufffd';
  });
}

function scanHeadings(html: string) {
  const nodes = [...html.matchAll(
    /<!--[\s\S]*?(?:-->|$)|<(pre|script|style|template)\b[^>]*>[\s\S]*?(?:<\/\1\s*>|$)|<h([1-3])(\s+(?:[^'">]|"[^"]*"|'[^']*')*)?>([\s\S]*?)<\/h\2\s*>/gi,
  )].flatMap((match) => {
    const [, , rawLevel, rawAttrs = '', inner] = match;
    if (!rawLevel) return [];
    const level = Number(rawLevel) as ArticleHeading['level'];
    const attrs = [...rawAttrs.matchAll(/\s+([^\s=/>]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s<>"'=\x60]+)))?/g)];
    const idAttr = attrs.find(attr => attr[1].toLowerCase() === 'id');
    const explicitId = decodeHeadingText(idAttr?.[2] ?? idAttr?.[3] ?? idAttr?.[4] ?? '');
    const plain = inner.replace(/<[^>]+>/g, '').trim();
    return [{
      start: match.index, bodyStart: match.index + match[0].length, level, rawAttrs, idAttr, explicitId,
      text: decodeHeadingText(plain).replace(/\s+/g, ' ').trim(),
      defaultId: slugifyHeading(plain) || 'heading-' + level,
    }];
  });

  const reserved = new Set(nodes.map(node => node.explicitId).filter(Boolean));
  const used = new Set<string>();
  return nodes.map((node) => {
    const base = node.explicitId || node.defaultId;
    let id = base;
    let suffix = 2;
    while (used.has(id) || (id !== node.explicitId && reserved.has(id))) {
      id = base + '-' + suffix++;
    }
    used.add(id);
    return { ...node, id };
  });
}

export function readArticleHeadings(html: string): (ArticleHeading & { start: number; bodyStart: number })[] {
  return scanHeadings(html).map(({ id, text, level, start, bodyStart }) => ({ id, text, level, start, bodyStart }));
}

export function addArticleHeadingIds(html: string): string {
  let start = 0;
  const parts: string[] = [];
  for (const node of scanHeadings(html)) {
    if (node.id === node.explicitId) continue;
    const attrs = node.idAttr
      ? node.rawAttrs.slice(0, node.idAttr.index) + node.rawAttrs.slice(node.idAttr.index + node.idAttr[0].length)
      : node.rawAttrs;
    const id = node.id.replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;');
    parts.push(html.slice(start, node.start), '<h' + node.level + ' id="' + id + '"' + attrs + '>');
    start = node.start + 4 + node.rawAttrs.length;
  }
  parts.push(html.slice(start));
  return parts.join('');
}
