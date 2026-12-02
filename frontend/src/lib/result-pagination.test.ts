import { organizationResponseSchema } from '@/schemas/organization-schema'
import { personResponseSchema } from '@/schemas/person-schema'
import { describe, expect, it } from 'vitest'
import {
  buildResultRows,
  clampResultPage,
  paginateResultRows,
  parsePageInput,
  RESULT_PAGE_SIZE,
  resultPageCount
} from './result-pagination'

function person(index: number) {
  return personResponseSchema.parse({
    id: `pers${String(index).padStart(11, '0')}`,
    last_name: `人${index}`,
    first_name: '员'
  })
}

function org(index: number) {
  return organizationResponseSchema.parse({
    id: `orgs${String(index).padStart(11, '0')}`,
    name: `组织${index}`
  })
}

function persons(count: number) {
  return Array.from({ length: count }, (_, i) => person(i + 1))
}

describe('buildResultRows', () => {
  it('scope=all 时人员在前、组织在后', () => {
    const rows = buildResultRows([person(1)], [org(1)], 'all')
    expect(rows.map((row) => row.type)).toEqual(['persons', 'organizations'])
  })

  it('按 scope 只保留对应区段', () => {
    expect(buildResultRows([person(1)], [org(1)], 'persons')).toHaveLength(1)
    expect(
      buildResultRows([person(1)], [org(1)], 'organizations')
    ).toHaveLength(1)
  })
})

describe('resultPageCount', () => {
  it('每页 50 条:0/1/50/51 条的页数', () => {
    expect(RESULT_PAGE_SIZE).toBe(50)
    expect(resultPageCount(0)).toBe(1)
    expect(resultPageCount(1)).toBe(1)
    expect(resultPageCount(50)).toBe(1)
    expect(resultPageCount(51)).toBe(2)
    expect(resultPageCount(100)).toBe(2)
    expect(resultPageCount(101)).toBe(3)
  })
})

describe('clampResultPage', () => {
  it('把页码夹到 [1, totalPages]', () => {
    expect(clampResultPage(1, 2)).toBe(1)
    expect(clampResultPage(2, 2)).toBe(2)
    expect(clampResultPage(3, 2)).toBe(2)
    expect(clampResultPage(0, 2)).toBe(1)
    expect(clampResultPage(-1, 2)).toBe(1)
    expect(clampResultPage(Number.NaN, 2)).toBe(1)
  })
})

describe('parsePageInput', () => {
  it('合法正整数夹到有效页范围', () => {
    expect(parsePageInput('1', 3)).toBe(1)
    expect(parsePageInput('2', 3)).toBe(2)
    expect(parsePageInput('3', 3)).toBe(3)
    expect(parsePageInput('999', 3)).toBe(3)
    expect(parsePageInput(' 2 ', 3)).toBe(2)
  })

  it('空串、0、负数、小数、非数字返回 null', () => {
    for (const value of ['', '  ', '0', '-1', '1.5', 'abc', '1a']) {
      expect(parsePageInput(value, 3)).toBeNull()
    }
  })
})

describe('paginateResultRows', () => {
  it('51 条时第 1 页 50 条、第 2 页只有第 51 条', () => {
    const rows = buildResultRows(persons(51), [], 'persons')

    expect(paginateResultRows(rows, 1)).toHaveLength(50)
    expect(paginateResultRows(rows, 2)).toHaveLength(1)

    const secondPage = paginateResultRows(rows, 2)
    expect(secondPage[0]).toMatchObject({
      type: 'persons',
      person: { last_name: '人51' }
    })
  })

  it('空结果返回空切片', () => {
    expect(paginateResultRows([], 1)).toEqual([])
  })
})
