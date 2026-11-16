// 提及下拉「快速新建联系人」把 @query 预填进「姓」「名」两栏的拆分规则。
//
// 规则(目标:尽量少让用户改字,同时不静默写错姓名):
//  1. 去首尾空白;空串 → 两栏都空(由「姓」「名」必填校验提示);
//  2. 含空白(如「张 三」「John Smith」)→ 按第一个空白切开:前段归姓,后段归名;
//  3. 单字 → 归姓、「名」留空——单字无法判定是姓还是名,宁可让必填校验提醒补全,
//     也不要猜测后把对方的姓填进「名」;
//  4. 两字及以上 → 首字归姓、其余归名。中文单字姓占绝对多数;复姓(欧阳/司马)
//     会被拆成「欧」+「阳锋」,由用户在弹窗里手动改。
// 口径说明:提及候选的 label 也是「姓+名」直接拼接(见 buildPersonCandidateDisplay),
// 所以这里拆出来的两栏拼回去就是用户当初输入的 @query。
export interface PersonDefaultName {
  last_name: string
  first_name: string
}

export function splitPersonDefaultName(name: string): PersonDefaultName {
  const trimmed = name.trim()
  if (!trimmed) return { last_name: '', first_name: '' }

  const parts = trimmed.split(/\s+/)
  if (parts.length > 1) {
    return { last_name: parts[0], first_name: parts.slice(1).join(' ') }
  }

  const chars = Array.from(trimmed)
  if (chars.length === 1) return { last_name: chars[0], first_name: '' }
  return { last_name: chars[0], first_name: chars.slice(1).join('') }
}
