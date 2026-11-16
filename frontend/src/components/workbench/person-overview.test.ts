import type { PositionSlots } from '@/lib/position-slots'
import { personResponseSchema, type Person } from '@/schemas/person-schema'
import React from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import PersonOverview from './person-overview'

const PID = 'pers00000000001'

const EMPTY_POSITIONS: PositionSlots = {
  units: ['', '', ''],
  titles: ['', '', '']
}

// personResponseSchema 的文本字段都有 .catch(''),只给身份字段即可得到「全空」的人
function makePerson(overrides: Partial<Person> = {}): Person {
  return personResponseSchema.parse({
    id: PID,
    last_name: '张',
    first_name: '三',
    ...overrides
  })
}

function renderOverview(
  person: Person,
  positions: PositionSlots = EMPTY_POSITIONS
): string {
  return renderToStaticMarkup(
    React.createElement(PersonOverview, { person, positions })
  )
}

// R2 交错顺序:单位1、职务1、单位2、职务2、单位3、职务3
const POSITION_LABELS = ['单位1', '职务1', '单位2', '职务2', '单位3', '职务3']

const ALL_LABELS = [
  '性别',
  '生日',
  '民族',
  '血型',
  '生肖',
  '籍贯',
  '出生地',
  '政治面貌',
  ...POSITION_LABELS,
  '法人信息',
  '手机号',
  '办公座机',
  '邮箱',
  '办公地址',
  '住宅地址',
  '人脉标签',
  '社会标签',
  '兴趣爱好',
  '子女信息',
  '禁忌',
  '关注'
]

describe('PersonOverview 空值占位', () => {
  it('字段为空时仍渲染每一行，并全部显示「—」占位', () => {
    const html = renderOverview(makePerson())

    for (const label of ALL_LABELS) expect(html).toContain(label)
    // 字段行全部占位:行不再因空值消失
    expect(html.match(/—/g) ?? []).toHaveLength(ALL_LABELS.length)
    // 行已恒常渲染,旧的「暂无内容」兜底不再出现
    expect(html).not.toContain('暂无内容')
  })

  it('标签行为空时同样占位，不渲染空徽章容器', () => {
    const html = renderOverview(makePerson({ person_tags: ',,,' }))

    expect(html).toContain('人脉标签')
    expect(html).toMatch(/人脉标签<\/span><span[^>]*>—<\/span>/)
  })

  // R9:位次区块固定六行,空值也占位、不隐藏;且只读(无输入框/按钮)
  it('单位1-3 与 职务1-3 六行恒常渲染且只读，空值显示占位', () => {
    const html = renderOverview(makePerson())

    for (const label of POSITION_LABELS) expect(html).toContain(label)
    // 概况不承担录入交互:六行没有输入框/按钮
    expect(html).not.toContain('<input')
    expect(html).not.toContain('<button')
  })

  // R2:六行改为交错顺序(单位1、职务1、单位2、职务2、单位3、职务3),仍固定渲染
  it('单位/职务六行按交错顺序渲染', () => {
    const html = renderOverview(makePerson())

    const offsets = POSITION_LABELS.map((label) => {
      const offset = html.indexOf(label)
      expect(offset).toBeGreaterThanOrEqual(0)
      return offset
    })
    // 交错顺序 ⇔ 各标签在 HTML 中的出现位置严格递增
    expect(offsets).toEqual([...offsets].sort((a, b) => a - b))
    expect(offsets[0]).toBeLessThan(offsets[1]) // 单位1 < 职务1
    expect(offsets[2]).toBeLessThan(offsets[3]) // 单位2 < 职务2
    expect(offsets[1]).toBeLessThan(offsets[2]) // 职务1 < 单位2
  })

  it('有值时显示值本身，不再显示占位', () => {
    const html = renderOverview(
      makePerson({
        gender: '男',
        mobile: '13800000000',
        person_tags: '朋友,同事'
      }),
      {
        units: ['甲局', '', '丙局'],
        titles: ['局长', '副局长', '']
      }
    )

    for (const text of [
      '男',
      '13800000000',
      '朋友',
      '同事',
      '甲局',
      '丙局',
      '局长',
      '副局长'
    ])
      expect(html).toContain(text)

    // 7 行有值(性别 / 手机号 / 人脉标签 / 单位1 / 单位3 / 职务1 / 职务2),其余仍占位
    expect(html.match(/—/g) ?? []).toHaveLength(ALL_LABELS.length - 7)
  })
})
