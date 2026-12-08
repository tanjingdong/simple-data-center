import { parseTokens } from '@/lib/event-tokens'
import { buildTagPool } from '@/lib/person-tags'
import { queryClient } from '@/lib/query-client'
import { DEFAULT_TRUST_LEVEL, PersonFormFields } from '@/schemas/person-schema'
import { queryOptions, type QueryClient } from '@tanstack/react-query'
import {
  createPerson as createPersonRecord,
  deletePerson as deletePersonRecord,
  fetchPerson,
  fetchPersons,
  searchEvents,
  socialKeys,
  updatePerson as updatePersonRecord,
  type EventWithAccess,
  type PersonWithAccess
} from './api-social'

// 人员数据层类型:单位/职务已改为由「任职」事件派生(见 lib/position-slots.ts),不再透传 expand。
// 读取统一走 /api/social 的全量缓存,因此记录上一定带权限/审计字段(access/visibility/owner)。
export type PersonWithOrg = PersonWithAccess

// 人员列表过滤条件(高级过滤面板的状态)
export interface PersonFilters {
  query: string
  personTags: string
  socialTags: string
  nativePlace: string
  graduateSchool: string
  trustLevel: string // '' 或 1-5
}

export const emptyPersonFilters: PersonFilters = {
  query: '',
  personTags: '',
  socialTags: '',
  nativePlace: '',
  graduateSchool: '',
  trustLevel: ''
}

// 检索视图:「全部」= 缓存/服务端默认序;「最近更新」= 30 天内更新 + 时间倒序
export type PersonViewMode = 'all' | 'recent'

const DAY_MS = 24 * 60 * 60 * 1000
const RECENT_WINDOW_MS = 30 * DAY_MS

// 全量人员列表的缓存新鲜期:列表/标签池/重复检查/按 id 回查都复用同一个
// ['social','persons'] 查询,60s 内的多次筛选变化不再重复拉全量;
// 写操作会显式失效该键,下一次读取即重新拉取(见 createPerson 等)。
const FULL_LIST_STALE_MS = 5 * 60 * 1000

// 30 天前时间戳(可注入 now 便于测试);「最近更新」窗口的基准时刻。
export function oneMonthAgoIso(now: Date = new Date()): string {
  return new Date(now.getTime() - RECENT_WINDOW_MS).toISOString()
}

// 线上 `updated` 是 PocketBase 线格式("YYYY-MM-DD HH:MM:SS.sssZ",空格分隔),
// 不是 ISO 的 'T'。这里解析成毫秒后再比较——不要直接拿字符串和 ISO 比较。
function updatedAtMs(updated: string | undefined): number {
  if (!updated) return Number.NaN
  return new Date(updated.replace(' ', 'T')).getTime()
}

// updated 倒序比较器:缺失/不可解析的行排到最后(不返回 NaN,避免排序退化成未定义行为)。
function compareByUpdatedDesc(
  a: { updated?: string },
  b: { updated?: string }
): number {
  const left = updatedAtMs(a.updated)
  const right = updatedAtMs(b.updated)
  const leftOk = Number.isFinite(left)
  const rightOk = Number.isFinite(right)
  if (!leftOk && !rightOk) return 0
  if (!leftOk) return 1
  if (!rightOk) return -1
  return right - left
}

// 读取全量人员列表:统一走 ['social','persons'] 缓存。
// 用 fetchQuery(而不是 ensureQueryData):缓存被 invalidateQueries 标记失效后,
// fetchQuery 会重新拉取;ensureQueryData 只在「无数据」时拉取,会一直返回旧快照。
function fetchAllPersons(client: QueryClient): Promise<PersonWithAccess[]> {
  return client.fetchQuery({
    queryKey: socialKeys.persons,
    queryFn: fetchPersons,
    staleTime: FULL_LIST_STALE_MS
  })
}

