// 事件重要等级的展示映射:文案、徽章底色、时间轴色点、列表左条、文字色。
// 5 最深 → 1 最浅;0/未知值兜底为「未定级」(仅防迁移前脏数据,表单不提供该选项)。

export interface ImportanceMeta {
  value: number
  label: string
  badgeClass: string
  dotClass: string
  barClass: string
  /** 只上文字色(折叠摘要、复选列表里的等级名) */
  textClass: string
}

const IMPORTANCE_META: ImportanceMeta[] = [
  {
    value: 5,
    label: '重大历史性事件',
    badgeClass: 'border-red-200 bg-red-500/15 text-red-700',
    dotClass: 'bg-red-600',
    barClass: 'border-l-red-600',
    textClass: 'text-red-700'
  },
  {
    value: 4,
    label: '档案级事件',
    badgeClass: 'border-amber-200 bg-amber-500/15 text-amber-700',
    dotClass: 'bg-amber-500',
    barClass: 'border-l-amber-500',
    textClass: 'text-amber-700'
  },
  {
    value: 3,
    label: '阶段性事件',
    badgeClass: 'border-sky-200 bg-sky-500/15 text-sky-700',
    dotClass: 'bg-sky-500',
    barClass: 'border-l-sky-500',
    textClass: 'text-sky-700'
  },
  {
    value: 2,
    label: '记录级事件',
    badgeClass: 'border-slate-200 bg-slate-500/15 text-slate-700',
    dotClass: 'bg-slate-400',
    barClass: 'border-l-slate-400',
    textClass: 'text-slate-700'
  },
  {
    value: 1,
    label: '备忘级事件',
    badgeClass: 'border-slate-200 bg-slate-300/20 text-slate-600',
    dotClass: 'bg-slate-300',
    barClass: 'border-l-slate-300',
    textClass: 'text-slate-600'
  }
]

// 未定级:灰色虚线,只在展示层兜底。
export const unratedImportance: ImportanceMeta = {
  value: 0,
  label: '未定级',
  badgeClass: 'border-dashed border-border text-muted-foreground',
  dotClass: 'bg-muted-foreground/40',
  barClass: 'border-l-border',
  textClass: 'text-muted-foreground'
}

// importanceOptions 供表单/筛选使用,顺序 5 → 1。
export const importanceOptions: ImportanceMeta[] = IMPORTANCE_META

// importanceMeta 取一条等级的展示信息;0 与未知值返回「未定级」。
export function importanceMeta(
  value: number | null | undefined
): ImportanceMeta {
  return (
    IMPORTANCE_META.find((meta) => meta.value === value) ?? unratedImportance
  )
}
