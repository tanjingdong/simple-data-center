import { Button } from '@/components/ui/button'
import { latestEmploymentEventFor } from '@/lib/position-rows'
import { Event } from '@/schemas/event-schema'
import {
  deleteEvent,
  employmentEventsQueryOptions,
  eventsOfPersonQueryOptions
} from '@/services/api-events'
import { personDetailQueryOptions } from '@/services/api-persons'
import {
  useMutation,
  useQuery,
  useQueryClient,
  useSuspenseQuery
} from '@tanstack/react-query'
import { PlusIcon } from 'lucide-react'
import { useMemo, useState } from 'react'
import EventCard from './event-card'
import EventFormDialog from './event-form-dialog'

// 人员事件时间线:用 EventCard 渲染(内联参与方 chip);新增时 prefill 当前人 token。
export default function PersonEventsTab({
  personId,
  onSelectTarget
}: {
  personId: string
  onSelectTarget?: (target: {
    type: 'persons' | 'organizations'
    id: string
  }) => void
}) {
  const { data: person } = useSuspenseQuery(personDetailQueryOptions(personId))
  const { data: events } = useSuspenseQuery(
    eventsOfPersonQueryOptions(personId)
  )
  // 通用「新增」弹窗的回溯守卫:该人最新任职事件日期(与概况/当前任职同源取法)。
  // 非 suspense:时间线本身不依赖任职事件,缓存通常已由详情页/概况预热。
  const { data: employmentEvents } = useQuery(employmentEventsQueryOptions())
  const latestEmploymentEvent = useMemo(
    () => latestEmploymentEventFor(employmentEvents ?? [], personId),
    [employmentEvents, personId]
  )
  const [open, setOpen] = useState(false)
  const [editingEvent, setEditingEvent] = useState<Event | null>(null)
  const queryClient = useQueryClient()

  const deleteMutation = useMutation({
    mutationFn: deleteEvent,
    onSuccess: () => {
      // 按 ['persons'] 前缀一次失效:除本条人员事件时间线(['persons',id,'events'])外,
      // 还覆盖概况/列表的单位职务并列位次与共事块共用的
      // ['persons','employment-events'],以及检索召回(['persons','event-mentions',...])
      // 等派生查询。它们各自带 30s staleTime,逐个列举易漏,前缀失效与
      // EventFormDialog 保存后、person-network-tab 删除后保持一致。
      queryClient.invalidateQueries({ queryKey: ['persons'] })
    }
  })

  const personLabel = `${person.last_name}${person.first_name}`

  return (
    <div className='space-y-2'>
      <div className='flex items-center justify-between'>
        <h2 className='text-sm font-semibold'>事件时间线</h2>
        <Button size='sm' onClick={() => setOpen(true)}>
          <PlusIcon className='size-4' /> 新增
        </Button>
      </div>
      <ul className='divide-y'>
        {events.map((event) => (
          <li key={event.id}>
            <EventCard
              event={event}
              onEdit={() => setEditingEvent(event)}
              onSelectTarget={onSelectTarget}
              onDelete={() => {
                if (confirm(`确定删除 ${event.happen_at} 的事件记录?`)) {
                  deleteMutation.mutate(event.id)
                }
              }}
            />
          </li>
        ))}
        {events.length === 0 && (
          <li className='text-muted-foreground py-4 text-center text-sm'>
            暂无事件记录
          </li>
        )}
      </ul>
      <EventFormDialog
        open={open || editingEvent !== null}
        prefill={{ kind: 'p', id: personId, label: personLabel }}
        event={editingEvent ?? undefined}
        backdateGuardDate={latestEmploymentEvent?.happen_at}
        onOpenChange={(next) => {
          setOpen(next)
          if (!next) setEditingEvent(null)
        }}
      />
    </div>
  )
}
