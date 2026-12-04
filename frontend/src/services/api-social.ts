import { queryClient } from '@/lib/query-client'
import {
  eventResponseSchema,
  type Event,
  type EventFormFields
} from '@/schemas/event-schema'
import {
  organizationResponseSchema,
  type Organization,
  type OrganizationFormFields
} from '@/schemas/organization-schema'
import {
  personResponseSchema,
  type Person,
  type PersonFormFields
} from '@/schemas/person-schema'
import { pb } from './pocketbase'

// ---- 类型 ----

// 当前用户对一条记录的访问级别(服务端 accessOfRecord 的序列化结果):
// own = 所有者/超管(可编辑),share = 共享可见(只读),public = 公开(可编辑)。
export type Access = 'own' | 'share' | 'public'

// 记录的可见性:private 仅所有者,share 登录可见,public 公开。
export type Visibility = 'private' | 'share' | 'public'

// /api/social 返回的记录 = 既有记录字段 + 权限/审计字段。
export type PersonWithAccess = Person & {
  owner: string
  visibility: Visibility
  access: Access
  ownerName: string
}

export type OrganizationWithAccess = Organization & {
  owner: string
  visibility: Visibility
  access: Access
  ownerName: string
}

export type EventWithAccess = Event & {
  owner: string
  visibility: Visibility
  access: Access
  ownerName: string
  importance: number
  tags: string[]
  updated_by: string
  updatedByName: string
}

// 事件列表/搜索接口的统一分页响应。
export type Paginated<T> = {
  items: T[]
  page: number
  perPage: number
  totalItems: number
  totalPages: number
}

export type MergeKind = 'persons' | 'organizations'
export type MergeRule = 'same' | 'pick-a' | 'pick-b' | 'concat' | 'tag'

export type MergeFieldRow = {
  key: string
  a: string
  b: string
  result: string
  rule: MergeRule
}

// 两个合并接口共用的请求体;fields 是 A 侧(正在编辑的表单)当前值。
export type MergeInput = {
  kind: MergeKind
  editingId: string
  otherId: string
  fields: Record<string, unknown>
}

// POST /api/social/merge/preview 的响应(含保留者的结果归属)。
export type MergePreview = {
  kind: MergeKind
  survivorId: string
  survivorIsEditing: boolean
  deletedId: string
  survivorCreated: string
  deletedCreated: string
  survivorOwner: string
  // 保留者 owner 的显示名(后端解析;owner 为空/用户已删除时为空串)。
  survivorOwnerName: string
  survivorVisibility: Visibility
  fields: MergeFieldRow[]
}

// ---- 查询键 ----
// 人员/组织全量缓存 + 事件按人/组织/type/搜索懒加载,统一挂在 ['social', ...] 前缀下。
export const socialKeys = {
  persons: ['social', 'persons'] as const,
  organizations: ['social', 'organizations'] as const,
  eventsByPerson: (id: string) => ['social', 'events', 'person', id] as const,
  eventsByOrg: (id: string) => ['social', 'events', 'org', id] as const,
  eventsEmployment: ['social', 'events', 'employment'] as const,
  eventsSearch: (q: string) => ['social', 'events', 'search', q] as const
}

// ---- 路径与查询串 ----

const personsPath = '/api/social/persons'
const organizationsPath = '/api/social/organizations'
const eventsPath = '/api/social/events'

type QueryValue = string | number | undefined

// 统一用 URLSearchParams 拼查询串:undefined 跳过,其余原样序列化;
// 无参数时返回空串,避免出现尾随的 '?'。
function toQueryString(params: Record<string, QueryValue>): string {
  const search = new URLSearchParams()
  for (const [key, value] of Object.entries(params)) {
    if (value === undefined) continue
    search.set(key, String(value))
  }
  const query = search.toString()
  return query ? `?${query}` : ''
}

// ---- 响应解析 ----

type ItemsPayload = { items?: unknown[] }

type EventPagePayload = {
  items?: unknown[]
  page?: number
  perPage?: number
  totalItems?: number
  totalPages?: number
}

function parsePersons(payload: ItemsPayload): PersonWithAccess[] {
  return (payload.items ?? []).map(
    (item) => personResponseSchema.parse(item) as PersonWithAccess
  )
}

