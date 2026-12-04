import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import AccessBadge from '@/components/workbench/access-badge'
import EventSummaryText, {
  type EventTarget
} from '@/components/workbench/event-summary-text'
import { EventTypeBadge } from '@/components/workbench/event-type-badge'
import { formatLocalDate } from '@/lib/event-date'
import { importanceMeta } from '@/lib/importance'
import { cn } from '@/lib/shadcn'
import { canEditAccess } from '@/lib/social-access'
import type { EventWithAccess } from '@/services/api-social'
import { PencilIcon, Trash2Icon } from 'lucide-react'
import ImportanceBadge from './importance-badge'

// 大事纪列表行:日期 | 等级 | 类型 | 纪要 | #标签 | 记录人 | 最后更新 | 访问徽标。
export default function ChronicleRow({
  event,
  onEdit,
  onDelete,
  onSelectTarget
}: {
  event: EventWithAccess
  onEdit(): void
  onDelete(): void
  onSelectTarget?(target: EventTarget): void
}) {
  const canEdit = canEditAccess(event.access)
  const tags = event.tags ?? []
  const updatedDate = formatLocalDate(event.updated ?? '')

  return (
    <div
      className={cn(
        'flex gap-3 border-l-2 py-3 pl-3',
        importanceMeta(event.importance).barClass
      )}>
      <span className='text-muted-foreground w-20 shrink-0 text-sm tabular-nums'>
        {event.happen_at}
      </span>
      <div className='flex-1 space-y-1'>
        <div className='flex flex-wrap items-center gap-2'>
          <ImportanceBadge value={event.importance} />
          <EventTypeBadge type={event.type ?? ''} />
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
        <div className='text-muted-foreground flex flex-wrap gap-x-3 text-xs'>
          <span>记录人:{event.ownerName || '—'}</span>
          <span>
            最后更新:{event.updatedByName || '—'} · {updatedDate || '—'}
          </span>
        </div>
      </div>
      {canEdit && (
        <span className='flex items-start'>
          <Button
            variant='ghost'
            size='icon'
            aria-label='编辑'
            onClick={onEdit}>
            <PencilIcon className='size-4' />
          </Button>
          <Button
            variant='ghost'
            size='icon'
            aria-label='删除'
            onClick={onDelete}>
            <Trash2Icon className='size-4' />
          </Button>
        </span>
      )}
    </div>
  )
}
