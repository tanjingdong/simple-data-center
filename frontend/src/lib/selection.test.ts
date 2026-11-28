import type { Organization } from '@/schemas/organization-schema'
import type { PersonWithOrg } from '@/services/api-persons'
import { describe, expect, it } from 'vitest'
import {
  buildDatasetKey,
  checkKey,
  countChecked,
  exceedsExportLimit,
  EXPORT_MAX_COUNT,
  isDefaultSearch,
  selectExportTargets,
  toggleCheck,
  visibleSelectionKeys
} from './selection'

function makePerson(id: string, name: string): PersonWithOrg {
  return { id, last_name: name, first_name: '' } as unknown as PersonWithOrg
}

function makeOrg(id: string): Organization {
  return {
    id,
    name: `组织${id}`,
    search_text: `组织${id}`,
    type: ''
  } as unknown as Organization
}

describe('checkKey / toggleCheck', () => {
  it('生成复合键并支持勾选/取消', () => {
    const key = checkKey('persons', 'abc123')
    expect(key).toBe('persons:abc123')
    const after = toggleCheck(new Set(), key, true)
    expect(after.has(key)).toBe(true)
    const afterOff = toggleCheck(after, key, false)
    expect(afterOff.has(key)).toBe(false)
    expect(after.has(key)).toBe(true) // 原 Set 不被修改
  })
})

describe('countChecked', () => {
  it('分别统计人员与组织', () => {
    const set = new Set([
      checkKey('persons', 'a'),
      checkKey('persons', 'b'),
      checkKey('organizations', 'c')
    ])
    expect(countChecked(set)).toEqual({ persons: 2, organizations: 1 })
  })
})

describe('buildDatasetKey', () => {
  it('同一数据集生成稳定键,数据集变化生成不同键', () => {
    const applied = { query: '', personFilters: {}, orgFilters: {} }
    expect(buildDatasetKey('all', 'all', applied)).toBe(
      buildDatasetKey('all', 'all', applied)
    )
    expect(buildDatasetKey('all', 'all', applied)).not.toBe(
      buildDatasetKey('recent', 'all', applied)
    )
  })
})

describe('selectExportTargets', () => {
  it('人员与组织各自按输入顺序过滤', () => {
    const persons = [makePerson('p1', '张'), makePerson('p2', '李')]
    const orgs = [makeOrg('o1'), makeOrg('o2')]
    const checked = new Set([
      checkKey('organizations', 'o2'),
      checkKey('persons', 'p2')
    ])
    const result = selectExportTargets(checked, persons, orgs)
    expect(result.persons.map((p) => p.id)).toEqual(['p2'])
    expect(result.orgs.map((o) => o.id)).toEqual(['o2'])
  })

  it('人员与组织各自按输入顺序过滤(多元素)', () => {
    const persons = [makePerson('p1', '张'), makePerson('p2', '李')]
    const orgs = [makeOrg('o1'), makeOrg('o2')]
    const checked = new Set([
      checkKey('persons', 'p2'),
      checkKey('persons', 'p1'),
      checkKey('organizations', 'o2'),
      checkKey('organizations', 'o1')
    ])
    const result = selectExportTargets(checked, persons, orgs)
    expect(result.persons.map((p) => p.id)).toEqual(['p1', 'p2'])
    expect(result.orgs.map((o) => o.id)).toEqual(['o1', 'o2'])
  })

  it('只勾组织时人员为空、组织非空', () => {
    const result = selectExportTargets(
      new Set([checkKey('organizations', 'o1')]),
      [makePerson('p1', '张')],
      [makeOrg('o1')]
    )
    expect(result.persons).toEqual([])
    expect(result.orgs.map((o) => o.id)).toEqual(['o1'])
  })

  it('勾选但不在当前列表的 id 被忽略', () => {
    const result = selectExportTargets(
      new Set([checkKey('persons', 'pX'), checkKey('organizations', 'oX')]),
      [makePerson('p1', '张')],
      [makeOrg('o1')]
    )
    expect(result.persons).toEqual([])
    expect(result.orgs).toEqual([])
  })

  it('空勾选返回两个空数组', () => {
    expect(
      selectExportTargets(new Set(), [makePerson('p1', '张')], [makeOrg('o1')])
    ).toEqual({ persons: [], orgs: [] })
  })
})

describe('visibleSelectionKeys', () => {
  const persons = [makePerson('p1', '张'), makePerson('p2', '李')]
  const orgs = [makeOrg('o1'), makeOrg('o2')]

  it("scope='all' 返回人员键在前、组织键在后", () => {
    expect(visibleSelectionKeys(persons, orgs, 'all')).toEqual([
      checkKey('persons', 'p1'),
      checkKey('persons', 'p2'),
      checkKey('organizations', 'o1'),
      checkKey('organizations', 'o2')
    ])
  })

  it("scope='persons' 只返回人员键,不勾选未渲染的组织行", () => {
    expect(visibleSelectionKeys(persons, orgs, 'persons')).toEqual([
      checkKey('persons', 'p1'),
      checkKey('persons', 'p2')
    ])
  })

  it("scope='organizations' 只返回组织键", () => {
    expect(visibleSelectionKeys(persons, orgs, 'organizations')).toEqual([
      checkKey('organizations', 'o1'),
      checkKey('organizations', 'o2')
    ])
  })
})

describe('exceedsExportLimit', () => {
  it('200 及以下允许,201 起超限', () => {
    expect(EXPORT_MAX_COUNT).toBe(200)
    expect(exceedsExportLimit(0)).toBe(false)
    expect(exceedsExportLimit(200)).toBe(false)
    expect(exceedsExportLimit(201)).toBe(true)
  })
})

describe('isDefaultSearch', () => {
  const empty = {
    query: '',
    personTags: '',
    socialTags: '',
    nativePlace: '',
    graduateSchool: '',
    trustLevel: '',
    orgType: ''
  }

  it('所有条件为空时视为默认(未检索)', () => {
    expect(isDefaultSearch(empty)).toBe(true)
  })

  it('任一条件非空即非默认', () => {
    expect(isDefaultSearch({ ...empty, query: '张' })).toBe(false)
    expect(isDefaultSearch({ ...empty, personTags: '核心圈' })).toBe(false)
    expect(isDefaultSearch({ ...empty, socialTags: '医疗' })).toBe(false)
    expect(isDefaultSearch({ ...empty, nativePlace: '湖南' })).toBe(false)
    expect(isDefaultSearch({ ...empty, trustLevel: '3' })).toBe(false)
    expect(isDefaultSearch({ ...empty, orgType: '医疗机构' })).toBe(false)
  })

  it('与 viewMode 无关(默认视图改为最近更新后仍判为默认)', () => {
    // 函数签名不含 viewMode;默认 recent + 空条件 → 仍为默认态 → 提示"暂无联系人"
    expect(isDefaultSearch(empty)).toBe(true)
  })
})
