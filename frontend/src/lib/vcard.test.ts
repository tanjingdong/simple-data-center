import type { Organization } from '@/schemas/organization-schema'
import { describe, expect, it } from 'vitest'
import {
  buildMixedVCardFile,
  buildOrgVCard,
  buildOrgVCardBytes,
  buildVCard,
  buildVCardBytes,
  buildVCardFile,
  downloadVCard,
  escapeVCardValue,
  isOrgVCardOverLimit,
  isVCardOverLimit
} from './vcard'

describe('escapeVCardValue', () => {
  it('转义反斜杠、分号、换行;逗号不转义', () => {
    expect(escapeVCardValue('a\\b;c,d\ne')).toBe('a\\\\b\\;c,d\\ne')
  })

  it('无特殊字符时原样返回', () => {
    expect(escapeVCardValue('张伟')).toBe('张伟')
  })

  it('空字符串返回空字符串', () => {
    expect(escapeVCardValue('')).toBe('')
  })

  it('CRLF / 裸 CR 规范化为换行转义,不残留原始 CR', () => {
    expect(escapeVCardValue('a\r\nb\rc')).toBe('a\\nb\\nc')
  })
})

import type { PositionSlots } from '@/lib/position-slots'
import type { PersonWithOrg } from '@/services/api-persons'

function makePerson(overrides: Record<string, unknown> = {}): PersonWithOrg {
  return {
    id: 'abc123',
    last_name: '张',
    first_name: '伟',
    gender: '男',
    birthday: '1985-06-15',
    id_card: '11010119850615001X',
    ethnicity: '汉族',
    political_status: '中共党员',
    person_tags: '核心圈,大学同学',
    social_tags: '',
    nickname: '小张',
    mobile: '13812345678',
    office_phone: '01012345678',
    email: 'zhangwei@example.com',
    office_address: '北京市,朝阳区,xx路1号',
    home_address: '',
    trust_level: 4,
    taboo: '讨厌榴莲',
    ...overrides
  } as unknown as PersonWithOrg
}

// 单位/职务改由「任职」事件的并列位次派生,名片只接收位次结果
function makePositions(overrides: Partial<PositionSlots> = {}): PositionSlots {
  return {
    units: ['', '', ''],
    titles: ['', '', ''],
    ...overrides
  }
}

