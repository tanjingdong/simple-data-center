import { splitSummary, type EventToken } from '@/lib/event-tokens'
import {
  emptyOrganizationFilters,
  organizationsQueryOptions
} from '@/services/api-organizations'
import { emptyPersonFilters, personsQueryOptions } from '@/services/api-persons'
import { useSuspenseQuery } from '@tanstack/react-query'

export type EventTarget = { type: 'persons' | 'organizations'; id: string }

// 事件纪要渲染:token([[p:id|名]]/[[o:id|名]])→ 内联可点姓名 chip,其余原样文本。
// 人名/组织名走全量缓存(react-query 去重,一次网络请求),token 内的缓存名兜底。
export default function EventSummaryText({
  summary,
  onSelectTarget
}: {
  summary: string
  onSelectTarget?: (target: EventTarget) => void
}) {
  const { data: persons } = useSuspenseQuery(
    personsQueryOptions(emptyPersonFilters)
  )
  const { data: orgs } = useSuspenseQuery(
    organizationsQueryOptions(emptyOrganizationFilters)
  )

  const personName = (id: string) => {
    const person = persons.find((x) => x.id === id)
    return person ? `${person.last_name}${person.first_name}` : ''
  }
  const orgName = (id: string) => orgs.find((o) => o.id === id)?.name ?? ''

  const parts = splitSummary(summary)

  return (
    <p className='text-sm leading-relaxed whitespace-pre-line'>
      {parts.map((part, i) =>
        part.kind === 'text' ? (
          <span key={i}>{part.text}</span>
        ) : (
          <TokenChip
            key={i}
            token={part.token}
            resolve={part.token.kind === 'p' ? personName : orgName}
            onSelectTarget={onSelectTarget}
          />
        )
      )}
    </p>
  )
}

// token chip:对象存在用最新名,否则用 token 内缓存名(优雅降级)。
function TokenChip({
  token,
  resolve,
  onSelectTarget
}: {
  token: EventToken
  resolve: (id: string) => string
  onSelectTarget?: (target: EventTarget) => void
}) {
  const name = resolve(token.id) || token.label || '已删除联系人'
  return (
    <span
      role='button'
      className='bg-muted text-foreground mx-0.5 inline-flex cursor-pointer items-center rounded px-1 align-baseline text-sm hover:underline'
      onClick={(e) => {
        // chip 可能嵌在整行可点击的容器里(大事纪时间轴):阻止冒泡,避免顺带打开编辑。
        e.stopPropagation()
        onSelectTarget?.({
          type: token.kind === 'p' ? 'persons' : 'organizations',
          id: token.id
        })
      }}>
      {name}
    </span>
  )
}
