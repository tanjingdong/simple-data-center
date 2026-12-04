import { describe, expect, it } from 'vitest'
import { mentionConfirmMessage, scenePolicies } from './event-scene'

describe('scenePolicies', () => {
  it('两场景默认值', () => {
    expect(scenePolicies.contact).toEqual({
      defaultVisibility: 'private',
      defaultImportance: 2
    })
    expect(scenePolicies.chronicle).toEqual({
      defaultVisibility: 'public',
      defaultImportance: null
    })
  })
})

describe('mentionConfirmMessage', () => {
  it('只有 contact 新建且无提及才确认', () => {
    expect(mentionConfirmMessage('和张三吃饭', 'contact', false)).toContain(
      '未提及'
    )
    expect(
      mentionConfirmMessage('[[p:pers00000000001|张三]] 吃饭', 'contact', false)
    ).toBeNull()
    expect(mentionConfirmMessage('和张三吃饭', 'contact', true)).toBeNull()
    expect(mentionConfirmMessage('和张三吃饭', 'chronicle', false)).toBeNull()
  })
})
