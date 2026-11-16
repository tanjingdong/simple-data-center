import { parseTokens } from '@/lib/event-tokens'
import { escapeFilterValue } from '@/lib/pb-filter'
import { buildTagPool, type TagRecord } from '@/lib/person-tags'
import { eventResponseSchema } from '@/schemas/event-schema'
import {
  DEFAULT_TRUST_LEVEL,
  Person,
  PersonFormFields,
  personResponseSchema
} from '@/schemas/person-schema'
import { queryOptions } from '@tanstack/react-query'
import { pb } from './pocketbase'

// 人员数据层类型:单位/职务已改为由「任职」事件派生(见 lib/position-slots.ts),不再透传 expand
export type PersonWithOrg = Person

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

// 检索视图:「全部」= 数据库默认序;「最近更新」= 30 天内更新 + 时间倒序
export type PersonViewMode = 'all' | 'recent'

// 30 天前时间戳(可注入 now 便于测试)
export function oneMonthAgoIso(now: Date = new Date()): string {
  return new Date(now.getTime() - 30 * 24 * 60 * 60 * 1000).toISOString()
}

// 组合基础过滤与「最近更新」时间条件;无任何条件时返回 undefined(走数据库默认序)
export function buildPersonListFilter(
  filters: PersonFilters,
  viewMode: PersonViewMode
): string | undefined {
  const parts: string[] = []
  const base = buildPersonFilter(filters)
  if (base) parts.push(base)
  if (viewMode === 'recent') {
    parts.push(`updated >= '${oneMonthAgoIso()}'`)
  }
  return parts.length ? parts.join(' && ') : undefined
}

// 纯函数:构造 persons 列表 filter 表达式(供检索栏与测试复用)
export function buildPersonFilter(filters: PersonFilters): string {
  const parts: string[] = []
  const q = filters.query.trim()

  if (q) {
    // 姓名/昵称走聚合列 search_text,手机号单独分支;单位/职务已不再进聚合列,
    // 按单位/职务搜人改走事件纪要召回(见下方 personsMentionedInEventsQueryOptions)。
    // 查询词保持原词(数据侧已含姓名两形态,无分隔聚合宁多召回);
    // 值必须转义:含单引号/反斜杠的查询词会拼坏 PB filter 表达式并让整页请求 400。
    const escaped = escapeFilterValue(q)
    parts.push(`search_text~'${escaped}' || mobile~'${escaped}'`)
  }
  if (filters.personTags.trim()) {
    parts.push(`person_tags~'${filters.personTags.trim()}'`)
  }
  if (filters.socialTags.trim()) {
    parts.push(`social_tags~'${filters.socialTags.trim()}'`)
  }
  if (filters.nativePlace.trim()) {
    parts.push(`native_place~'${filters.nativePlace.trim()}'`)
  }
  if (filters.graduateSchool.trim()) {
    parts.push(`graduate_school~'${filters.graduateSchool.trim()}'`)
  }
  if (filters.trustLevel) {
    parts.push(`trust_level=${filters.trustLevel}`)
  }

  return parts.length ? parts.map((p) => `(${p})`).join(' && ') : ''
}

// 按 id 集合回查人员:多 id 以 || 连接、整体加括号(便于与其它条件 && 组合);
// 空数组返回空串,调用方据此跳过回查。
export function buildPersonsByIdsFilter(ids: string[]): string {
  if (ids.length === 0) return ''
  const conds = ids.map((id) => `id='${escapeFilterValue(id)}'`)
  return `(${conds.join(' || ')})`
}

// 转义实现统一放在 @/lib/pb-filter;此处再导出以保持既有导入路径(测试与其他调用方)。
export { escapeFilterValue }