describe('buildVCard', () => {
  it('输出完整字段映射(ORG/TITLE 来自并列位次)', () => {
    const vcard = buildVCard(
      makePerson(),
      makePositions({
        units: ['甲', '乙', '丙'],
        titles: ['局长', '副局长', '']
      })
    )
    const lines = vcard.split('\r\n')
    expect(lines[0]).toBe('BEGIN:VCARD')
    expect(lines[1]).toBe('VERSION:3.0')
    expect(lines[2]).toBe('UID:abc123')
    expect(lines[3]).toBe('N:张;伟;;;')
    expect(lines[4]).toBe('FN:张伟')
    expect(lines[5]).toBe('NICKNAME:小张')
    expect(lines[6]).toBe('TEL;TYPE=CELL,PREF:13812345678')
    expect(lines[7]).toBe('TEL;TYPE=WORK:01012345678')
    expect(lines[8]).toBe('EMAIL;TYPE=INTERNET:zhangwei@example.com')
    expect(lines[9]).toBe('BDAY:1985-06-15')
    expect(lines[10]).toBe('GENDER:M')
    expect(lines[11]).toBe('ORG:甲\\,乙\\,丙')
    expect(lines[12]).toBe('TITLE:局长\\,副局长')
    expect(lines[13]).toBe('ADR;TYPE=WORK:;;北京市,朝阳区,xx路1号;;;;')
    expect(lines[14]).toBe('CATEGORIES:核心圈,大学同学')
    expect(lines[15]).toBe('END:VCARD')
  })

  // R8:多值只在单个属性值内用「转义逗号」\, 连接;
  // 刻意不用 vCard 4.0 的多行 ORG/TITLE(用户明确要求避开这种格式)。
  it('多个单位与多个职务:各拼成一条属性,值内用转义逗号连接', () => {
    const vcard = buildVCard(
      makePerson(),
      makePositions({
        units: ['甲', '乙', '丙'],
        titles: ['局长', '副局长', '']
      })
    )
    expect(vcard).toContain('\r\nORG:甲\\,乙\\,丙\r\n')
    expect(vcard).toContain('\r\nTITLE:局长\\,副局长\r\n')
    // 每条属性只出现一行(不是 4.0 的多行 ORG/TITLE)
    expect(
      vcard.split('\r\n').filter((l) => l.startsWith('ORG:'))
    ).toHaveLength(1)
    expect(
      vcard.split('\r\n').filter((l) => l.startsWith('TITLE:'))
    ).toHaveLength(1)
    // 不得退化成裸逗号分隔(裸逗号在 3.0 里表达不了多值)
    expect(vcard).not.toContain('ORG:甲,乙')
  })

  it('单个单位/单个职务不加分隔符', () => {
    const vcard = buildVCard(
      makePerson(),
      makePositions({ units: ['某局', '', ''], titles: ['局长', '', ''] })
    )
    expect(vcard).toContain('\r\nORG:某局\r\n')
    expect(vcard).toContain('\r\nTITLE:局长\r\n')
    expect(vcard).not.toContain('ORG:某局\\,')
    expect(vcard).not.toContain('TITLE:局长\\,')
  })

  it('空项跳过:只拼接非空位次', () => {
    const vcard = buildVCard(
      makePerson(),
      makePositions({ units: ['甲', '', '丙'], titles: ['', '副局长', ''] })
    )
    expect(vcard).toContain('ORG:甲\\,丙')
    expect(vcard).toContain('TITLE:副局长')
  })

  // 值内逗号:ORG/TITLE 已把 `\,` 用作多值分隔符,值内裸逗号会被客户端解析成额外的一项;
  // 而转义值内逗号又与分隔符冲突(无法区分)。故半角/全角逗号统一规范化为顿号。
  it('单值位次里的逗号规范化为顿号,不输出裸逗号', () => {
    const vcard = buildVCard(
      makePerson(),
      makePositions({
        units: ['甲,乙', '', ''],
        titles: ['局长，副局长', '', '']
      })
    )
    expect(vcard).toContain('\r\nORG:甲、乙\r\n')
    expect(vcard).toContain('\r\nTITLE:局长、副局长\r\n')
    // 裸逗号会破坏「一条属性 = 一组多值」的解析,必须消失
    expect(vcard).not.toContain('甲,乙')
    expect(vcard).not.toContain('局长，副局长')
  })

  it('规范化与多值拼接共存:值内逗号变顿号,位次之间仍是转义逗号', () => {
    const vcard = buildVCard(
      makePerson(),
      makePositions({ units: ['甲,乙', '丙', ''], titles: ['', '', ''] })
    )
    expect(vcard).toContain('\r\nORG:甲、乙\\,丙\r\n')
    expect(vcard).not.toContain('甲,乙')
  })

  it('规范化只作用于 ORG/TITLE:地址与标签里的逗号保持原样', () => {
    const vcard = buildVCard(
      makePerson(),
      makePositions({ units: ['甲,乙', '', ''], titles: ['局长', '', ''] })
    )
    expect(vcard).toContain('ADR;TYPE=WORK:;;北京市,朝阳区,xx路1号;;;;')
    expect(vcard).toContain('CATEGORIES:核心圈,大学同学')
  })

  it('位次全空时不输出 ORG/TITLE', () => {
    const vcard = buildVCard(makePerson(), makePositions())
    expect(vcard).not.toContain('ORG')
    expect(vcard).not.toContain('TITLE')
  })

  // TITLE 现在来自事件纪要的自由文本,可能含分号/换行;不转义会拼出第二条属性、
  // 甚至把 vCard 的行结构切断(与 ORG 同口径,必须 escapeVCardValue)。
  it('TITLE 中的分号与换行被转义,不破坏 vCard 结构', () => {
    const vcard = buildVCard(
      makePerson(),
      makePositions({
        titles: ['副总经理;分管销售', '高级\n工程师', '']
      })
    )
    // 分号 → \;  换行 → \n  多值分隔 → \,;未转义时这里会出现裸的 `;` 与真实换行
    expect(vcard).toContain('TITLE:副总经理\\;分管销售\\,高级\\n工程师')
    // TITLE 仍是一行属性:vCard 的行分隔只能是 CRLF
    expect(
      vcard.split('\r\n').filter((line) => line.startsWith('TITLE:'))
    ).toHaveLength(1)
    expect(vcard).not.toContain('副总经理;分管销售')
  })

  it('不传 positions 时不输出 ORG/TITLE', () => {
    const vcard = buildVCard(makePerson())
    expect(vcard).not.toContain('\r\nORG')
    expect(vcard).not.toContain('\r\nTITLE')
  })

  it('只有单位或只有职务时只输出对应属性', () => {
    const onlyOrg = buildVCard(
      makePerson(),
      makePositions({ units: ['某局', '', ''] })
    )
    expect(onlyOrg).toContain('ORG:某局')
    expect(onlyOrg).not.toContain('TITLE')
    const onlyTitle = buildVCard(
      makePerson(),
      makePositions({ titles: ['', '', '高级工程师'] })
    )
    expect(onlyTitle).not.toContain('ORG')
    expect(onlyTitle).toContain('TITLE:高级工程师')
  })

  it('姓名双空返回空字符串', () => {
    expect(buildVCard(makePerson({ last_name: '', first_name: '' }))).toBe('')
  })

  it('只有姓时 N 与 FN 正常', () => {
    const vcard = buildVCard(makePerson({ last_name: '张', first_name: '' }))
    expect(vcard).toContain('N:张;;;;')
    expect(vcard).toContain('FN:张')
  })

  it('只有名时 N 与 FN 正常', () => {
    const vcard = buildVCard(makePerson({ last_name: '', first_name: '伟' }))
    expect(vcard).toContain('N:;伟;;;')
    expect(vcard).toContain('FN:伟')
  })

  it('gender 女 → GENDER:F,空则跳过', () => {
    expect(buildVCard(makePerson({ gender: '女' }))).toContain('GENDER:F')
    expect(buildVCard(makePerson({ gender: '' }))).not.toContain('GENDER')
  })

  it('标签合并:人脉 + 社会标签逗号连接', () => {
    const vcard = buildVCard(
      makePerson({ person_tags: '核心圈', social_tags: '医疗' })
    )
    expect(vcard).toContain('CATEGORIES:核心圈,医疗')
  })

  it('空字段一律不输出该属性', () => {
    const vcard = buildVCard(
      makePerson({
        nickname: '',
        mobile: '',
        office_phone: '',
        email: '',
        birthday: '',
        office_address: '',
        home_address: ''
      })
    )
    expect(vcard).not.toContain('NICKNAME')
    expect(vcard).not.toContain('BDAY')
    expect(vcard).not.toContain('ADR')
    expect(vcard).not.toContain('ORG')
    // 小米等系统:无手机号也必须输出空值 TEL 行,否则联系人不被导入
    expect(vcard).toContain('\r\nTEL;TYPE=CELL,PREF:\r\n')
    // 无邮箱输出占位邮箱(微信以合规邮箱判定名片,必须非空)
    expect(vcard).toContain('EMAIL;TYPE=INTERNET:EMAIL@信息.缺失')
  })

  it('mobile 为空时输出空值 TEL 行(小米等系统需要)', () => {
    const vcard = buildVCard(makePerson({ mobile: '', office_phone: '' }))
    expect(vcard).toContain('\r\nTEL;TYPE=CELL,PREF:\r\n')
    expect(vcard).not.toContain('TEL;TYPE=WORK')
  })

  it('隐私字段不导出:身份证、政治面貌、信任评级等不在输出中', () => {
    const vcard = buildVCard(makePerson())
    expect(vcard).not.toContain('110101')
    expect(vcard).not.toContain('中共党员')
    expect(vcard).not.toContain('汉族')
    expect(vcard).not.toContain('讨厌榴莲')
    expect(vcard).not.toContain('trust_level')
  })
})

