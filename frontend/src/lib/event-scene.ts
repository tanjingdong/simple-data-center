import { SUMMARY_MIN_TOKEN_RE } from './event-tokens'

// 事件录入分两个场景:联系人窗口(contact)与大事纪窗口(chronicle)。
// 场景只决定新建时的默认值与保存前的软提醒;编辑既有记录一律以记录本身为准。

export type EventScene = 'contact' | 'chronicle'

export interface ScenePolicy {
  defaultVisibility: 'private' | 'share' | 'public'
  /** null = 不预选,表单显示「请选择」并由 zod 拦住空值 */
  defaultImportance: number | null
}

export const scenePolicies: Record<EventScene, ScenePolicy> = {
  contact: { defaultVisibility: 'private', defaultImportance: 2 },
  chronicle: { defaultVisibility: 'public', defaultImportance: null }
}

// mentionConfirmMessage 返回保存前需要 confirm 的文案;null 表示直接保存。
// 只有「联系人窗口 + 新建 + 纪要里没有任何参与方 token」才提醒——
// 大事纪场景允许纯文字,编辑也不重复提醒(与回溯日期确认同口径)。
export function mentionConfirmMessage(
  summary: string,
  scene: EventScene,
  isEditing: boolean
): string | null {
  if (scene !== 'contact' || isEditing) return null
  if (SUMMARY_MIN_TOKEN_RE.test(summary)) return null
  return '纪要未提及任何联系人或组织,仍要保存吗?'
}
