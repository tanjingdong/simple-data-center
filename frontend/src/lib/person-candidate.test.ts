import type { PersonWithOrg } from '@/services/api-persons'
import { describe, expect, it } from 'vitest'
import { buildPersonCandidateDisplay } from './person-candidate'

function makePerson(over: Partial<PersonWithOrg>): PersonWithOrg {
  return {
    id: 'p1',
    last_name: '康',
    first_name: '勇',
    nickname: '',
    ...over
  } as PersonWithOrg
}

describe('buildPersonCandidateDisplay', () => {
  it('昵称齐全时返回昵称', () => {
    const d = buildPersonCandidateDisplay(makePerson({ nickname: '老王' }))
    expect(d).toEqual({ label: '康勇', nickname: '老王' })
  })

  it('空昵称返回空字符串(不渲染占位)', () => {
    const d = buildPersonCandidateDisplay(makePerson({}))
    expect(d).toEqual({ label: '康勇', nickname: '' })
  })

  // 单位改由事件派生,候选展示不再带单位:字段已删除,不得再出现恒空串的键
  it('不再提供 orgName 字段(单位改由事件派生)', () => {
    expect(buildPersonCandidateDisplay(makePerson({}))).not.toHaveProperty(
      'orgName'
    )
    expect(
      buildPersonCandidateDisplay(makePerson({ nickname: '老王' }))
    ).not.toHaveProperty('orgName')
  })

  it('label 固定为姓+名(不含昵称)', () => {
    const d = buildPersonCandidateDisplay(makePerson({ nickname: '老王' }))
    expect(d.label).toBe('康勇')
  })
})