// 重复联系人检索条件:姓名按「姓+名」与「名 空格 姓」两种形态对聚合检索列做包含召回
// (获得超集),只要姓或名任一非空即召回(如姓填「李文」也能命中库中「李」「文」);
// 手机号精确相等;编辑模式排除自身。无有效条件时返回空串(使用方据此跳过查询)。
// 召回为超集(无分隔拼接会出现「李明」命中「李明明」、单位名含该串等),
// 由 matchesDuplicatePerson 做精确判定后再展示。
export function buildDuplicatePersonFilter(params: {
  lastName: string
  firstName: string
  mobile: string
  excludeId?: string
}): string {
  const lastName = params.lastName.trim()
  const firstName = params.firstName.trim()
  const mobile = params.mobile.trim()

  const fullName = lastName + firstName
  // 「名 空格 姓」需要两侧都有值才成立;只有一侧时只召回拼接形态
  const reversedName = lastName && firstName ? `${firstName} ${lastName}` : ''

  const conds: string[] = []
  if (fullName) {
    conds.push(`(search_text~'${escapeFilterValue(fullName)}')`)
  }
  if (reversedName) {
    conds.push(`(search_text~'${escapeFilterValue(reversedName)}')`)
  }
  if (mobile) {
    conds.push(`(mobile='${escapeFilterValue(mobile)}')`)
  }
  if (conds.length === 0) return ''

  const expr = conds.join(' || ')
  // 多项以 || 连接时整体再包一层括号:既与单测期望一致,也保证后续
  // 拼上 `&& id != '…'` 时不会因 && 优先级高于 || 而只作用于最后一个条件
  const grouped = conds.length > 1 ? `(${expr})` : expr
  return params.excludeId
    ? `(${grouped}) && id != '${escapeFilterValue(params.excludeId)}'`
    : grouped
}

// 疑似重复的精确判定:姓名按「姓+名」拼接后完全相等,或「名 空格 姓」形态完全相等
// (允许录入边界不同,如 欧阳/锋 ↔ 欧/阳锋),或手机号完全相等。
export function matchesDuplicatePerson(
  person: Pick<Person, 'last_name' | 'first_name' | 'mobile'>,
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

// 是否存在可下发的重复检查条件(姓/名/手机号任一非空,纯空白不算)。
export function hasDuplicateCriteria(params: {
  lastName: string
  firstName: string
  mobile: string
}): boolean {
  return Boolean(
    params.lastName.trim() || params.firstName.trim() || params.mobile.trim()
  )
}

// 疑似重复候选人查询:先按聚合列召回超集(getFullList 全量取回,不做 20 条截断),
// 再用 matchesDuplicatePerson 精确判定。
export async function findDuplicatePersonCandidates(params: {
  lastName: string
  firstName: string
  mobile: string
  excludeId?: string
}): Promise<PersonWithOrg[]> {
  const filter = buildDuplicatePersonFilter(params)
  if (!filter) return []

  const last = params.lastName.trim()
  const first = params.firstName.trim()
  const fullName = last + first
  const reversedName = last && first ? `${first} ${last}` : ''
  const mobile = params.mobile.trim()

  const items = await pb.collection('persons').getFullList({ filter })
  return items
    .map((item) => personResponseSchema.parse(item) as PersonWithOrg)
    .filter((p) =>
      matchesDuplicatePerson(p, { fullName, reversedName, mobile })
    )
}

// 疑似重复联系人查询(编辑页警示用);候选展示不再带单位(单位已改为事件派生)。
export function duplicatePersonCandidatesQueryOptions(params: {
  lastName: string
  firstName: string
  mobile: string
  excludeId?: string
}) {
  const filter = buildDuplicatePersonFilter(params)
  return queryOptions({
    queryKey: ['persons', 'duplicates', params],
    queryFn: () => findDuplicatePersonCandidates(params),
    enabled: filter !== '',
    staleTime: 10 * 1000
  })
}

// 列表查询(viewMode:all 不传 sort 走默认序;recent 过滤 30 天内并按更新时间倒序)
export function personsQueryOptions(
  filters: PersonFilters,
  viewMode: PersonViewMode = 'all'
) {
  return queryOptions({
    queryKey: ['persons', 'list', viewMode, filters],
    queryFn: async () => {
      const result = await pb.collection('persons').getList(1, 50, {
        filter: buildPersonListFilter(filters, viewMode),
        sort: viewMode === 'recent' ? '-updated' : undefined
      })
      return result.items.map(
        (item) => personResponseSchema.parse(item) as PersonWithOrg
      )
    },
    staleTime: 30 * 1000
  })
}

// ---- 检索跨表合并:events 纪要召回 → 按 id 回查 persons ----
// persons.search_text 不再聚合单位/职务,按单位/职务搜人改走事件纪要:
// 先查 summary 命中的事件 → 取其中提及的人物 token id → 按 id 回查 persons,
// 最后与「persons 直查」结果合并(见 lib/person-search-merge.ts)。

// 事件纪要关键词过滤(summary 承载内容与参与方 token,同 person_tags~ 机制)
export function buildEventSummaryFilter(query: string): string {
  return `summary~'${escapeFilterValue(query.trim())}'`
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
      const items = await pb.collection('events').getFullList({
        filter: buildEventSummaryFilter(keyword)
      })
      return personIdsInSummaries(
        items.map((item) => eventResponseSchema.parse(item).summary)
      )
    },
    enabled: keyword !== '',
    staleTime: 30 * 1000
  })
}

