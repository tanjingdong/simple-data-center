import { queryClient } from '@/lib/query-client'
import {
  DEFAULT_IMPORTANCE_LEVEL,
  OrganizationFormFields
} from '@/schemas/organization-schema'
import { queryOptions, type QueryClient } from '@tanstack/react-query'
import {
  createOrganization as createOrganizationRecord,
  deleteOrganization as deleteOrganizationRecord,
  fetchOrganization,
  fetchOrganizations,
  socialKeys,
  updateOrganization as updateOrganizationRecord,
  type OrganizationWithAccess
} from './api-social'

// 组织列表过滤条件
export interface OrganizationFilters {
  query: string
  type: string
}

export const emptyOrganizationFilters: OrganizationFilters = {
  query: '',
  type: ''
}

// 线上 `updated` 是 PocketBase 线格式("YYYY-MM-DD HH:MM:SS.sssZ",空格分隔);
// 解析成毫秒再比较,不要直接拿字符串和 ISO 比较。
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

// 全量组织列表的缓存新鲜期(与人员一致):列表/重复检查复用 ['social','organizations'],
// 60s 内的多次筛选变化不再重复拉全量;写操作显式失效该键。
const FULL_LIST_STALE_MS = 5 * 60 * 1000

// 读取全量组织列表:统一走 ['social','organizations'] 缓存。
// 用 fetchQuery(而不是 ensureQueryData):缓存被 invalidateQueries 标记失效后,
// fetchQuery 会重新拉取;ensureQueryData 只在「无数据」时拉取,会一直返回旧快照。
function fetchAllOrganizations(
  client: QueryClient
): Promise<OrganizationWithAccess[]> {
  return client.fetchQuery({
    queryKey: socialKeys.organizations,
    queryFn: fetchOrganizations,
    staleTime: FULL_LIST_STALE_MS
  })
}

// 客户端包含判定:trim + 小写比较,镜像旧 PB `~`(大小写不敏感的子串包含)。
function includesText(haystack: string | undefined, needle: string): boolean {
  if (!needle) return true
  return (haystack ?? '').toLowerCase().includes(needle.toLowerCase())
}

// 纯函数:判断一条组织是否命中列表筛选条件。
// 替代原先拼 PocketBase filter 的 buildOrgFilter —— 全量列表已在缓存里,
// 条件语义与旧 filter 保持一致:
//   - query:name 或 type 包含查询词;
//   - type:等值匹配。
export function matchesOrganizationFilters(
  org: OrganizationWithAccess,
  filters: OrganizationFilters
): boolean {
  const query = filters.query.trim()
  if (
    query &&
    !includesText(org.name, query) &&
    !includesText(org.type, query)
  ) {
    return false
  }
  const type = filters.type.trim()
  if (type && org.type !== type) return false
  return true
}

// 疑似重复组织的精确判定:双方 trim 后完全相等,且名称非空。
export function matchesDuplicateOrg(
  org: { name: string },
  name: string
): boolean {
  const target = name.trim()
  return target !== '' && org.name.trim() === target
}

// 疑似重复组织候选:直接在全量组织缓存上做精确判定(不再下发聚合列召回的 PB filter)。
// client 默认取全局单例,便于非 React 环境直接调用;查询里会传入当前 client。
export async function findDuplicateOrgCandidates(
  params: { name: string; excludeId?: string },
  client: QueryClient = queryClient
): Promise<OrganizationWithAccess[]> {
  if (!params.name.trim()) return []

  const all = await fetchAllOrganizations(client)
  return all.filter(
    (org) =>
      org.id !== params.excludeId && matchesDuplicateOrg(org, params.name)
  )
}

// 疑似重复组织查询(新建/编辑表单的重名提示用);enabled 由名称是否为空决定。
export function duplicateOrgCandidatesQueryOptions(params: {
  name: string
  excludeId?: string
}) {
  return queryOptions({
    queryKey: ['organizations', 'duplicates', params],
    queryFn: ({ client }) => findDuplicateOrgCandidates(params, client),
    enabled: params.name.trim() !== '',
    staleTime: 10 * 1000
  })
}

// 列表查询:先取全量缓存(api-social 已按可见性过滤),再在客户端套筛选条件,
// 最后按 updated 倒序(与旧列表的 sort=-updated 一致)。
// queryKey 前缀仍为 ['organizations', ...]:既有失效逻辑继续有效。
export function organizationsQueryOptions(filters: OrganizationFilters) {
  return queryOptions({
    queryKey: ['organizations', 'list', filters],
    queryFn: async ({ client }) => {
      const all = await fetchAllOrganizations(client)
      return all
        .filter((org) => matchesOrganizationFilters(org, filters))
        .sort(compareByUpdatedDesc)
    },
    staleTime: 30 * 1000
  })
}

export function organizationDetailQueryOptions(id: string) {
  return queryOptions({
    queryKey: ['organizations', 'detail', id],
    queryFn: () => fetchOrganization(id)
  })
}

// 写操作成功后必须失效全量组织缓存:列表/重复检查都挂在 ['social','organizations'] 上,
// 而组件里的 invalidateQueries({queryKey:['organizations']}) 只命中列表等派生查询,
// 不会命中这个前缀。失效标记由下一次 fetchQuery 消费(列表查询会重新拉全量)。
async function invalidateOrganizations(): Promise<void> {
  await queryClient.invalidateQueries({ queryKey: socialKeys.organizations })
}

export async function createOrganization(data: OrganizationFormFields) {
  const org = await createOrganizationRecord(data)
  await invalidateOrganizations()
  return org
}

// 提及下拉「快速新建组织」用最小创建:只提交 name + 默认资源评级 + 私有可见性。
// 与 createPersonMinimal 同理,不套 organizationFormSchema(不夹带全量表单默认值);
// 类型断言只用于绕开「完整表单字段」的静态要求,运行时请求体仍只有下面三个键。
// 但 importance_level 不能省:后端 organizations 钩子对 importance_level 调
// validateRating(要求 1-5),省略时后端读到 0 → 400,故显式带 DEFAULT_IMPORTANCE_LEVEL。
// visibility 同样必填:后端创建接口要求显式声明,省略即 400;快速新建固定落私有。
export async function createOrganizationMinimal(input: {
  name: string
}): Promise<{ id: string; label: string }> {
  const org = await createOrganizationRecord({
    name: input.name,
    importance_level: DEFAULT_IMPORTANCE_LEVEL,
    visibility: 'private'
  } as OrganizationFormFields)
  await invalidateOrganizations()
  return { id: org.id, label: org.name }
}

export async function updateOrganization(
  id: string,
  data: OrganizationFormFields
) {
  const org = await updateOrganizationRecord(id, data)
  await invalidateOrganizations()
  return org
}

export async function deleteOrganization(id: string) {
  await deleteOrganizationRecord(id)
  await invalidateOrganizations()
}
