import { describe, expect, it } from 'vitest'

import { pb } from './pocketbase'

// SDK 在类型声明里把 enableAutoCancellation 标成了 private(见
// node_modules/pocketbase/dist/pocketbase.es.d.ts),但它在构造函数里就是一个普通
// 实例字段,autoCancellation(false) 会把它置为 false。这里用窄结构类型读出来断言。
type CancellationFlag = { enableAutoCancellation: boolean }

describe('pb 单例', () => {
  it('关闭 SDK 自动取消:取消键不含查询串,同集合并发 GET 会互相取消', () => {
    expect((pb as unknown as CancellationFlag).enableAutoCancellation).toBe(
      false
    )
  })

  it('保持默认 baseUrl "/",不写死后端地址(交由 vite 代理)', () => {
    expect(pb.baseUrl).toBe('/')
  })
})
