import { beforeEach, describe, expect, it, vi } from 'vitest'

const { send } = vi.hoisted(() => ({ send: vi.fn() }))

vi.mock('./pocketbase', () => ({ pb: { send } }))

import {
  commitMerge,
  fetchMergePreview,
  type MergeInput,
  type MergePreview
} from './api-pim-merge'

const input: MergeInput = {
  kind: 'persons',
  editingId: 'editing00000001',
  otherId: 'other0000000001',
  fields: { last_name: '李', first_name: '明' }
}

describe('fetchMergePreview', () => {
  beforeEach(() => {
    send.mockReset()
  })

  it('以 POST 调用 /api/social/merge/preview,解析保留者的归属与可见性', async () => {
    // 类型标注为 MergePreview:两个新字段是响应契约的一部分,缺失时 tsc 会失败
    const preview: MergePreview = {
      kind: 'persons',
      survivorId: 'editing00000001',
      survivorIsEditing: true,
      deletedId: 'other0000000001',
      survivorCreated: '2026-11-01T08:00:00Z',
      deletedCreated: '2026-11-02T08:00:00Z',
      survivorOwner: 'owner0000000001',
      survivorOwnerName: '王五',
      survivorVisibility: 'share',
      fields: [
        {
          key: 'last_name',
          a: '李',
          b: '李',
          result: '李',
          rule: 'same'
        }
      ]
    }
    send.mockResolvedValue(preview)

    const result = await fetchMergePreview(input)

    expect(send).toHaveBeenCalledWith('/api/social/merge/preview', {
      method: 'POST',
      body: input
    })
    expect(result).toEqual(preview)
    expect(result.survivorOwner).toBe('owner0000000001')
    expect(result.survivorOwnerName).toBe('王五')
    expect(result.survivorVisibility).toBe('share')
  })
})

describe('commitMerge', () => {
  beforeEach(() => {
    send.mockReset()
  })

  it('以 POST 调用 /api/social/merge,透传保留者 id 响应', async () => {
    send.mockResolvedValue({ survivorId: 'editing00000001' })

    await expect(commitMerge(input)).resolves.toEqual({
      survivorId: 'editing00000001'
    })
    expect(send).toHaveBeenCalledWith('/api/social/merge', {
      method: 'POST',
      body: input
    })
  })
})
