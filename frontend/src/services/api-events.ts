import { buildOrgFilter, buildPersonFilter } from '@/lib/event-tokens'
import {
  EMPLOYMENT_TYPE,
  Event,
  eventResponseSchema
} from '@/schemas/event-schema'
import { queryOptions } from '@tanstack/react-query'
import { pb } from './pocketbase'

// 反查某人的事件:token 子串过滤(同 person_tags~ 机制)
export function eventsOfPersonQueryOptions(personId: string) {
  return queryOptions({
    queryKey: ['persons', personId, 'events'],
    queryFn: async () => {
      const result = await pb.collection('events').getList(1, 100, {
        filter: buildPersonFilter(personId),
        sort: '-happen_at'
      })
      return result.items.map(
        (item) => eventResponseSchema.parse(item) as Event
      )
    }
  })
}

// 反查某组织的事件
export function eventsOfOrgQueryOptions(orgId: string) {
  return queryOptions({
    queryKey: ['organizations', orgId, 'events'],
    queryFn: async () => {
      const result = await pb.collection('events').getList(1, 100, {
        filter: buildOrgFilter(orgId),
        sort: '-happen_at'
      })
      return result.items.map(
        (item) => eventResponseSchema.parse(item) as Event
      )
    }
  })
}

// 组织【相关人员】口径:全部提及该组织、且含人物 token 的事件(会议/送礼等也算),
// 不按类型收窄——「相关人员」的字面语义是人际往来,不是任职记录。
// 组织半边复用 buildOrgFilter,人半边只判 token 前缀(不关心具体是谁)。
// orgId 为空时返回永不匹配的合法 filter,避免拼出 `[[o:|` 这类残缺 token 表达式。
export function buildOrgPeopleFilter(orgId: string): string {
  if (!orgId) return `id=''`
  return `${buildOrgFilter(orgId)} && summary~'[[p:'`
}

// 组织【相关人员】查询:该组织全部含人事件(倒序)
export function orgPeopleEventsQueryOptions(orgId: string) {
  return queryOptions({
    queryKey: ['organizations', orgId, 'people'],
    queryFn: async () => {
      const result = await pb.collection('events').getList(1, 100, {
        filter: buildOrgPeopleFilter(orgId),
        sort: '-happen_at'
      })
      return result.items.map(
        (item) => eventResponseSchema.parse(item) as Event
      )
    }
  })
}

// 共事派生与单位/职务并列位次派生共用的事件集:全部「任职」事件(按发生时间倒序)。
// 必须取全量:共事要扫到所有任职过同一组织的人,位次要扫到所有人的最新一条任职。
// queryKey 挂在 ['persons'] 前缀下:人员/事件任一变更后的 ['persons'] 前缀失效都会连带刷新派生结果。
// sort 必须带 -created 与 -id 兜底:同日多条事件若只按 -happen_at 排序,先后由 SQLite 扫描顺序决定,
// 派生用的「取第一条 = 最新」会随刷新抖动,「当前单位/职务」也会随机变化。
// -id 与迁移脚本 merge-positions.mjs 的 `ORDER BY happen_at DESC, created DESC, id DESC` 同口径,
// 保证「把多行岗位写进最新任职事件」和「前端读最新任职事件」指向同一条。
export function employmentEventsQueryOptions() {
  return queryOptions({
    queryKey: ['persons', 'employment-events'],
    queryFn: async () => {
      const items = await pb.collection('events').getFullList({
        filter: `type='${EMPLOYMENT_TYPE}'`,
        sort: '-happen_at,-created,-id'
      })
      return items.map((item) => eventResponseSchema.parse(item) as Event)
    },
    staleTime: 30 * 1000
  })
}

export async function createEvent(data: {
  happen_at: string
  type?: string
  summary: string
}) {
  await pb.collection('events').create(data)
}

export async function updateEvent(
  id: string,
  data: { happen_at: string; type?: string; summary: string }
) {
  await pb.collection('events').update(id, data)
}

export async function deleteEvent(id: string) {
  await pb.collection('events').delete(id)
}