function parseOrganizations(payload: ItemsPayload): OrganizationWithAccess[] {
  return (payload.items ?? []).map(
    (item) => organizationResponseSchema.parse(item) as OrganizationWithAccess
  )
}

function parseEvent(item: unknown): EventWithAccess {
  return eventResponseSchema.parse(item) as EventWithAccess
}

function parseEventPage(payload: EventPagePayload): Paginated<EventWithAccess> {
  return {
    items: (payload.items ?? []).map(parseEvent),
    page: payload.page ?? 1,
    perPage: payload.perPage ?? 0,
    totalItems: payload.totalItems ?? 0,
    totalPages: payload.totalPages ?? 0
  }
}

// 事件分页统一每页 200 条(服务端上限,见 backend social_events.go parsePage)。
// 任职/人脉派生会翻完全部页:默认 50 会让同类查询的请求数翻两倍以上。
const EVENT_PAGE_SIZE = 200

async function fetchEventPage(
  path: string
): Promise<Paginated<EventWithAccess>> {
  const payload = await pb.send<EventPagePayload>(path, { method: 'GET' })
  return parseEventPage(payload)
}

// ---- 人员 ----

// 当前用户可见的全部联系人(服务端 visibility 过滤)。
export async function fetchPersons(): Promise<PersonWithAccess[]> {
  const payload = await pb.send<ItemsPayload>(personsPath, { method: 'GET' })
  return parsePersons(payload)
}

export async function fetchPerson(id: string): Promise<PersonWithAccess> {
  const record = await pb.send<unknown>(
    `${personsPath}/${encodeURIComponent(id)}`,
    { method: 'GET' }
  )
  return personResponseSchema.parse(record) as PersonWithAccess
}

export async function createPerson(
  data: PersonFormFields
): Promise<PersonWithAccess> {
  const record = await pb.send<unknown>(personsPath, {
    method: 'POST',
    body: data
  })
  return personResponseSchema.parse(record) as PersonWithAccess
}

export async function updatePerson(
  id: string,
  data: Partial<PersonFormFields>
): Promise<PersonWithAccess> {
  const record = await pb.send<unknown>(
    `${personsPath}/${encodeURIComponent(id)}`,
    { method: 'PATCH', body: data }
  )
  return personResponseSchema.parse(record) as PersonWithAccess
}

export async function deletePerson(id: string): Promise<void> {
  await pb.send<void>(`${personsPath}/${encodeURIComponent(id)}`, {
    method: 'DELETE'
  })
}

// ---- 组织 ----

// 当前用户可见的全部组织(服务端 visibility 过滤)。
export async function fetchOrganizations(): Promise<OrganizationWithAccess[]> {
  const payload = await pb.send<ItemsPayload>(organizationsPath, {
    method: 'GET'
  })
  return parseOrganizations(payload)
}

export async function fetchOrganization(
  id: string
): Promise<OrganizationWithAccess> {
  const record = await pb.send<unknown>(
    `${organizationsPath}/${encodeURIComponent(id)}`,
    { method: 'GET' }
  )
  return organizationResponseSchema.parse(record) as OrganizationWithAccess
}

export async function createOrganization(
  data: OrganizationFormFields
): Promise<OrganizationWithAccess> {
  const record = await pb.send<unknown>(organizationsPath, {
    method: 'POST',
    body: data
  })
  return organizationResponseSchema.parse(record) as OrganizationWithAccess
}

export async function updateOrganization(
  id: string,
  data: Partial<OrganizationFormFields>
): Promise<OrganizationWithAccess> {
  const record = await pb.send<unknown>(
    `${organizationsPath}/${encodeURIComponent(id)}`,
    { method: 'PATCH', body: data }
  )
  return organizationResponseSchema.parse(record) as OrganizationWithAccess
}

export async function deleteOrganization(id: string): Promise<void> {
  await pb.send<void>(`${organizationsPath}/${encodeURIComponent(id)}`, {
    method: 'DELETE'
  })
}

// ---- 事件 ----

// 按人反查事件(服务端按 summary 里的 p token 过滤),分页返回。
export function fetchEventsByPerson(
  id: string,
  page?: number
): Promise<Paginated<EventWithAccess>> {
  return fetchEventPage(
    `${eventsPath}${toQueryString({ person: id, page, perPage: EVENT_PAGE_SIZE })}`
  )
}

