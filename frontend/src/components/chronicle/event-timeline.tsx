import { Badge } from '@/components/ui/badge'
import EventSummaryText, {
  type EventTarget
} from '@/components/workbench/event-summary-text'
import { EventTypeBadge } from '@/components/workbench/event-type-badge'
import {
  type ChronicleYearGroup,
  recentMonthKeys
} from '@/lib/chronicle-filters'
import { importanceMeta } from '@/lib/importance'
import { cn } from '@/lib/shadcn'
import { canEditAccess } from '@/lib/social-access'
import type { EventWithAccess } from '@/services/api-social'
import { ChevronRightIcon } from 'lucide-react'
import { useState } from 'react'
import CountSummary from './count-summary'

interface ExpandedState {
  years: Set<string>
  months: Set<string>
}

// 时间轴:发丝中轴 + 年/月两级可折叠锚点 + 等级色点。
// 默认只展开最近 2 个月的细节,其余收起;折叠状态只保存在组件会话内,不做持久化。
export default function EventTimeline({
  groups,
  onEdit,
  onDelete,
  onSelectTarget
}: {
  groups: ChronicleYearGroup[]
  onEdit(event: EventWithAccess): void
  onDelete(event: EventWithAccess): void
  onSelectTarget?(target: EventTarget): void
}) {
  const [expanded, setExpanded] = useState<ExpandedState>(() => {
    // 默认展开当前月与上个月;与库里有没有事件无关。
    const months = recentMonthKeys()
    return {
      months: new Set(months),
      years: new Set(months.map((month) => month.slice(0, 4)))
    }
  })

  const toggleYear = (year: string) =>
    setExpanded((prev) => {
      const years = new Set(prev.years)
      if (years.has(year)) {
        years.delete(year)
      } else {
        years.add(year)
      }
      return { ...prev, years }
    })

  const toggleMonth = (month: string) =>
    setExpanded((prev) => {
      const months = new Set(prev.months)
      if (months.has(month)) {
        months.delete(month)
      } else {
        months.add(month)
      }
      return { ...prev, months }
    })

  return (
    <div className='mx-auto w-full max-w-[760px]'>
      {groups.map((group) => {
        const yearExpanded = expanded.years.has(group.year)
        const months = groupByMonth(group.items)

        return (
          <section key={group.year} aria-label={group.label}>
            <button
              aria-expanded={yearExpanded}
              className='bg-background/80 sticky top-0 z-10 flex w-full items-baseline gap-2 py-3 text-left backdrop-blur'
              type='button'
              onClick={() => toggleYear(group.year)}>
              <ChevronRightIcon
                className={cn(
                  'text-muted-foreground size-4 shrink-0 self-center transition-transform',
                  yearExpanded && 'rotate-90'
                )}
              />
              <span className='text-4xl font-semibold tracking-tight tabular-nums'>
                {group.label}
              </span>
              <span className='text-muted-foreground text-xs'>
                {yearExpanded ? (
                  `共 ${group.items.length} 条`
                ) : (
                  <CountSummary events={group.items} />
                )}
              </span>
            </button>

            {yearExpanded && (
              <div className='border-border relative mt-2 border-l pl-8'>
                {months.map(([month, items]) => {
                  const monthExpanded = expanded.months.has(month)
                  return (
                    <div key={month} className='pb-8'>
                      <button
                        aria-expanded={monthExpanded}
                        className='mb-3 flex w-full items-center gap-2 text-left'
                        type='button'
                        onClick={() => toggleMonth(month)}>
                        <ChevronRightIcon
                          className={cn(
                            'text-muted-foreground size-4 shrink-0 transition-transform',
                            monthExpanded && 'rotate-90'
                          )}
                        />
                        <span className='text-lg font-medium'>
                          {Number(month.slice(5, 7))} 月
                        </span>
                        <span className='text-muted-foreground text-xs'>
                          {monthExpanded ? (
                            `共 ${items.length} 条`
                          ) : (
                            <CountSummary events={items} />
                          )}
                        </span>
                      </button>
                      {monthExpanded && (
                        <TimelineItems
                          items={items}
                          onDelete={onDelete}
                          onEdit={onEdit}
                          onSelectTarget={onSelectTarget}
                        />
                      )}
                    </div>
                  )
                })}
              </div>
            )}
          </section>
        )
      })}
    </div>
  )
}

function TimelineItems({
  items,
  onEdit,
  onDelete,
  onSelectTarget
}: {
  items: EventWithAccess[]
  onEdit(event: EventWithAccess): void
  onDelete(event: EventWithAccess): void
  onSelectTarget?(target: EventTarget): void
}) {
  return (
    <ul className='space-y-5'>
      {items.map((event) => {
        const meta = importanceMeta(event.importance)
        const canEdit = canEditAccess(event.access)
        return (
          <li key={event.id} className='relative'>
            <span
              aria-hidden
              className={cn(
                'ring-background absolute top-2 -left-[36px] size-2 rounded-full ring-4',
                meta.dotClass
              )}
            />
            <div className='flex flex-wrap items-center gap-2'>
              <span className='text-muted-foreground text-xs tabular-nums'>
                {event.happen_at.slice(8)} 日
              </span>
              <EventTypeBadge type={event.type ?? ''} />
              <span className='text-muted-foreground text-[11px]'>
                {event.ownerName || '—'}
              </span>
            </div>
            <div
              className={cn(
                '-mx-2 mt-1 rounded-md px-2 py-1 transition-colors',
                canEdit &&
                  'hover:bg-muted/40 focus:bg-muted/40 cursor-pointer focus:outline-hidden'
              )}
              role={canEdit ? 'button' : undefined}
              tabIndex={canEdit ? 0 : undefined}
              onClick={() => canEdit && onEdit(event)}
              onContextMenu={(e) => {
                if (!canEdit) return
                e.preventDefault()
                if (confirm('删除这条事件记录?')) onDelete(event)
              }}
              onKeyDown={(e) => {
                if (canEdit && (e.key === 'Enter' || e.key === ' ')) {
                  e.preventDefault()
                  onEdit(event)
                }
              }}>
              <EventSummaryText
                summary={event.summary}
                onSelectTarget={onSelectTarget}
              />
              {(event.tags ?? []).length > 0 && (
                <div className='mt-1 flex flex-wrap gap-1'>
                  {(event.tags ?? []).map((tag) => (
                    <Badge
                      key={tag}
                      className='text-muted-foreground font-normal'
                      variant='secondary'>
                      #{tag}
                    </Badge>
                  ))}
                </div>
              )}
            </div>
          </li>
        )
      })}
    </ul>
  )
}

function groupByMonth(
  events: EventWithAccess[]
): [string, EventWithAccess[]][] {
  const byMonth = new Map<string, EventWithAccess[]>()
  for (const event of events) {
    const month = event.happen_at.slice(0, 7)
    const list = byMonth.get(month)
    if (list) {
      list.push(event)
    } else {
      byMonth.set(month, [event])
    }
  }
  return [...byMonth.entries()]
}
