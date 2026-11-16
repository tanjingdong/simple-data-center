import type { PersonWithOrg } from '@/services/api-persons'

// 备选人员展示信息:姓名 + 昵称,供 @提及候选与社会关系选择器共用。
// label 固定为「姓+名」——@ 提及插入正文用它,昵称仅展示。
// 单位已改由 events 派生,候选展示不参与派生,因此不再提供单位字段
// (曾经保留恒空串的 orgName 字段,调用方仍写渲染分支,属死字段,已删除)。
export interface PersonCandidateDisplay {
  label: string
  nickname: string
}

export function buildPersonCandidateDisplay(
  person: PersonWithOrg
): PersonCandidateDisplay {
  return {
    label: `${person.last_name}${person.first_name}`,
    nickname: person.nickname || ''
  }
}
