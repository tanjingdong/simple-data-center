import { countSummaryParts } from '@/lib/chronicle-filters'
import { cn } from '@/lib/shadcn'
import type { EventWithAccess } from '@/services/api-social'
import { Fragment } from 'react'

// 折叠摘要:共 N 条（档案级 3、记录级 9），等级名带各自颜色。
export default function CountSummary({
  events
}: {
  events: EventWithAccess[]
}) {
  const { total, items } = countSummaryParts(events)

  if (items.length === 0) return <>{`共 ${total} 条`}</>

  return (
    <>
      {`共 ${total} 条（`}
      {items.map((item, index) => (
        <Fragment key={item.value}>
          {index > 0 && '、'}
          <span className={cn('font-medium', item.textClass)}>
            {item.label}
          </span>
          {` ${item.count}`}
        </Fragment>
      ))}
      {'）'}
    </>
  )
}
