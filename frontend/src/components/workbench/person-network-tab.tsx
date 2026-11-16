import { parseTokens } from '@/lib/event-tokens'
import { buildColleagueGroups, buildPeerSummaries } from '@/lib/person-peers'
import { errorToast } from '@/lib/toast'
import { Event } from '@/schemas/event-schema'
import {
  deleteEvent,
  employmentEventsQueryOptions,
  eventsOfPersonQueryOptions
} from '@/services/api-events'
import {
  useMutation,
  useQuery,
  useQueryClient,
  useSuspenseQuery
} from '@tanstack/react-query'
import { ChevronDownIcon, ChevronRightIcon } from 'lucide-react'
import { useMemo, useState } from 'react'
import EventCard from './event-card'
import EventFormDialog from './event-form-dialog'

// 关系 Tab 的两块派生视图(口径见 person-peers.ts):
//  - 人脉:与本人共同出现在同一事件里的其他人,按对端聚合;
//  - 共事:与本人任职过同一组织的人,按组织分组(同组织即算共事,不看在职时间重叠)。
// 关系已不是独立集合,增删改都落在事件上:编辑走 EventFormDialog 的 event 模式。
export default function PersonNetworkTab({
  personId,
  onSelectTarget
}: {
  personId: string
  onSelectTarget?: (target: {
    type: 'persons' | 'organizations'
    id: string
  }) => void
}) {
  const { data: events } = useSuspenseQuery(
    eventsOfPersonQueryOptions(personId)
  )
  // 共事块读全体「任职」事件:buildColleagueGroups 先从含本人 token 的任职事件收集组织,
  // 再扫全体任职事件按组织分组。用非 suspense 查询,加载中只是暂不显示该块,不阻塞人脉。
  const { data: employmentEvents } = useQuery(employmentEventsQueryOptions())
  const peers = useMemo(
    () => buildPeerSummaries(events, personId),
    [events, personId]
  )
  const colleagueGroups = useMemo(
    () => buildColleagueGroups(employmentEvents ?? [], personId),
    [employmentEvents, personId]
  )
  // 当前展开的对端;同一时刻只展开一个,再点同一行收起
  const [expandedPeerId, setExpandedPeerId] = useState<string | null>(null)
  const [editingEvent, setEditingEvent] = useState<Event | null>(null)
  const queryClient = useQueryClient()

  // 该对端的全部共同事件:事件已按 -happen_at 倒序,过滤后顺序不变
  const sharedEvents = useMemo(() => {
    if (!expandedPeerId) return []
    return events.filter((event) =>
      parseTokens(event.summary).some(
        (token) => token.kind === 'p' && token.id === expandedPeerId
      )
    )
  }, [events, expandedPeerId])

  const deleteMutation = useMutation({
    mutationFn: deleteEvent,
    onSuccess: (_data, deletedEventId) => {
      // 事件是人员/组织两侧的派生来源:人脉(['persons',id,'events'])、共事块与
      // 概况/列表的单位职务并列位次(同用 ['persons','employment-events'])
      // 都在 ['persons'] 前缀下;按前缀失效一次覆盖,与 EventFormDialog 保存后的失效一致。
      queryClient.invalidateQueries({ queryKey: ['persons'] })
      // R23-①:被删事件若正是当前展开对端的最后一条共同事件,清空展开态。
      // 否则该对端从人脉里消失后 expandedPeerId 仍记着它,将来它重新出现会未经点击就自动展开。
      setExpandedPeerId((current) => {
        if (!current) return current
        const stillShared = events.some(
          (event) =>
            event.id !== deletedEventId &&
            parseTokens(event.summary).some(
              (token) => token.kind === 'p' && token.id === current
            )
        )
        return stillShared ? current : null
      })
    },
    // R23-②:删除失败要有反馈,与项目既有写法一致
    onError: (e) => errorToast('删除失败', e)
  })

  return (
    <div className='space-y-2'>
      <div className='space-y-1'>
        <h2 className='text-sm font-semibold'>人脉</h2>
        <p className='text-muted-foreground text-xs'>
          关系即与本人共同出现的事件，按对方聚合。
        </p>
      </div>
      <ul className='divide-y'>
        {peers.map((peer) => {
          const expanded = peer.personId === expandedPeerId
          return (
            <li key={peer.personId}>
              <button
                type='button'
                aria-expanded={expanded}
                className='hover:bg-muted/60 flex w-full min-w-0 items-center justify-between gap-2 rounded-sm px-1 py-2 text-left text-sm'
                onClick={() =>
                  setExpandedPeerId(expanded ? null : peer.personId)
                }>
                <span className='flex min-w-0 items-center gap-1'>
                  {expanded ? (
                    <ChevronDownIcon className='size-4 shrink-0' />
                  ) : (
                    <ChevronRightIcon className='size-4 shrink-0' />
                  )}
                  <span className='truncate font-medium'>
                    {/* R23-⑤:旧组件对空显示名有「未知」兜底 */}
                    {peer.label || '未知'}
                  </span>
                </span>
                <span className='text-muted-foreground flex shrink-0 items-center gap-2 text-xs tabular-nums'>
                  <span>{peer.lastEvent.happen_at}</span>
                  <span>共 {peer.count} 条</span>
                </span>
              </button>
              {expanded && (
                <ul className='ml-2 border-l pl-3'>
                  {sharedEvents.map((event) => (
                    <li key={event.id}>
                      <EventCard
                        event={event}
                        onEdit={() => setEditingEvent(event)}
                        onSelectTarget={onSelectTarget}
                        onDelete={() => {
                          if (
                            confirm(`确定删除 ${event.happen_at} 的事件记录?`)
                          ) {
                            deleteMutation.mutate(event.id)
                          }
                        }}
                      />
                    </li>
                  ))}
                </ul>
              )}
            </li>
          )
        })}
        {peers.length === 0 && (
          <li className='text-muted-foreground py-4 text-center text-sm'>
            暂无关系记录
          </li>
        )}
      </ul>
      {/* 共事块:空态整块隐藏(不显示空块),也不影响上面的人脉块 */}
      {colleagueGroups.length > 0 && (
        <div className='space-y-1 border-t pt-2'>
          <div className='space-y-1'>
            <h2 className='text-sm font-semibold'>共事</h2>
            <p className='text-muted-foreground text-xs'>
              共事即与本人任职过同一组织的人，按组织分组。
            </p>
          </div>
          <ul className='divide-y'>
            {colleagueGroups.map((group) => (
              <li key={group.orgId} className='space-y-1 py-2'>
                <div className='flex min-w-0 items-center justify-between gap-2'>
                  {onSelectTarget ? (
                    <button
                      type='button'
                      className='hover:bg-muted/60 min-w-0 truncate rounded-sm px-1 text-left text-sm font-medium'
                      onClick={() =>
                        onSelectTarget({
                          type: 'organizations',
                          id: group.orgId
                        })
                      }>
                      {group.orgLabel || '未知组织'}
                    </button>
                  ) : (
                    <span className='min-w-0 truncate px-1 text-sm font-medium'>
                      {group.orgLabel || '未知组织'}
                    </span>
                  )}
                  <span className='text-muted-foreground shrink-0 text-xs tabular-nums'>
                    共 {group.peers.length} 人
                  </span>
                </div>
                <ul className='flex flex-wrap gap-x-3 gap-y-1 pl-1'>
                  {group.peers.map((peer) => (
                    <li
                      key={peer.personId}
                      className='flex min-w-0 items-baseline gap-1'>
                      {onSelectTarget ? (
                        <button
                          type='button'
                          className='hover:bg-muted/60 max-w-full truncate rounded-sm px-1 text-left text-sm'
                          onClick={() =>
                            onSelectTarget({
                              type: 'persons',
                              id: peer.personId
                            })
                          }>
                          {peer.label || '未知'}
                        </button>
                      ) : (
                        <span className='max-w-full truncate px-1 text-sm'>
                          {peer.label || '未知'}
                        </span>
                      )}
                      <span className='text-muted-foreground shrink-0 text-xs tabular-nums'>
                        {peer.lastEvent.happen_at}
                      </span>
                    </li>
                  ))}
                </ul>
              </li>
            ))}
          </ul>
        </div>
      )}
      {/* 编辑共用事件弹窗:关闭时清空编辑态 */}
      <EventFormDialog
        open={editingEvent !== null}
        event={editingEvent ?? undefined}
        onOpenChange={(next) => {
          if (!next) setEditingEvent(null)
        }}
      />
    </div>
  )
}