// 按组织反查事件(服务端按 summary 里的 o token 过滤),分页返回。
export function fetchEventsByOrg(
  id: string,
  page?: number
): Promise<Paginated<EventWithAccess>> {
  return fetchEventPage(
    `${eventsPath}${toQueryString({ org: id, page, perPage: EVENT_PAGE_SIZE })}`
  )
}

// 全部任职事件(服务端 type=employment 过滤),返回全部页的 items。
// 单位/职务位次与共事派生都需要全量事件,只取第一页会静默丢掉更早的任职记录,
// 因此按 totalPages 逐页取回并拼接(签名保持不变)。
export async function fetchEmploymentEvents(): Promise<EventWithAccess[]> {
  const first = await fetchEventPage(
    `${eventsPath}${toQueryString({
      type: 'employment',
      perPage: EVENT_PAGE_SIZE
    })}`
  )
  const items = [...first.items]
  for (let page = 2; page <= first.totalPages; page += 1) {
    const next = await fetchEventPage(
      `${eventsPath}${toQueryString({
        type: 'employment',
        page,
        perPage: EVENT_PAGE_SIZE
      })}`
    )
    items.push(...next.items)
  }
  return items
}

// 事件纪要搜索(服务端按 summary 模糊匹配),分页返回。
export function searchEvents(
  q: string,
  page?: number
): Promise<Paginated<EventWithAccess>> {
  return fetchEventPage(
    `${eventsPath}/search${toQueryString({ q, page, perPage: EVENT_PAGE_SIZE })}`
  )
}

export async function fetchEvent(id: string): Promise<EventWithAccess> {
  const record = await pb.send<unknown>(
    `${eventsPath}/${encodeURIComponent(id)}`,
    { method: 'GET' }
  )
  return eventResponseSchema.parse(record) as EventWithAccess
}

// 事件写入字段:type 允许省略(与表单默认值/旧调用签名一致,后端按空串落库)。
export type EventWriteFields = Omit<EventFormFields, 'type'> & { type?: string }

export async function createEvent(
  data: EventWriteFields
): Promise<EventWithAccess> {
  const record = await pb.send<unknown>(eventsPath, {
    method: 'POST',
    body: data
  })
  return eventResponseSchema.parse(record) as EventWithAccess
}

export async function updateEvent(
  id: string,
  data: Partial<EventWriteFields>
): Promise<EventWithAccess> {
  const record = await pb.send<unknown>(
    `${eventsPath}/${encodeURIComponent(id)}`,
    { method: 'PATCH', body: data }
  )
  return eventResponseSchema.parse(record) as EventWithAccess
}

export async function deleteEvent(id: string): Promise<void> {
  await pb.send<void>(`${eventsPath}/${encodeURIComponent(id)}`, {
    method: 'DELETE'
  })
}

// ---- 合并 ----

// 只读预览:保留者、被删者与逐字段合并结果,不落库。
export function fetchMergePreview(input: MergeInput): Promise<MergePreview> {
  return pb.send<MergePreview>('/api/social/merge/preview', {
    method: 'POST',
    body: input
  })
}

// 合并会同时改写 persons/organizations 以及引用它们的事件摘要,相关缓存都过期了。
// 全量缓存与按人/组织/任职/搜索派生的事件缓存统一挂在 ['social'] 前缀下
// (socialKeys),失效整个前缀一次覆盖,避免只失效 ['persons'] 时
// ['social','persons'] 等全量缓存最多 60s 仍返回合并前的旧数据。
// 详情/事件派生查询由 merge-dialog onSuccess 里既有的 ['persons']/['organizations']
// 失效覆盖,这里只负责 social 前缀,不替代那些失效。
export function invalidateSocialCaches(): void {
  queryClient.invalidateQueries({ queryKey: ['social'] })
  // 合并会服务端重写事件 summary 里的 token,大事纪页的旧名字也要跟着刷新。
  queryClient.invalidateQueries({ queryKey: ['chronicle'] })
}

// 事务内执行合并,返回保留者 id。
export async function commitMerge(
  input: MergeInput
): Promise<{ survivorId: string }> {
  const result = await pb.send<{ survivorId: string }>('/api/social/merge', {
    method: 'POST',
    body: input
  })
  // 提交成功即失效;不等重取完成(被删记录的详情查询会 404 重试)。
  invalidateSocialCaches()
  return result
}
