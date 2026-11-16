import { Button } from '@/components/ui/button'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { buildColleagueGroups, buildPeerSummaries } from '@/lib/person-peers'
import {
  employmentEventsQueryOptions,
  eventsOfPersonQueryOptions
} from '@/services/api-events'
import { useQuery, useSuspenseQuery } from '@tanstack/react-query'

// 概况右栏「关系」框每块的预览条数,超出时切到「关系」页签查看全部
const RELATION_PREVIEW_LIMIT = 6

// 概况页「关系」框:人脉/共事两块与「关系」页签同源、同口径:
//  - 人脉:buildPeerSummaries(eventsOfPersonQueryOptions),按对方聚合(姓名 + 共 N 条 + 最近日期);
//  - 共事:buildColleagueGroups(employmentEventsQueryOptions),按组织分组(组织 + 人数 + 姓名)。
// 只读:增删改留在关系 Tab,这里只保留跳转对端/组织的只读导航。
// 两块都空 → 「暂无关系记录」;共事为空 → 整块不显示(与关系 Tab 一致)。
export default function PersonNetworkSummary({
  personId,
  onSelectTarget,
  onViewAll
}: {
  personId: string
  onSelectTarget?: (target: {
    type: 'persons' | 'organizations'
    id: string
  }) => void
  onViewAll?: () => void
}) {
  const { data: events } = useSuspenseQuery(
    eventsOfPersonQueryOptions(personId)
  )
  // 共事块读全体「任职」事件(口径见 person-peers.ts);非 suspense 查询,
  // 加载中只是暂不显示共事块,不阻塞人脉。
  const { data: employmentEvents } = useQuery(employmentEventsQueryOptions())
  const peers = buildPeerSummaries(events, personId)
  const colleagueGroups = buildColleagueGroups(employmentEvents ?? [], personId)
  const peerPreview = peers.slice(0, RELATION_PREVIEW_LIMIT)
  const colleaguePreview = colleagueGroups.slice(0, RELATION_PREVIEW_LIMIT)
  const isEmpty = peers.length === 0 && colleagueGroups.length === 0

  return (
    <Card>
      <CardHeader className='pb-2'>
        <CardTitle className='text-base'>关系</CardTitle>
      </CardHeader>
      <CardContent className='flex flex-col gap-3'>
        {isEmpty && (
          <p className='text-muted-foreground text-sm'>暂无关系记录</p>
        )}

        {peers.length > 0 && (
          <div className='space-y-1'>
            <h3 className='text-sm font-semibold'>人脉</h3>
            <ul className='divide-y'>
              {peerPreview.map((peer) => {
                const row = (
                  <>
                    <span className='min-w-0 truncate font-medium'>
                      {peer.label || '未知'}
                    </span>
                    <span className='text-muted-foreground flex shrink-0 items-center gap-2 text-xs tabular-nums'>
                      <span>{peer.lastEvent.happen_at}</span>
                      <span>共 {peer.count} 条</span>
                    </span>
                  </>
                )
                return (
                  <li key={peer.personId}>
                    {onSelectTarget ? (
                      <button
                        type='button'
                        className='hover:bg-muted/60 flex w-full min-w-0 items-baseline justify-between gap-2 rounded-sm px-1 py-2 text-left text-sm'
                        onClick={() =>
                          onSelectTarget({
                            type: 'persons',
                            id: peer.personId
                          })
                        }>
                        {row}
                      </button>
                    ) : (
                      <div className='flex min-w-0 items-baseline justify-between gap-2 px-1 py-2 text-sm'>
                        {row}
                      </div>
                    )}
                  </li>
                )
              })}
            </ul>
            {peers.length > RELATION_PREVIEW_LIMIT && onViewAll && (
              <Button
                type='button'
                variant='link'
                size='sm'
                className='h-auto self-start p-0 text-sm'
                onClick={onViewAll}>
                查看全部人脉（{peers.length}）
              </Button>
            )}
          </div>
        )}

        {/* 共事块:空态整块隐藏(不显示空块),也不影响上面的人脉块 */}
        {colleagueGroups.length > 0 && (
          <div
            className={
              peers.length > 0 ? 'space-y-1 border-t pt-2' : 'space-y-1'
            }>
            <h3 className='text-sm font-semibold'>共事</h3>
            <ul className='divide-y'>
              {colleaguePreview.map((group) => (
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
                      </li>
                    ))}
                  </ul>
                </li>
              ))}
            </ul>
            {colleagueGroups.length > RELATION_PREVIEW_LIMIT && onViewAll && (
              <Button
                type='button'
                variant='link'
                size='sm'
                className='h-auto self-start p-0 text-sm'
                onClick={onViewAll}>
                查看全部共事（{colleagueGroups.length}）
              </Button>
            )}
          </div>
        )}
      </CardContent>
    </Card>
  )
}
