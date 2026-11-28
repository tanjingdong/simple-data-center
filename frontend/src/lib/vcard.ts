// vCard 3.0 属性值转义:顺序固定(反斜杠 → 分号 → 换行),避免二次转义。
// 换行先统一 CRLF/CR → LF:否则原始 CR 会留在行内,切断 vCard 的行结构。
// 分号必须转义(N/ORG/ADR 结构化分隔符)。
// 逗号在这里一律**不**转义:微信等解析器不还原 `\,`,转义会让名片里残留反斜杠(2026-08-09 实测)。
// 但 ORG/TITLE 的并列位次把 `\,` 用作多值分隔符(见 joinPositionValues),
// 同一属性值内的裸逗号就无法再区分「分隔符」与「值内字符」——
// 因此位次值内的 `,` / `，` 在拼装前统一规范化为 `、`(中文顿号,等价写法),不做转义;
// 其它字段(FN/N/TEL/CATEGORIES 等)没有这个冲突,逗号保持原样。
export function escapeVCardValue(value: string): string {
  return value
    .replace(/\r\n?/g, '\n')
    .replace(/\\/g, '\\\\')
    .replace(/;/g, '\\;')
    .replace(/\n/g, '\\n')
}

import type { PositionSlots } from '@/lib/position-slots'
import type { Organization } from '@/schemas/organization-schema'
import type { PersonWithOrg } from '@/services/api-persons'

// 位次值规范化:去首尾空白,并把半角/全角逗号统一为顿号。
// 原因见文件头:ORG/TITLE 已把 `\,` 用作多值分隔符,值内逗号会被客户端解析成额外的一项,
// 而转义值内逗号又会与分隔符冲突(无法区分),故改用中文顿号这一等价写法。
function normalizePositionValue(value: string): string {
  return value.trim().replace(/[,，]/g, '、')
}

// 并列位次 → 单条多值属性的值(R8)。
// 每位次先规范化(normalizePositionValue)再转义;空位次过滤后:
// 一个不剩返回 ''(调用方不输出该行);单项不加分隔符;
// 多项在**同一属性值内**用「转义逗号」`\,` 连接。
// 刻意不输出 vCard 4.0 那种「同一属性多行 ORG/TITLE」——用户明确要求避开该格式。
function joinPositionValues(values: readonly string[]): string {
  return values
    .map((value) => normalizePositionValue(value))
    .filter(Boolean)
    .map(escapeVCardValue)
    .join('\\,')
}

// 单条 vCard 生成;姓名双空返回 ''(调用方跳过)。
// 单位/职务不再是 persons 字段,由调用方传入「任职」事件的并列位次派生结果;
// 不传或位次全空则不输出 ORG/TITLE。
export function buildVCard(
  person: PersonWithOrg,
  positions?: PositionSlots
): string {
  const last = person.last_name
  const first = person.first_name
  const fullName = `${last}${first}`
  if (!fullName) return ''

  const lines: string[] = ['BEGIN:VCARD', 'VERSION:3.0', `UID:${person.id}`]
  lines.push(`N:${escapeVCardValue(last)};${escapeVCardValue(first)};;;`)
  lines.push(`FN:${escapeVCardValue(fullName)}`)
  if (person.nickname) {
    lines.push(`NICKNAME:${escapeVCardValue(person.nickname)}`)
  }
  if (person.mobile) {
    lines.push(`TEL;TYPE=CELL,PREF:${escapeVCardValue(person.mobile)}`)
  } else {
    // 小米等系统:无手机号也必须输出空值 TEL 行,否则联系人不被导入
    lines.push('TEL;TYPE=CELL,PREF:')
  }
  if (person.office_phone) {
    lines.push(`TEL;TYPE=WORK:${escapeVCardValue(person.office_phone)}`)
  }
  if (person.email) {
    lines.push(`EMAIL;TYPE=INTERNET:${escapeVCardValue(person.email)}`)
  } else {
    // 微信扫码以「存在合规邮箱(xx@xx.xx,含中文域名)」判定名片并启动添加联系人;
    // 无邮箱联系人输出占位邮箱保证微信可识别(实测:空 EMAIL 行无效,必须有值)。
    // 微信解析多 EMAIL 行时忽略值含分号的行、取最后一行,且不识别 TYPE 参数——本输出恒单行无分号,天然符合。
    lines.push('EMAIL;TYPE=INTERNET:EMAIL@信息.缺失')
  }
  if (person.birthday) {
    lines.push(`BDAY:${person.birthday}`)
  }
  if (person.gender === '男') lines.push('GENDER:M')
  if (person.gender === '女') lines.push('GENDER:F')
  // 单位1-3 / 职务1-3 各拼成一条多值属性;空位次跳过,全空不输出该行
  const org = joinPositionValues(positions?.units ?? [])
  if (org) {
    lines.push(`ORG:${org}`)
  }
  const title = joinPositionValues(positions?.titles ?? [])
  if (title) {
    lines.push(`TITLE:${title}`)
  }
  if (person.office_address) {
    lines.push(`ADR;TYPE=WORK:;;${escapeVCardValue(person.office_address)};;;;`)
  }
  if (person.home_address) {
    lines.push(`ADR;TYPE=HOME:;;${escapeVCardValue(person.home_address)};;;;`)
  }
  // 标签按逗号拆分逐项转义,再以逗号连接(逗号是 CATEGORIES 的多值分隔符)
  const tags = [
    ...person.person_tags.split(','),
    ...person.social_tags.split(',')
  ]
    .map((t) => t.trim())
    .filter(Boolean)
  if (tags.length) {
    lines.push(`CATEGORIES:${tags.map(escapeVCardValue).join(',')}`)
  }
  lines.push('END:VCARD')
  return lines.join('\r\n')
}