// 客户端包含判定:trim + 小写比较,镜像旧 PB `~`(大小写不敏感的子串包含)。
// needle 为空视为不过滤。
function includesText(haystack: string | undefined, needle: string): boolean {
  if (!needle) return true
  return (haystack ?? '').toLowerCase().includes(needle.toLowerCase())
}

// 纯函数:判断一条联系人是否命中列表筛选条件。
// 替代原先拼 PocketBase filter 的 buildPersonFilter —— 全量列表已在缓存里,
// 筛选只需在客户端逐条判定,条件语义与旧 filter 保持一致:
//   - query:search_text(姓名/昵称等聚合列)或 mobile 包含查询词;
//   - personTags/socialTags/nativePlace/graduateSchool:对应字段包含输入值;
//   - trustLevel:等值匹配。
export function matchesPersonFilters(
  person: PersonWithAccess,
  filters: PersonFilters
): boolean {
  const query = filters.query.trim()
  if (
    query &&
    !includesText(person.search_text, query) &&
    !includesText(person.mobile, query)
  ) {
    return false
  }
  if (!includesText(person.person_tags, filters.personTags.trim())) return false
  if (!includesText(person.social_tags, filters.socialTags.trim())) return false
  if (!includesText(person.native_place, filters.nativePlace.trim())) {
    return false
  }
  if (!includesText(person.graduate_school, filters.graduateSchool.trim())) {
    return false
  }
  if (filters.trustLevel && String(person.trust_level) !== filters.trustLevel) {
    return false
  }
  return true
}

// 「最近更新」:updated 落在 30 天窗口内,并按 updated 倒序。
function recentPersons(persons: PersonWithAccess[]): PersonWithAccess[] {
  const cutoff = Date.now() - RECENT_WINDOW_MS
  return persons
    .filter((person) => {
      const updated = updatedAtMs(person.updated)
      return Number.isFinite(updated) && updated >= cutoff
    })
    .sort(compareByUpdatedDesc)
}

// 疑似重复的精确判定:姓名按「姓+名」拼接后完全相等,或「名 空格 姓」形态完全相等
// (允许录入边界不同,如 欧阳/锋 ↔ 欧/阳锋),或手机号完全相等。
export function matchesDuplicatePerson(
  person: Pick<PersonWithAccess, 'last_name' | 'first_name' | 'mobile'>,
  target: { fullName: string; reversedName?: string; mobile: string }
): boolean {
  const fullName = target.fullName.trim()
  const reversedName = target.reversedName?.trim() ?? ''
  const mobile = target.mobile.trim()
  if (fullName && person.last_name + person.first_name === fullName) return true
  if (
    reversedName &&
    `${person.first_name} ${person.last_name}` === reversedName
  ) {
    return true
  }
  return mobile !== '' && person.mobile === mobile
}

// 是否需要做疑似重复检查(姓/名/手机号任一非空,纯空白不算)。
export function hasDuplicateCriteria(params: {
  lastName: string
  firstName: string
  mobile: string
}): boolean {
  return Boolean(
    params.lastName.trim() || params.firstName.trim() || params.mobile.trim()
  )
}

// 疑似重复候选人:直接在全量人员缓存上做精确判定(不再下发聚合列召回的 PB filter)。
// client 默认取全局单例,便于非 React 环境直接调用;查询里会传入当前 client。
export async function findDuplicatePersonCandidates(
  params: {
    lastName: string
    firstName: string
    mobile: string
    excludeId?: string
  },
  client: QueryClient = queryClient
): Promise<PersonWithOrg[]> {
  if (!hasDuplicateCriteria(params)) return []

  const last = params.lastName.trim()
  const first = params.firstName.trim()
  const target = {
    fullName: last + first,
    reversedName: last && first ? `${first} ${last}` : '',
    mobile: params.mobile.trim()
  }

  const all = await fetchAllPersons(client)
  return all.filter(
    (person) =>
      person.id !== params.excludeId && matchesDuplicatePerson(person, target)
  )
}

