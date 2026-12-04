import { queryOptions } from '@tanstack/react-query'
import {
  createEvent as createEventRecord,
  deleteEvent as deleteEventRecord,
  fetchEmploymentEvents,
  fetchEventsByOrg,
  fetchEventsByPerson,
  searchEvents,
  updateEvent as updateEventRecord,
  type EventWithAccess,
  type EventWriteFields,
  type Paginated
} from './api-social'

// 事件查询统一走 /api/social 的分页事件接口(服务端已按可见性过滤、按
// happen_at 倒序):这里负责按 totalPages 翻完全部页,再按需做客户端过滤。
// 组织只剩少量事件时也要翻页,不能只取第一页——「相关人员」与组织事件列表
// 都是全量语义,静默丢页会让更早的往来记录消失。
async function fetchAllEventPages(
  fetchPage: (page?: number) => Promise<Paginated<EventWithAccess>>
): Promise<EventWithAccess[]> {
  const first = await fetchPage()
  const items = [...first.items]
  for (let page = 2; page <= first.totalPages; page += 1) {
    const next = await fetchPage(page)
    items.push(...next.items)
  }
  return items
}

// 反查某人的事件:服务端按 summary 中的 p token 过滤。
// queryKey 保留 ['persons', personId, 'events']:组件里既有的
// invalidateQueries({queryKey: ['persons']}) 前缀失效继续覆盖本查询。
// id 为空时直接返回空:接口把空查询参数当作「不过滤」,放行会误拉全部可见事件。
export function eventsOfPersonQueryOptions(personId: string) {
  return queryOptions({
    queryKey: ['persons', personId, 'events'],
    queryFn: async () => {
      if (!personId) return []
      return fetchAllEventPages((page) => fetchEventsByPerson(personId, page))
    }
  })
}

// 反查某组织的事件:服务端按 summary 中的 o token 过滤。
// id 为空时同样返回空,理由同 eventsOfPersonQueryOptions。
export function eventsOfOrgQueryOptions(orgId: string) {
  return queryOptions({
    queryKey: ['organizations', orgId, 'events'],
    queryFn: async () => {
      if (!orgId) return []
      return fetchAllEventPages((page) => fetchEventsByOrg(orgId, page))
    }
  })
}

// 组织【相关人员】口径:全部提及该组织、且含人物 token 的事件(会议/送礼等也算),
// 不按类型收窄——「相关人员」的字面语义是人际往来,不是任职记录。
// 组织半边交给服务端按 o token 召回;人半边只在客户端判定 summary 是否含 `[[p:`
// (不关心具体是谁),因此先翻完该组织的全部事件页再过滤。
// id 为空时返回空:放行空 orgId 会先拉回全部可见事件,再被 `[[p:` 过滤成近似全量。
export function orgPeopleEventsQueryOptions(orgId: string) {
  return queryOptions({
    queryKey: ['organizations', orgId, 'people'],
    queryFn: async () => {
      if (!orgId) return []
      const events = await fetchAllEventPages((page) =>
        fetchEventsByOrg(orgId, page)
      )
      return events.filter((event) => event.summary.includes('[[p:'))
    }
  })
}

// 共事派生与单位/职务并列位次派生共用的事件集:全部「任职」事件(按发生时间倒序)。
// 必须取全量:共事要扫到所有任职过同一组织的人,位次要扫到所有人的最新一条任职;
// 翻页逻辑收敛在 api-social.fetchEmploymentEvents 内。
// queryKey 挂在 ['persons'] 前缀下:人员/事件任一变更后的 ['persons'] 前缀失效都会连带刷新派生结果。
// 服务端排序为 -happen_at,-created,-id,与迁移脚本 merge-positions.mjs 的
// `ORDER BY happen_at DESC, created DESC, id DESC` 同口径,保证「取第一条 = 最新」稳定。
export function employmentEventsQueryOptions() {
  return queryOptions({
    queryKey: ['persons', 'employment-events'],
    queryFn: fetchEmploymentEvents,
    staleTime: 5 * 60 * 1000
  })
}

// 大事纪:当前用户可见的全部事件(searchEvents 的 q 为空时退化为全量列表)。
// 翻页统一交给 fetchAllEventPages,页面只做客户端筛选/分组。
export async function fetchAllVisibleEvents(): Promise<EventWithAccess[]> {
  return fetchAllEventPages((page) => searchEvents('', page ?? 1))
}

export function chronicleEventsQueryOptions() {
  return queryOptions({
    queryKey: ['chronicle', 'events'],
    queryFn: fetchAllVisibleEvents
  })
}

// 事件写操作统一委托 api-social;签名保持与既有调用点一致。
// 表单已带 visibility(默认 private),写入体需要显式携带,故沿用 api-social 的写入类型。
export async function createEvent(data: EventWriteFields) {
  await createEventRecord(data)
}

export async function updateEvent(id: string, data: Partial<EventWriteFields>) {
  await updateEventRecord(id, data)
}

export async function deleteEvent(id: string) {
  await deleteEventRecord(id)
}
