import { todayLocalDate } from '@/lib/event-date'
import { scenePolicies, type EventScene } from '@/lib/event-scene'
import { formatToken, type ParticipantKind } from '@/lib/event-tokens'
import type { Event, EventFormFields } from '@/schemas/event-schema'

// EventFormDialog 打开复位的纯逻辑,抽出以便脱离 DOM 单测
// (项目未引入 @testing-library/react / jsdom)。

// 是否应在本次 open 变化时重置表单:只在 false→true 的打开边沿为 true。
// 打开期间父级重渲染 / 后台数据刷新只会带来 open 持续 true 的渲染,因此不会
// 触发 form.reset,不会吞掉用户正在输入的日期与纪要。
export function shouldResetOnOpen(prevOpen: boolean, open: boolean): boolean {
  return open && !prevOpen
}

// 事件录入弹窗的 token 预插入参(从人/组织详情页发起时使用)
export type EventPrefill = {
  kind: ParticipantKind
  id: string
  label: string
}

// 打开时的初始值:编辑模式以事件自身为准(忽略 prefill/prefillType/scene 默认值);
// 新增模式用 prefill 预插 token、用 prefillType 预置类型(两者可同时生效),
// 日期默认今天(today 可注入以便测试);可见性与等级默认值由 scene 决定。
export function initialEventFormValues(
  event: Event | undefined,
  prefill: EventPrefill | undefined,
  prefillType: string | undefined,
  today: string = todayLocalDate(),
  scene: EventScene = 'contact'
): EventFormFields {
  const policy = scenePolicies[scene]
  return {
    happen_at: event?.happen_at ?? today,
    type: event?.type ?? prefillType ?? '',
    summary:
      event?.summary ??
      (prefill ? formatToken(prefill.kind, prefill.id, prefill.label) : ''),
    // 编辑沿用事件当前可见性;新建取场景默认(contact=private, chronicle=public)。
    visibility: event?.visibility ?? policy.defaultVisibility,
    // 0 表示「未选」,chronicle 新建时由用户显式选择。
    importance: event ? event.importance || 0 : (policy.defaultImportance ?? 0),
    tags: event?.tags ?? []
  }
}