// 疑似重复联系人查询(编辑页警示用);候选展示不再带单位(单位已改为事件派生)。
export function duplicatePersonCandidatesQueryOptions(params: {
  lastName: string
  firstName: string
  mobile: string
  excludeId?: string
}) {
  return queryOptions({
    queryKey: ['persons', 'duplicates', params],
    queryFn: ({ client }) => findDuplicatePersonCandidates(params, client),
    enabled: hasDuplicateCriteria(params),
    staleTime: 10 * 1000
  })
}

// 列表查询:先取全量缓存(api-social 已按可见性过滤),再在客户端套筛选条件。
// viewMode=all 保持缓存顺序;recent 只保留 30 天内更新过的人并按 updated 倒序。
// queryKey 前缀仍为 ['persons', ...]:组件里既有的 invalidateQueries({queryKey:['persons']}) 继续有效。
export function personsQueryOptions(
  filters: PersonFilters,
  viewMode: PersonViewMode = 'all'
) {
  return queryOptions({
    queryKey: ['persons', 'list', viewMode, filters],
    queryFn: async ({ client }) => {
      const all = await fetchAllPersons(client)
      const matched = all.filter((person) =>
        matchesPersonFilters(person, filters)
      )
      return viewMode === 'recent' ? recentPersons(matched) : matched
    },
    staleTime: 30 * 1000
  })
}

// ---- 检索跨表合并:events 纪要召回 → 按 id 回查 persons ----
// persons.search_text 不再聚合单位/职务,按单位/职务搜人改走事件纪要:
// 先查 summary 命中的事件 → 取其中提及的人物 token id → 按 id 回查 persons,
// 最后与「persons 直查」结果合并(见 lib/person-search-merge.ts)。

// 事件纪要关键词召回:服务端按 summary 模糊匹配并分页返回。
// 必须翻完全部页:只取第一页会漏掉更早提及的人,纪要召回是「关键词命中即召回」的全量语义。
async function fetchAllSearchEvents(
  keyword: string
): Promise<EventWithAccess[]> {
  const first = await searchEvents(keyword)
  const items = [...first.items]
  for (let page = 2; page <= first.totalPages; page += 1) {
    const next = await searchEvents(keyword, page)
    items.push(...next.items)
  }
  return items
}

// 从纪要里提取人物 id:只认 p token(组织 id 不能拿去回查 persons),跨纪要去重保序
function personIdsInSummaries(summaries: string[]): string[] {
  const seen = new Set<string>()
  const ids: string[] = []
  for (const summary of summaries) {
    for (const token of parseTokens(summary)) {
      if (token.kind !== 'p' || seen.has(token.id)) continue
      seen.add(token.id)
      ids.push(token.id)
    }
  }
  return ids
}

// 纪要召回:summary 含关键词的事件 → 其中提及的人物 id;空关键词不查询(enabled)。
// 召回只看关键词命中,不套 viewMode='recent' 的时间窗(口径说明见 personsByIdsQueryOptions)。
export function personsMentionedInEventsQueryOptions(query: string) {
  const keyword = query.trim()
  return queryOptions({
    queryKey: ['persons', 'event-mentions', keyword],
    queryFn: async () => {
      if (!keyword) return []
      const events = await fetchAllSearchEvents(keyword)
      return personIdsInSummaries(events.map((event) => event.summary))
    },
    enabled: keyword !== '',
    staleTime: 30 * 1000
  })
}

