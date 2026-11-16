import { parseTokens } from '@/lib/event-tokens'
import type { Event } from '@/schemas/event-schema'

// 关系 Tab 的聚合纯函数,口径见
// docs/superpowers/specs/2026-11-16-social-events-abstraction-design.md §4.3(人脉)/§4.4(共事):
//  - 人脉:与本人出现在同一事件里的其他人,按对端聚合(组织 token 不进人脉块)
//  - 共事:与本人任职过同一组织的人,按组织分组(不看在职时间重叠)
// 只依赖 token 的 kind/id/label 与 happen_at;空输入返回空数组,绝不抛错。
//
// 显示名口径:同一对象(label)取**首次出现**那条事件的 token 名;调用方按 happen_at
// 倒序传入时即最新名。人脉的 lastEvent 另按 happen_at 取最大(同日取输入靠前)。

export type PeerSummary = {
  personId: string
  label: string
  lastEvent: Event
  count: number
}

export type ColleagueGroup = {
  orgId: string
  orgLabel: string
  peers: Array<{ personId: string; label: string; lastEvent: Event }>
}

// happen_at 为 'yyyy-MM-dd',可直接按字符串比较先后
function isLater(candidate: Event, current: Event): boolean {
  return candidate.happen_at > current.happen_at
}

// happen_at 倒序
function compareByHappenAtDesc(a: Event, b: Event): number {
  if (a.happen_at === b.happen_at) return 0
  return a.happen_at > b.happen_at ? -1 : 1
}

// 显示名升序(中文按拼音)
function compareByLabel(a: string, b: string): number {
  return a.localeCompare(b, 'zh-Hans-CN')
}

// 人脉:逐事件收集「非本人」的 p token,同一事件内同一人只计 1 次,
// 按对端聚合出 { personId, label, lastEvent, count }。
// 结果按 lastEvent.happen_at 倒序、同日期按 label 升序。
//
// 前置条件(调用方职责):入参 events 必须**已按本人反查过滤**
// (即 `summary~'[[p:<selfId>|'`,见 buildPersonFilter)。本函数不再逐事件校验
// 本人 token 是否存在,传入未过滤的事件会把与本人无关的人也串进人脉。
export function buildPeerSummaries(
  events: Event[],
  selfId: string
): PeerSummary[] {
  const index = new Map<string, PeerSummary>()

  for (const event of events) {
    // 同一事件内重复提及同一人只计 1 次
    const mentioned = new Set<string>()
    for (const token of parseTokens(event.summary)) {
      if (token.kind !== 'p' || token.id === selfId) continue
      if (mentioned.has(token.id)) continue
      mentioned.add(token.id)

      const current = index.get(token.id)
      if (!current) {
        index.set(token.id, {
          personId: token.id,
          label: token.label,
          lastEvent: event,
          count: 1
        })
        continue
      }

      current.count += 1
      if (isLater(event, current.lastEvent)) current.lastEvent = event
    }
  }

  return [...index.values()].sort(
    (a, b) =>
      compareByHappenAtDesc(a.lastEvent, b.lastEvent) ||
      compareByLabel(a.label, b.label)
  )
}

// 共事:1) 先从「含本人 p token」的事件收集本人任职过的组织;
// 2) 再扫全部事件,凡含这些组织 token 且含非本人 p token 的,按组织分组追加对端。
// 不做类型过滤(调用方传入的已是任职事件);本人没去过的组织不产生分组。
// 组内按 personId 去重;组按人数降序、同人数按 orgLabel 升序。
// 对端的 lastEvent 取该对端在**该组织下**的最新任职事件(同日取输入中靠前的那条)。
export function buildColleagueGroups(
  employmentEvents: Event[],
  selfId: string
): ColleagueGroup[] {
  // 1) 本人任职过的组织:orgId → 显示名
  const selfOrgs = new Map<string, string>()
  for (const event of employmentEvents) {
    const tokens = parseTokens(event.summary)
    if (!tokens.some((t) => t.kind === 'p' && t.id === selfId)) continue
    for (const token of tokens) {
      if (token.kind !== 'o' || selfOrgs.has(token.id)) continue
      selfOrgs.set(token.id, token.label)
    }
  }
  if (selfOrgs.size === 0) return []

  // 2) 组织 → (personId → { 显示名, 该对端在该组织下的最新任职事件 })
  //    Map 保序即「按事件扫描顺序首次出现」;显示名取首次出现那条的 token 名
  const peerIndex = new Map<
    string,
    Map<string, { label: string; lastEvent: Event }>
  >()
  for (const event of employmentEvents) {
    const orgIds = new Set<string>()
    const personLabels = new Map<string, string>()
    for (const token of parseTokens(event.summary)) {
      if (token.kind === 'o') {
        if (selfOrgs.has(token.id)) orgIds.add(token.id)
        continue
      }
      // 本人不进共事;同事件内同一人只取首次出现的 token
      if (token.id === selfId || personLabels.has(token.id)) continue
      personLabels.set(token.id, token.label)
    }
    if (orgIds.size === 0 || personLabels.size === 0) continue

    for (const orgId of orgIds) {
      let group = peerIndex.get(orgId)
      if (!group) {
        group = new Map<string, { label: string; lastEvent: Event }>()
        peerIndex.set(orgId, group)
      }
      for (const [personId, label] of personLabels) {
        const current = group.get(personId)
        if (!current) {
          group.set(personId, { label, lastEvent: event })
        } else if (isLater(event, current.lastEvent)) {
          current.lastEvent = event
        }
      }
    }
  }

  const groups: ColleagueGroup[] = []
  for (const [orgId, group] of peerIndex) {
    groups.push({
      orgId,
      orgLabel: selfOrgs.get(orgId) ?? '',
      peers: [...group].map(([personId, peer]) => ({
        personId,
        label: peer.label,
        lastEvent: peer.lastEvent
      }))
    })
  }

  return groups.sort(
    (a, b) =>
      b.peers.length - a.peers.length || compareByLabel(a.orgLabel, b.orgLabel)
  )
}
