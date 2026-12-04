// 事件录入的日期口径:新建事件默认今天(本地),以及「回溯日期」保存前确认。
// 抽成纯函数以便在 node 环境(无 jsdom/RTL)单测。

import { EMPLOYMENT_TYPE } from '@/schemas/event-schema'

// 本地日历的今天,格式 yyyy-MM-dd。
// 不用 toISOString():那是 UTC,东八区 00:00-07:59 会被算成前一天。
export function todayLocalDate(now: Date = new Date()): string {
  const year = now.getFullYear()
  const month = String(now.getMonth() + 1).padStart(2, '0')
  const day = String(now.getDate()).padStart(2, '0')
  return `${year}-${month}-${day}`
}

// formatLocalDate 把 ISO 时间戳(如 PocketBase 的 updated)格式化为本地 yyyy-MM-dd。
// 与 todayLocalDate 同一口径:直接 slice(0,10) 取的是 UTC 日期,
// 东八区 00:00-07:59 的编辑会被显示成前一天。
export function formatLocalDate(iso: string): string {
  if (!iso) return ''
  const date = new Date(iso)
  if (Number.isNaN(date.getTime())) return ''
  return todayLocalDate(date)
}

// 新建事件保存前是否需要二次确认:所选日期早于该人最新任职事件的日期时,
// 新事件不会成为「最新」,概况六项不会变化——必须让用户明确知道再决定。
// latestDate 缺失(首条任职/尚未加载)或 date 为空(schema 会拦截)时不确认。
// 两者都是 yyyy-MM-dd,可直接按字符串比较先后。
export function shouldConfirmBackdate(
  date: string,
  latestDate?: string
): boolean {
  if (!date || !latestDate) return false
  return date < latestDate
}

export function backdateConfirmMessage(latestDate: string): string {
  return `该日期早于当前最新任职事件（${latestDate}），保存后概况不会有变化，仍要保存吗？`
}

// 是否为「任职」类型(trim 后精确匹配)。回溯确认的文案只讲任职概况,
// 「送礼」「电话」等类型即使日期回溯也不该弹这个确认。
export function isEmploymentType(type: string): boolean {
  return type.trim() === EMPLOYMENT_TYPE
}

// 保存前的最终判定(返回 null 表示直接保存)。
// 编辑模式不提示:改一条既有事件的日期不会额外建出「最新」事件;
// 非「任职」类型不提示:回溯不影响概况的单位/职务六项;
// 只有新建的任职事件早于该人最新任职事件时才需要确认。
export function eventBackdateConfirm({
  isEditing,
  type,
  date,
  latestDate
}: {
  isEditing: boolean
  type: string
  date: string
  latestDate?: string
}): string | null {
  if (isEditing || !latestDate) return null
  if (!isEmploymentType(type)) return null
  return shouldConfirmBackdate(date, latestDate)
    ? backdateConfirmMessage(latestDate)
    : null
}