// 按 id 回查人员:从全量人员缓存里挑出 id 集合与其余内容筛选条件(不含检索词)。
//
// 注意筛选口径:这里套的是 matchesPersonFilters(内容筛选:tags/trust/籍贯/学校),
// 不套 viewMode='recent' 的 30 天 updated 窗口。
// 也就是说「最近更新」时间窗只作用于 persons 直查一路;纪要召回一路只看关键词命中,
// 语义是「关键词命中优先于最近更新窗口」——默认视图下经纪要召回的人即使超过 30 天
// 未更新也会出现在合并结果里,这是有意的取舍,不要按「两路窗口一致」去改。
// ids 为空时不发请求(由 enabled 控制)。
export function personsByIdsQueryOptions(
  ids: string[],
  filters: PersonFilters
) {
  const restFilters = { ...filters, query: '' }
  return queryOptions({
    queryKey: ['persons', 'by-ids', ids, restFilters],
    queryFn: async ({ client }) => {
      if (ids.length === 0) return []
      const all = await fetchAllPersons(client)
      const wanted = new Set(ids)
      return all.filter(
        (person) =>
          wanted.has(person.id) && matchesPersonFilters(person, restFilters)
      )
    },
    enabled: ids.length > 0,
    staleTime: 30 * 1000
  })
}

// 详情查询(单位/职务由 events 派生,不再展开关系字段)
export function personDetailQueryOptions(id: string) {
  return queryOptions({
    queryKey: ['persons', 'detail', id],
    queryFn: () => fetchPerson(id)
  })
}

// 写操作成功后必须失效全量人员缓存:列表/标签池/重复检查/按 id 回查都挂在
// ['social','persons'] 上,而组件里的 invalidateQueries({queryKey:['persons']})
// 只命中列表等派生查询,不会命中这个前缀。失效标记由下一次 fetchQuery 消费
// (列表查询会重新拉全量,不再是旧快照)。
async function invalidatePersons(): Promise<void> {
  await queryClient.invalidateQueries({ queryKey: socialKeys.persons })
}

export async function createPerson(data: PersonFormFields) {
  const person = await createPersonRecord(data)
  await invalidatePersons()
  return person
}

// 提及下拉「快速新建联系人」用最小创建:只提交姓/名两个必填字段 + 默认信任评级 + 私有可见性。
// 刻意不套 personFormSchema / PersonFormFields 的全量字段——mention 里只需要一条可引用的记录,
// 若在这里补齐全量表单默认值(空串等),会让 schema 以后新增字段时「快速新建」被意外带上默认值。
// 类型断言只用于绕开「完整表单字段」的静态要求,运行时请求体仍只有下面四个键。
// 但评级不能省:后端 persons 钩子对 trust_level 调 validateRating(要求 1-5),
// 字段省略时后端读到 0 → 400「trust_level 必须为 1-5 的整数(当前值: 0)」,
// 因此必须显式带上 DEFAULT_TRUST_LEVEL(与表单默认值同源,见 person-schema)。
// visibility 同样必填:后端创建接口要求显式声明,省略即 400;快速新建固定落私有。
// label 由本地拼「姓+名」,与 buildPersonCandidateDisplay 口径一致(插入正文用的就是它)。
export async function createPersonMinimal(input: {
  last_name: string
  first_name: string
}): Promise<{ id: string; label: string }> {
  const person = await createPersonRecord({
    last_name: input.last_name,
    first_name: input.first_name,
    trust_level: DEFAULT_TRUST_LEVEL,
    visibility: 'private'
  } as PersonFormFields)
  await invalidatePersons()
  return { id: person.id, label: `${person.last_name}${person.first_name}` }
}

export async function updatePerson(id: string, data: PersonFormFields) {
  const person = await updatePersonRecord(id, data)
  await invalidatePersons()
  return person
}

export async function deletePerson(id: string) {
  await deletePersonRecord(id)
  await invalidatePersons()
}

// 标签候选池:全量缓存按 updated 倒序取最近 10 人,前端聚合出常用标签
// (queryKey 前缀与人员列表一致,列表相关失效会一并覆盖本查询)
export function personTagPoolQueryOptions() {
  return queryOptions({
    queryKey: ['persons', 'tag-pool'],
    queryFn: async ({ client }) => {
      const all = await fetchAllPersons(client)
      const recent = [...all].sort(compareByUpdatedDesc).slice(0, 10)
      return buildTagPool(recent)
    },
    staleTime: 5 * 60 * 1000
  })
}
