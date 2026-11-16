// 「并列岗位」行解析:一条任职纪要的每一行承载一组「单位 / 职务」。
// 口径见 .superpowers/sdd/2026-11-17-position-slots/task-2-brief.md:
// 存储里的多行由提及编辑器序列化为纯 \n 分隔(Task 1),逐行独立、顺序即契约。

import { splitSummary } from '@/lib/event-tokens'
import type { Event } from '@/schemas/event-schema'

export type PositionSlots = {
  units: [string, string, string]
  titles: [string, string, string]
}

// 只取前三个非空行
const SLOT_COUNT = 3

// 需要从职务文本里移除的整词。只移除「担任」这两个字,
// 绝不删单个「任」字——「主任科员」必须完整保留。
const TITLE_VERB = '担任'

function emptySlots(): PositionSlots {
  return { units: ['', '', ''], titles: ['', '', ''] }
}

// 单行 → { 单位, 职务 }。
// R6:该行**所有** p/o token 都从文本里移除(不只本人那个),职务文本不得残留 token 文本;
// 第一个 o token 的 label 作为单位。
// selfId 在 R6 口径下**不改变输出**——所有 token 都移除,本人与他人必然等价。
// 它只承载「这一行属于谁」的契约意图,真正的归属由 buildPositionIndex 用「该人的 id」完成。
function parseLine(
  line: string,
  selfId: string
): { unit: string; title: string } {
  // 契约参数:当前口径下不影响输出,显式消费以保留签名(tsconfig noUnusedParameters)
  void selfId

  let unit = ''
  let text = ''

  for (const part of splitSummary(line)) {
    if (part.kind === 'text') {
      text += part.text
      continue
    }
    // token 一律不进入职务文本:p/o 同等对待,唯一例外是第一个 o 的 label 取作单位
    if (part.token.kind === 'o' && unit === '') {
      unit = part.token.label
    }
  }

  const title = text.replaceAll(TITLE_VERB, '').trim()
  return { unit, title }
}

// 单条纪要 → 位次。selfId 的意义见 parseLine:当前口径下不影响输出,归属由调用方决定。
// 占位条件(R7):该行「单位」或「职务」任一非空就占一个位次,两者都空才跳过。
// 这条口径是迁移的硬要求:存量任职数据大量是「只有单位、没有职务文本」的行,
// 若按「职务为空即跳过」处理,迁移后多数人的当前任职会整体消失。
export function parsePositionSlots(
  summary: string,
  selfId: string
): PositionSlots {
  const slots = emptySlots()
  let slot = 0

  for (const line of summary.split('\n')) {
    if (line.trim() === '') continue
    if (slot >= SLOT_COUNT) break

    const { unit, title } = parseLine(line, selfId)
    // 单位与职务都空的行不占位次:空行 / 只有 p token 的行 / 只写了「担任」的行
    if (unit === '' && title === '') continue

    slots.units[slot] = unit
    slots.titles[slot] = title
    slot++
  }

  return slots
}

// 纪要中全部人物 token 的 id(去重保序)
function personIdsOf(summary: string): string[] {
  const seen = new Set<string>()
  const ids: string[] = []
  for (const part of splitSummary(summary)) {
    if (part.kind !== 'token' || part.token.kind !== 'p') continue
    if (seen.has(part.token.id)) continue
    seen.add(part.token.id)
    ids.push(part.token.id)
  }
  return ids
}

// 输入约定:events 已由调用方 filter 为 type='任职' 且按 happen_at 倒序。
// 遍历事件,事件里每个 p token 指向的人若尚未入索引,就用该人的 id 作为 selfId
// 解析这条 summary 并写入;同一人后续事件忽略(保持「最新任职事件」语义)。
// 一条事件里没有 p token 时不产生任何索引项。
export function buildPositionIndex(
  events: Event[]
): Map<string, PositionSlots> {
  const index = new Map<string, PositionSlots>()

  for (const event of events) {
    for (const personId of personIdsOf(event.summary)) {
      if (index.has(personId)) continue
      index.set(personId, parsePositionSlots(event.summary, personId))
    }
  }

  return index
}
