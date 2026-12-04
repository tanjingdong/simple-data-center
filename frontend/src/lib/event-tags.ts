// 事件标签的归一化与解析(纯函数,便于单测)。
// 展示/输入统一为 `#标签`;存储是不带 `#` 的字符串数组。
// 分隔符只有空白(空格 / 回车),逗号按普通字符处理(进词)。

export const TAG_MAX_LENGTH = 32

// normalizeTag:trim → 去前导 `#` → 再 trim → 截断。
export function normalizeTag(value: string): string {
  let tag = value.trim()
  while (tag.startsWith('#')) tag = tag.slice(1).trim()
  return tag.length > TAG_MAX_LENGTH ? tag.slice(0, TAG_MAX_LENGTH) : tag
}

// parseTagInput:按任意空白拆分,逐个归一,丢空,去重保序。
export function parseTagInput(text: string): string[] {
  const out: string[] = []
  for (const raw of text.split(/\s+/)) {
    const tag = normalizeTag(raw)
    if (tag && !out.includes(tag)) out.push(tag)
  }
  return out
}

// mergeTags:把 incoming 归一后并入 tags,去重保序。
export function mergeTags(tags: string[], incoming: string[]): string[] {
  const out = tags.map(normalizeTag).filter(Boolean)
  for (const raw of incoming) {
    const tag = normalizeTag(raw)
    if (tag && !out.includes(tag)) out.push(tag)
  }
  return out
}

// removeTag:按归一后的值整词移除。
export function removeTag(tags: string[], tag: string): string[] {
  const target = normalizeTag(tag)
  return tags.filter((t) => normalizeTag(t) !== target)
}

// isTagDelimiterKey:是否是「提交当前草稿」的分隔键。
// 中文输入法合成期间,空格/回车是选词键,不能当成标签分隔符,
// 否则会把拼音串直接提交成标签并吞掉选词操作。
export function isTagDelimiterKey(key: string, isComposing: boolean): boolean {
  if (isComposing || key === 'Process') return false
  return key === 'Enter' || key === ' '
}
