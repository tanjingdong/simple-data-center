// 「并列岗位」六行的展示口径:概况只读六行与联系人表单「当前任职」六行共用。
// 顺序是用户确认的交错顺序:单位1、职务1、单位2、职务2、单位3、职务3
// (不是先三行单位再三行职务)。取值仍沿用 position-slots.ts 的 units[0..2] /
// titles[0..2],本文件只做「位次 → 行」的排列与交互分支,不另造派生。

import { parseTokens } from '@/lib/event-tokens'
import type { PositionSlots } from '@/lib/position-slots'
import type { Event } from '@/schemas/event-schema'

export type PositionSlotKind = 'unit' | 'title'

export type PositionRowDef = {
  label: string
  kind: PositionSlotKind
  index: 0 | 1 | 2
}

// 单一事实源:概况(sections.personal)与表单「当前任职」都从这里取顺序。
export const POSITION_ROW_DEFS: readonly PositionRowDef[] = [
  { label: '单位1', kind: 'unit', index: 0 },
  { label: '职务1', kind: 'title', index: 0 },
  { label: '单位2', kind: 'unit', index: 1 },
  { label: '职务2', kind: 'title', index: 1 },
  { label: '单位3', kind: 'unit', index: 2 },
  { label: '职务3', kind: 'title', index: 2 }
]

export type PositionRow = PositionRowDef & { value: string }

// 六行恒常返回:空位 value 为空串,由调用方决定显示「—」还是「+」。
export function positionRows(positions: PositionSlots): PositionRow[] {
  return POSITION_ROW_DEFS.map((def) => ({
    ...def,
    value: (def.kind === 'unit' ? positions.units : positions.titles)[def.index]
  }))
}

// 该人「最新任职事件」= 输入中第一条含该人 p token 的任职事件。
// 前置条件与 buildPositionIndex 相同:events 已按 happen_at DESC, created DESC, id DESC
// 排好(employmentEventsQueryOptions 的口径),因此「第一条」与该人位次来源是同一条。
export function latestEmploymentEventFor(
  events: Event[],
  personId: string
): Event | undefined {
  return events.find((event) =>
    parseTokens(event.summary).some(
      (token) => token.kind === 'p' && token.id === personId
    )
  )
}

export type PositionSlotAction =
  // 有值:打开「最新任职事件」的编辑弹窗(编辑链向同一条事件)
  | 'edit'
  // 空位 + 联系人已落库:新建一条「任职」事件(按模型它会成为最新并取代旧展示)
  | 'create'
  // 空位 + 新建联系人页面(尚无 person.id):提示先保存,不打开弹窗
  | 'unsaved'

// 有值必然来自已存在联系人的任职事件,因此 value 优先于 hasPerson。
export function resolvePositionSlotAction({
  value,
  hasPerson
}: {
  value: string
  hasPerson: boolean
}): PositionSlotAction {
  if (value !== '') return 'edit'
  return hasPerson ? 'create' : 'unsaved'
}
