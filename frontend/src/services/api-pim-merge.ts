// 合并客户端的兼容层:实现已迁到 api-social(POST /api/social/merge*)。
// 这里保留原有导出名与签名,merge-dialog / 两个表单 / merge-labels 无需改动。
import {
  commitMerge as commitSocialMerge,
  fetchMergePreview as fetchSocialMergePreview,
  type MergeInput,
  type MergePreview
} from './api-social'

export type {
  MergeFieldRow,
  MergeInput,
  MergeKind,
  MergePreview,
  MergeRule
} from './api-social'

// 只读预览:保留者、被删者与逐字段合并结果,不落库。
// 响应含保留者的结果归属(survivorOwner / survivorVisibility)。
export function fetchMergePreview(input: MergeInput): Promise<MergePreview> {
  return fetchSocialMergePreview(input)
}

// 事务内执行合并,返回保留者 id。
export function commitMerge(
  input: MergeInput
): Promise<{ survivorId: string }> {
  return commitSocialMerge(input)
}
