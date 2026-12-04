import ImportanceBadge from '@/components/chronicle/importance-badge'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { canEditAccess } from '@/lib/social-access'
import { Event } from '@/schemas/event-schema'
import { PencilIcon, Trash2Icon } from 'lucide-react'
import AccessBadge from './access-badge'
import EventSummaryText, { type EventTarget } from './event-summary-text'
import { EventTypeBadge } from './event-type-badge'

// 事件卡片:日期 + 等级/类型徽章 + summary(内联可点姓名 chip 嵌在原位) + #标签。
// 点击 chip 跳转该对象详情(人 → /social?person=<id>,组织 → /social?org=<id>——路由按实际)。
export default function EventCard({
  event,
  onEdit,
  onDelete,
  onSelectTarget
}: {
  event: Event
  onEdit?: () => void
  onDelete?: () => void
  // 点击参与方 chip 跳转到该对象详情(由 WorkbenchPage 的 handleSelect 驱动)
  onSelectTarget?: (target: EventTarget) => void
}) {
  // 事件自身权限决定卡片上的写入口:share(只读)事件不显示编辑/删除。
  const canEdit = canEditAccess(event.access)
  const tags = event.tags ?? []

  return (
    <div className='flex gap-3 py-2'>
      <span className='text-muted-foreground w-24 shrink-0 text-sm tabular-nums'>
        {event.happen_at}
      </span>
      <div className='flex-1 space-y-1'>
        <div className='flex flex-wrap items-center gap-2'>
          <ImportanceBadge value={event.importance} />
          <EventTypeBadge type={event.type ?? ''} />
          {/* 权限徽标与列表/详情同口径:own=我的、share=共享、public=公开 */}
          <AccessBadge access={event.access} />
        </div>
        <EventSummaryText
          summary={event.summary}
          onSelectTarget={onSelectTarget}
        />
        {tags.length > 0 && (
          <div className='flex flex-wrap gap-1'>
            {tags.map((tag) => (
              <Badge
                key={tag}
                variant='secondary'
                className='text-muted-foreground font-normal'>
                #{tag}
              </Badge>
            ))}
          </div>
        )}
      </div>
      {canEdit && (onEdit || onDelete) && (
        <span className='flex items-center'>
          {onEdit && (
            <Button
              variant='ghost'
              size='icon'
              aria-label='编辑'
              onClick={onEdit}>
              <PencilIcon className='size-4' />
            </Button>
          )}
          {onDelete && (
            <Button
              variant='ghost'
              size='icon'
              aria-label='删除'
              onClick={onDelete}>
              <Trash2Icon className='size-4' />
            </Button>
          )}
        </span>
      )}
    </div>
  )
}
