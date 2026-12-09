import { describe, expect, it } from 'vitest'
import { withMemberRole } from './roles'

describe('withMemberRole', () => {
  it('空数组补 member', () => {
    expect(withMemberRole([])).toEqual(['member'])
  })

  it('member 永远在前，去重去空', () => {
    expect(withMemberRole(['finance', '', 'member', 'finance'])).toEqual([
      'member',
      'finance'
    ])
  })
})