describe('buildVCardFile', () => {
  it('多卡以 CRLF 拼接', () => {
    const file = buildVCardFile([
      makePerson(),
      makePerson({ id: 'def456', first_name: '三' })
    ])
    const count = file.split('BEGIN:VCARD').length - 1
    expect(count).toBe(2)
    expect(file.split('\r\n').at(-1)).toBe('END:VCARD')
  })

  it('传入位次索引时逐人补 ORG/TITLE', () => {
    const file = buildVCardFile(
      [makePerson()],
      new Map([
        [
          'abc123',
          makePositions({ units: ['某局', '', ''], titles: ['高工', '', ''] })
        ]
      ])
    )
    expect(file).toContain('ORG:某局')
    expect(file).toContain('TITLE:高工')
  })

  it('姓名双空的人员被跳过', () => {
    const file = buildVCardFile([
      makePerson(),
      makePerson({ last_name: '', first_name: '' })
    ])
    const count = file.split('BEGIN:VCARD').length - 1
    expect(count).toBe(1)
  })
})

describe('buildVCardBytes / isVCardOverLimit', () => {
  it('中文按 UTF-8 3 字节编码,字节数与手算一致', () => {
    const person = makePerson({
      nickname: '',
      mobile: '',
      office_phone: '',
      email: '',
      birthday: '',
      gender: '',
      office_address: '',
      home_address: '',
      person_tags: '',
      social_tags: ''
    })
    // 基础 ASCII 115 字节 + 「张伟」12 字节(N 行与 FN 行各 6 字节)
    // + 占位邮箱中文 7 字节(信息/缺失各 3)= 134 字节
    expect(buildVCardBytes(person)).toHaveLength(134)
  })

  // R18:二维码与导出的 vCard 必须一致——传入位次时 ORG/TITLE 不得丢失
  it('传入位次时字节含 ORG/TITLE(与导出名片一致)', () => {
    const text = new TextDecoder().decode(
      buildVCardBytes(
        makePerson(),
        makePositions({
          units: ['龙餐馆', '', ''],
          titles: ['局长', '高级工程师', '']
        })
      )
    )
    expect(text).toContain('ORG:龙餐馆')
    expect(text).toContain('TITLE:局长\\,高级工程师')
  })

  it('姓名双空时返回空字节数组', () => {
    const bytes = buildVCardBytes(makePerson({ last_name: '', first_name: '' }))
    expect(bytes).toHaveLength(0)
  })

  it('正常联系人不超限', () => {
    expect(isVCardOverLimit(makePerson())).toBe(false)
  })

  it('超长文本(长地址+大量标签)超限', () => {
    const person = makePerson({
      office_address: '北京市朝阳区xx路1号院'.repeat(100),
      person_tags: Array.from({ length: 60 }, (_, i) => `标签${i}`).join(','),
      social_tags: ''
    })
    expect(isVCardOverLimit(person)).toBe(true)
  })

  it('恰好等于 2953 字节不超限(≤ 判定)', () => {
    // 逐字符补齐 person_tags 使 vCard 总字节数恰好等于上限(每字符 1 字节,必达)
    let person = makePerson({
      nickname: '',
      mobile: '',
      office_phone: '',
      email: '',
      birthday: '',
      gender: '',
      office_address: '',
      home_address: '',
      person_tags: '',
      social_tags: ''
    })
    for (
      let i = 1;
      new TextEncoder().encode(buildVCard(person)).length < 2953;
      i++
    ) {
      person = { ...person, person_tags: 'a'.repeat(i) }
    }
    expect(buildVCardBytes(person)).toHaveLength(2953)
    expect(isVCardOverLimit(person)).toBe(false)
  })
})

