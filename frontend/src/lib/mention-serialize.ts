import {
  formatToken,
  splitSummary,
  type ParticipantKind
} from '@/lib/event-tokens'

// MentionEditor 的序列化/反序列化纯函数(无 React/Tiptap 依赖,可单测)。
// token 格式 [[p:id|名]] / [[o:id|名]] 与 event-tokens 对称。

// 把 value(token 文本)解析为编辑器初始 HTML:文本段 + mention span。
// span 属性顺序无所谓——htmlToTokenText 解析时属性顺序无关。
// 与 event-tokens 的 splitSummary 对称。
//
// 换行:按 \n 切段,每段渲染为独立 <p>(空串仍得单个空 <p>,保持既有行为)。
// 注意连续 \n 会形成空段落,序列化回来时按 htmlToTokenText 的规则折叠为一个 \n,
// 故「多行 token 文本」在 build→htmlToTokenText 往返下是稳定的。
export function buildInitialContent(value: string): string {
  return value
    .split('\n')
    .map((line) => {
      const html = splitSummary(line)
        .map((p) =>
          p.kind === 'text'
            ? escapeHtml(p.text)
            : `<span data-type="mention" data-kind="${p.token.kind}" data-id="${p.token.id}" data-label="${escapeHtml(p.token.label)}">@${escapeHtml(p.token.label)}</span>`
        )
        .join('')
      return `<p>${html}</p>`
    })
    .join('')
}

// mention span 整体匹配(属性顺序无关;Tiptap v3 实测 data-kind 排在最后,
// 见 mention-serialize.test.ts 的真实输出 fixture)。
const MENTION_SPAN_RE = /<span[^>]*data-type="mention"[^>]*>[\s\S]*?<\/span>/g

// 段落/硬换行边界 → \n:段落结束 </p> 与 <br>/<br/>/<br /> 都算一个换行。
// 必须在此处(剥标签前)替换,否则段落边界信息会随标签一起丢失。
const BLOCK_BREAK_RE = /<\/p\s*>|<br\s*\/?>/gi

// HTML → token 文本:mention span 转 [[kind:id|label]],其余剥标签留文本。
// 段落边界保留为 \n,随后折叠连续换行、裁掉首尾换行(空段落不占位)。
// 属性顺序无关:先整段匹配 span,再在其内部用独立正则逐个取 data-kind/data-id/data-label。
// 与 event-tokens 的 formatToken / splitSummary 对称。
export function htmlToTokenText(html: string): string {
  const withTokens = html.replace(MENTION_SPAN_RE, (span) => {
    const kind = /data-kind="(p|o)"/.exec(span)?.[1]
    const id = /data-id="([a-z0-9]{15})"/.exec(span)?.[1]
    const label = /data-label="([^"]*)"/.exec(span)?.[1]
    if (kind && id && label) {
      return formatToken(kind as ParticipantKind, id, unescapeHtml(label))
    }
    return '' // 残缺 mention span,丢弃
  })
  const text = unescapeHtml(
    withTokens.replace(BLOCK_BREAK_RE, '\n').replace(/<[^>]+>/g, '')
  )
  return text
    .replace(/\n{2,}/g, '\n')
    .replace(/^\n+/, '')
    .replace(/\n+$/, '')
}

export function escapeHtml(s: string): string {
  return s
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
}

export function unescapeHtml(s: string): string {
  return s
    .replace(/&quot;/g, '"')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&amp;/g, '&')
}