// 多卡拼接,空卡过滤;positionIndex 为「人员 id → 并列位次」
export function buildVCardFile(
  persons: PersonWithOrg[],
  positionIndex?: Map<string, PositionSlots>
): string {
  return persons
    .map((person) => buildVCard(person, positionIndex?.get(person.id)))
    .filter(Boolean)
    .join('\r\n')
}

// 人员 + 组织混合拼接:人员卡在前、组织卡在后,空卡过滤;positionIndex 为「人员 id → 并列位次」
export function buildMixedVCardFile(
  persons: PersonWithOrg[],
  orgs: Organization[],
  positionIndex?: Map<string, PositionSlots>
): string {
  return [
    ...persons.map((person) =>
      buildVCard(person, positionIndex?.get(person.id))
    ),
    ...orgs.map((org) => buildOrgVCard(org))
  ]
    .filter(Boolean)
    .join('\r\n')
}

import { dateToString } from './date-convert'

// 人员 + 组织混合导出;返回是否真的生成了文件(false = 内容为空,未下载)。
// Blob 默认输出 UTF-8 无 BOM;文件名含日期(无横线)避免覆盖
export function downloadVCard(
  input: { persons: PersonWithOrg[]; orgs: Organization[] },
  positionIndex?: Map<string, PositionSlots>
): boolean {
  const content = buildMixedVCardFile(input.persons, input.orgs, positionIndex)
  // 空内容直接返回,避免下载空文件
  if (!content) return false
  const blob = new Blob([content], { type: 'text/vcard;charset=utf-8' })
  const url = URL.createObjectURL(blob)
  const a = document.createElement('a')
  a.href = url
  a.download = `PIM通讯录-${dateToString().replaceAll('-', '')}.vcf`
  document.body.appendChild(a)
  a.click()
  a.remove()
  URL.revokeObjectURL(url)
  return true
}

// 二维码容量上限:v40 + 纠错级别 L 的最大字节容量(byte mode)
export const VCARD_QR_MAX_BYTES = 2953

// vCard 字符串的 UTF-8 字节数组:二维码编码输入,也是容量校验的依据
// 位次由事件派生,与导出名片同源,保证二维码内容不丢 ORG/TITLE
export function buildVCardBytes(
  person: PersonWithOrg,
  positions?: PositionSlots
): Uint8Array {
  return new TextEncoder().encode(buildVCard(person, positions))
}

// 判断该联系人的 vCard 是否超出二维码容量上限(超出则二维码无法生成)
export function isVCardOverLimit(
  person: PersonWithOrg,
  positions?: PositionSlots
): boolean {
  return buildVCardBytes(person, positions).length > VCARD_QR_MAX_BYTES
}

// 组织联系人生成自指公司卡:N/FN/ORG 同为组织名称,名称为空白返回 ''(调用方跳过)。
// 内部字段(importance_level、search_text)一律不导出。
export function buildOrgVCard(org: Organization): string {
  // 空白值等同于缺失:否则 `'   '` 会输出带空白的 TEL/EMAIL,破坏占位邮箱的识别
  const name = org.name.trim()
  if (!name) return ''
  const phone = org.phone.trim()
  const email = org.email.trim()

  const escapedName = escapeVCardValue(name)
  const lines: string[] = [
    'BEGIN:VCARD',
    'VERSION:3.0',
    `UID:${org.id}`,
    `N:;${escapedName};;;`,
    `FN:${escapedName}`,
    `ORG:${escapedName}`
  ]
  if (phone) {
    lines.push(`TEL;TYPE=WORK,PREF:${escapeVCardValue(phone)}`)
  } else {
    // 与人员卡同口径:无电话也输出空值行,否则部分系统不导入该条目
    lines.push('TEL;TYPE=WORK,PREF:')
  }
  if (email) {
    lines.push(`EMAIL;TYPE=INTERNET:${escapeVCardValue(email)}`)
  } else {
    // 无此占位邮箱会导致红米手机等自带相机扫描功能无法识别(与人员卡 2026-08-09 实测结论一致)
    lines.push('EMAIL;TYPE=INTERNET:EMAIL@信息.缺失')
  }
  if (org.address) {
    lines.push(`ADR;TYPE=WORK:;;${escapeVCardValue(org.address)};;;;`)
  }
  // URL 按规范原样输出(仅去掉 CR/LF,防止切断行结构);转义会破坏含 `;` 的合法 URI
  const map = org.map.replace(/[\r\n]/g, '')
  if (map) {
    lines.push(`URL:${map}`)
  }
  if (org.notes) {
    lines.push(`NOTE:${escapeVCardValue(org.notes)}`)
  }
  // 类型按半角/全角逗号拆分,trim 后丢空段,再逐项转义并以逗号连接(CATEGORIES 多值分隔符)
  const types = org.type
    .split(/[,，]/)
    .map((t) => t.trim())
    .filter(Boolean)
  if (types.length) {
    lines.push(`CATEGORIES:${types.map(escapeVCardValue).join(',')}`)
  }
  // Apple 扩展:iOS 识别为公司而非人名;其余导入器忽略未知属性
  lines.push('X-ABShowAs:COMPANY')
  lines.push('END:VCARD')
  return lines.join('\r\n')
}

// 与人员卡同构:vCard 字符串的 UTF-8 字节数组,二维码编码输入与容量校验依据
export function buildOrgVCardBytes(org: Organization): Uint8Array {
  return new TextEncoder().encode(buildOrgVCard(org))
}

// 判断该组织的 vCard 是否超出二维码容量上限(超出则二维码无法生成)
export function isOrgVCardOverLimit(org: Organization): boolean {
  return buildOrgVCardBytes(org).length > VCARD_QR_MAX_BYTES
}