function makeOrg(overrides: Record<string, unknown> = {}): Organization {
  return {
    id: 'orgs00000000001',
    name: '市第一人民医院',
    search_text: '市第一人民医院',
    type: '医疗机构,三甲',
    importance_level: 4,
    phone: '010-88886666',
    email: 'contact@hospital.cn',
    map: 'https://map.example.com/x',
    address: '北京市朝阳区xx路1号',
    notes: '三级甲等',
    ...overrides
  } as unknown as Organization
}

describe('buildOrgVCard', () => {
  it('全字段输出自指公司卡', () => {
    expect(buildOrgVCard(makeOrg())).toBe(
      [
        'BEGIN:VCARD',
        'VERSION:3.0',
        'UID:orgs00000000001',
        'N:;市第一人民医院;;;',
        'FN:市第一人民医院',
        'ORG:市第一人民医院',
        'TEL;TYPE=WORK,PREF:010-88886666',
        'EMAIL;TYPE=INTERNET:contact@hospital.cn',
        'ADR;TYPE=WORK:;;北京市朝阳区xx路1号;;;;',
        'URL:https://map.example.com/x',
        'NOTE:三级甲等',
        'CATEGORIES:医疗机构,三甲',
        'X-ABShowAs:COMPANY',
        'END:VCARD'
      ].join('\r\n')
    )
  })

  it('只有名称时仍输出空电话行与占位邮箱', () => {
    const vcard = buildOrgVCard(
      makeOrg({
        type: '',
        phone: '',
        email: '',
        map: '',
        address: '',
        notes: ''
      })
    )
    expect(vcard.split('\r\n')).toEqual([
      'BEGIN:VCARD',
      'VERSION:3.0',
      'UID:orgs00000000001',
      'N:;市第一人民医院;;;',
      'FN:市第一人民医院',
      'ORG:市第一人民医院',
      'TEL;TYPE=WORK,PREF:',
      'EMAIL;TYPE=INTERNET:EMAIL@信息.缺失',
      'X-ABShowAs:COMPANY',
      'END:VCARD'
    ])
  })

  it('名称中的分号、反斜杠、换行被转义且不切断行结构', () => {
    const vcard = buildOrgVCard(makeOrg({ name: '甲;乙\\丙\n丁' }))
    expect(vcard).toContain('N:;甲\\;乙\\\\丙\\n丁;;;')
    expect(vcard.split('\r\n').filter((l) => l.startsWith('N:'))).toHaveLength(
      1
    )
    expect(
      vcard.split('\r\n').filter((l) => l.startsWith('ORG:'))
    ).toHaveLength(1)
  })

  it('类型按半角/全角逗号拆分,空段被丢弃', () => {
    expect(buildOrgVCard(makeOrg({ type: '医疗机构，三甲' }))).toContain(
      '\r\nCATEGORIES:医疗机构,三甲\r\n'
    )
    expect(buildOrgVCard(makeOrg({ type: ' 医疗机构 ,  , 三甲 ' }))).toContain(
      '\r\nCATEGORIES:医疗机构,三甲\r\n'
    )
  })

  it('不导出内部评级与 search_text', () => {
    const vcard = buildOrgVCard(makeOrg({ importance_level: 5 }))
    expect(vcard).not.toMatch(/^\s*5\s*$/m)
    expect(vcard).not.toContain('search_text')
  })

  it('名称为空白时返回空串', () => {
    expect(buildOrgVCard(makeOrg({ name: '   ' }))).toBe('')
  })

  it('名称/电话/邮箱首尾空白裁掉后输出', () => {
    const vcard = buildOrgVCard(
      makeOrg({
        name: ' 市第一人民医院 ',
        phone: ' 010-88886666 ',
        email: ' contact@hospital.cn '
      })
    )
    expect(vcard).toContain('\r\nN:;市第一人民医院;;;\r\n')
    expect(vcard).toContain('\r\nFN:市第一人民医院\r\n')
    expect(vcard).toContain('\r\nORG:市第一人民医院\r\n')
    expect(vcard).toContain('\r\nTEL;TYPE=WORK,PREF:010-88886666\r\n')
    expect(vcard).toContain('\r\nEMAIL;TYPE=INTERNET:contact@hospital.cn\r\n')
  })

  it('电话/邮箱仅含空白时视为缺失:空 TEL 行 + 占位邮箱', () => {
    const lines = buildOrgVCard(makeOrg({ phone: '   ', email: '   ' })).split(
      '\r\n'
    )
    expect(lines).toContain('TEL;TYPE=WORK,PREF:')
    expect(lines).toContain('EMAIL;TYPE=INTERNET:EMAIL@信息.缺失')
  })

  it('NOTE 中的 CRLF / 裸 CR 规范化为 \\n,不切断行结构', () => {
    const vcard = buildOrgVCard(makeOrg({ notes: '第一行\r\n第二行\r第三行' }))
    expect(vcard).toContain('\r\nNOTE:第一行\\n第二行\\n第三行\r\n')
    const noteLines = vcard.split('\r\n').filter((l) => l.startsWith('NOTE:'))
    expect(noteLines).toHaveLength(1)
    // NOTE 行内不得残留原始 CR
    expect(noteLines[0]).not.toContain('\r')
  })

  it('URL 原样输出(分号不转义),只去掉 CR/LF', () => {
    const vcard = buildOrgVCard(makeOrg({ map: 'https://map.example.com/a;b' }))
    expect(vcard).toContain('\r\nURL:https://map.example.com/a;b\r\n')
    expect(vcard).not.toContain('a\\;b')
    expect(
      buildOrgVCard(makeOrg({ map: 'https://map.example.com/x\r\ny' }))
    ).toContain('\r\nURL:https://map.example.com/xy\r\n')
  })

  it('备注超长判定超限,正常组织不超限', () => {
    expect(isOrgVCardOverLimit(makeOrg())).toBe(false)
    expect(isOrgVCardOverLimit(makeOrg({ notes: 'x'.repeat(3000) }))).toBe(true)
    expect(buildOrgVCardBytes(makeOrg()).length).toBeGreaterThan(0)
  })
})

describe('downloadVCard', () => {
  it('内容为空(全部记录姓名空白)时返回 false,不触发下载', () => {
    expect(
      downloadVCard({
        persons: [makePerson({ last_name: '', first_name: '' })],
        orgs: [makeOrg({ name: '  ' })]
      })
    ).toBe(false)
  })
})

describe('buildMixedVCardFile', () => {
  it('人员卡在前、组织卡在后', () => {
    const file = buildMixedVCardFile(
      [makePerson({ last_name: '张', first_name: '三' })],
      [makeOrg()],
      new Map([
        [
          'abc123',
          makePositions({ units: ['甲', '', ''], titles: ['局长', '', ''] })
        ]
      ])
    )
    const cards = file.split('BEGIN:VCARD').slice(1)
    expect(cards).toHaveLength(2)
    expect(cards[0]).toContain('FN:张三')
    expect(cards[0]).toContain('ORG:甲')
    expect(cards[1]).toContain('ORG:市第一人民医院')
  })

  it('空人员卡与空组织卡被过滤', () => {
    expect(
      buildMixedVCardFile(
        [makePerson({ last_name: '', first_name: '' })],
        [makeOrg({ name: '  ' })]
      )
    ).toBe('')
  })
})
