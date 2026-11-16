import { describe, expect, it } from 'vitest'
import { splitPersonDefaultName } from './quick-create-name'

// 「快速新建」把 @query 预填进姓名两栏的拆分规则(规则说明见 quick-create-name.ts)
describe('splitPersonDefaultName', () => {
  it('两字及以上:首字归姓,其余归名', () => {
    expect(splitPersonDefaultName('张三')).toEqual({
      last_name: '张',
      first_name: '三'
    })
    expect(splitPersonDefaultName('欧阳锋')).toEqual({
      last_name: '欧',
      first_name: '阳锋'
    })
  })

  it('单字:暂归姓,名留空(由「名」必填校验提示用户补全)', () => {
    expect(splitPersonDefaultName('李')).toEqual({
      last_name: '李',
      first_name: ''
    })
  })

  it('空串/纯空白:两栏都空', () => {
    expect(splitPersonDefaultName('')).toEqual({
      last_name: '',
      first_name: ''
    })
    expect(splitPersonDefaultName('   ')).toEqual({
      last_name: '',
      first_name: ''
    })
  })

  it('含空白:按首个空白切成姓/名,并去掉首尾空白', () => {
    expect(splitPersonDefaultName(' 张 三 ')).toEqual({
      last_name: '张',
      first_name: '三'
    })
  })
})
