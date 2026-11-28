// 列表页「单位 / 职务」列的速览文案:取第 1 组位次的单位与职务,以单个空格连接。
// 数据来源与概况页相同(lib/position-slots.ts 的 PositionSlots),但列表只速览第 1 组,
// 完整三组并列位次见详情「概况」的六行。
import type { PositionSlots } from '@/lib/position-slots'

// 与概况页一致的空值占位符(em dash)
const EMPTY_VALUE = '—'

export function positionLabel(positions?: PositionSlots): string {
  if (!positions) return EMPTY_VALUE

  const parts = [positions.units[0], positions.titles[0]]
    .map((part) => (part ?? '').trim())
    .filter(Boolean)

  // 单位、职务都空时的占位与概况页的『—』保持一致,避免整行消失被误读成「没有这个字段」
  return parts.length === 0 ? EMPTY_VALUE : parts.join(' ')
}