// 按 id 回查 filter:id 集合 && 其余筛选条件;检索词已由两路召回承担,不再进 filter
function buildPersonsByIdsQueryFilter(
  ids: string[],
  filters: PersonFilters
): string {
  const idsFilter = buildPersonsByIdsFilter(ids)
  if (!idsFilter) return ''
  const rest = buildPersonFilter({ ...filters, query: '' })
  return rest ? `${idsFilter} && ${rest}` : idsFilter
}

// 按 id 回查人员(全量取回)
//
// 注意筛选口径:这里套的是 buildPersonFilter(内容筛选:tags/trust/籍贯/学校),
// 不是 buildPersonListFilter,也不套 viewMode='recent' 的 30 天 updated 窗口。
// 也就是说「最近更新」时间窗只作用于 persons 直查一路;纪要召回一路只看关键词命中,
// 语义是「关键词命中优先于最近更新窗口」——默认视图下经纪要召回的人即使超过 30 天
// 未更新也会出现在合并结果里,这是有意的取舍,不要按「两路窗口一致」去改。
// ids 为空时不发请求(由 enabled 控制)。
export function personsByIdsQueryOptions(
  ids: string[],
  filters: PersonFilters
) {
  const restFilters = { ...filters, query: '' }
  const filter = buildPersonsByIdsQueryFilter(ids, filters)
  return queryOptions({
    queryKey: ['persons', 'by-ids', ids, restFilters],
    queryFn: async () => {
      if (!filter) return []
      const items = await pb.collection('persons').getFullList({ filter })
      return items.map(
        (item) => personResponseSchema.parse(item) as PersonWithOrg
      )
    },
    enabled: filter !== '',
    staleTime: 30 * 1000
  })
}

// 详情查询(单位/职务由 events 派生,不再展开关系字段)
export function personDetailQueryOptions(id: string) {
  return queryOptions({
    queryKey: ['persons', 'detail', id],
    queryFn: async () => {
      const record = await pb.collection('persons').getOne(id)
      return personResponseSchema.parse(record) as PersonWithOrg
    }
  })
}

export async function createPerson(data: PersonFormFields) {
  const record = await pb.collection('persons').create(data)
  return personResponseSchema.parse(record)
}

// 提及下拉「快速新建联系人」用最小创建:只提交姓/名两个必填字段 + 默认信任评级。
// 刻意不套 personFormSchema / PersonFormFields——mention 里只需要一条可引用的记录,
// 若在这里补齐全量表单默认值(空串等),会让 schema 以后新增字段时「快速新建」被意外带上默认值。
// 但评级不能省:后端 persons 钩子对 trust_level 调 validateRating(要求 1-5),
// 字段省略时后端读到 0 → 400「trust_level 必须为 1-5 的整数(当前值: 0)」,
// 因此必须显式带上 DEFAULT_TRUST_LEVEL(与表单默认值同源,见 person-schema)。
// label 由本地拼「姓+名」,与 buildPersonCandidateDisplay 口径一致(插入正文用的就是它)。
export async function createPersonMinimal(input: {
  last_name: string
  first_name: string
}): Promise<{ id: string; label: string }> {
  const record = await pb.collection('persons').create({
    last_name: input.last_name,
    first_name: input.first_name,
    trust_level: DEFAULT_TRUST_LEVEL
  })
  const person = personResponseSchema.parse(record)
  return { id: person.id, label: `${person.last_name}${person.first_name}` }
}

export async function updatePerson(id: string, data: PersonFormFields) {
  const record = await pb.collection('persons').update(id, data)
  return personResponseSchema.parse(record)
}

export async function deletePerson(id: string) {
  await pb.collection('persons').delete(id)
}

// 标签候选池:最近更新的 10 人仅投影两个标签字段,前端聚合出常用标签
// (queryKey 前缀与人员列表一致,列表相关失效会一并覆盖本查询)
export function personTagPoolQueryOptions() {
  return queryOptions({
    queryKey: ['persons', 'tag-pool'],
    queryFn: async () => {
      const result = await pb.collection('persons').getList(1, 10, {
        sort: '-updated',
        fields: 'person_tags,social_tags'
      })
      return buildTagPool(result.items as TagRecord[])
    },
    staleTime: 5 * 60 * 1000
  })
}
