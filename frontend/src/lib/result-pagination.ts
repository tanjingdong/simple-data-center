import type { Organization } from '@/schemas/organization-schema'
import type { PersonWithOrg } from '@/services/api-persons'
import type { SearchScope } from './selection'

// 列表客户端分页:spec §8 要求「全量拉取 + 客户端筛选/分页」,
// §11 按 5000 人估算,一次性渲染全部结果会让首屏与滚动明显变慢。
export const RESULT_PAGE_SIZE = 50

// 表格里的渲染行:人员在前、组织在后,与 ResultTable 的表格顺序一致。
export type ResultRow =
  | { type: 'persons'; person: PersonWithOrg }
  | { type: 'organizations'; org: Organization }

// 按当前 scope 组装实际渲染的行(scope=all 时人员段在前、组织段在后)。
export function buildResultRows(
  persons: PersonWithOrg[],
  orgs: Organization[],
  scope: SearchScope
): ResultRow[] {
  const rows: ResultRow[] = []
  if (scope !== 'organizations') {
    for (const person of persons) rows.push({ type: 'persons', person })
  }
  if (scope !== 'persons') {
    for (const org of orgs) rows.push({ type: 'organizations', org })
  }
  return rows
}

// 总页数:空结果也保留第 1 页(只是不渲染分页器),避免 0 页被 UI 当成异常。
export function resultPageCount(
  total: number,
  pageSize: number = RESULT_PAGE_SIZE
): number {
  if (total <= 0 || pageSize <= 0) return 1
  return Math.ceil(total / pageSize)
}

// 把页码夹到 [1, totalPages]:筛选/删除让结果变少时不会停在空页上。
export function clampResultPage(page: number, totalPages: number): number {
  const lastPage = Math.max(1, totalPages)
  if (!Number.isFinite(page) || page < 1) return 1
  return Math.min(Math.floor(page), lastPage)
}

// 跳页输入框:空串/非正整数/越界之外的值返回 null(调用方据此禁用跳转);
// 合法页码按 clampResultPage 夹到有效范围,避免输入 999 时落到空页。
export function parsePageInput(
  value: string,
  totalPages: number
): number | null {
  const trimmed = value.trim()
  if (!/^\d+$/.test(trimmed)) return null
  const parsed = Number.parseInt(trimmed, 10)
  if (!Number.isFinite(parsed) || parsed < 1) return null
  return clampResultPage(parsed, totalPages)
}

// 取当前页的行切片;分页作用于已经过滤/检索后的结果集。
export function paginateResultRows(
  rows: ResultRow[],
  page: number,
  pageSize: number = RESULT_PAGE_SIZE
): ResultRow[] {
  const currentPage = clampResultPage(
    page,
    resultPageCount(rows.length, pageSize)
  )
  const start = (currentPage - 1) * pageSize
  return rows.slice(start, start + pageSize)
}
