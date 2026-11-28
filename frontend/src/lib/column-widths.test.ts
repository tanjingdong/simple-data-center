import { describe, expect, it } from 'vitest'
import {
  clampColumnWidth,
  COLUMN_MIN_WIDTH,
  INITIAL_COLUMN_WIDTHS,
  layoutWidths,
  resizeWidths,
  tableWidth
} from './column-widths'

describe('clampColumnWidth', () => {
  it('不低于最小宽度', () => {
    expect(clampColumnWidth(10)).toBe(COLUMN_MIN_WIDTH)
  })

  it('高于最小宽度时原样返回', () => {
    expect(clampColumnWidth(180)).toBe(180)
  })

  it('取整像素', () => {
    expect(clampColumnWidth(120.6)).toBe(121)
  })
})

describe('resizeWidths', () => {
  it('把位移加到目标列,其余列不变', () => {
    const next = resizeWidths(INITIAL_COLUMN_WIDTHS, 'position', 40)
    expect(next.position).toBe(INITIAL_COLUMN_WIDTHS.position + 40)
    expect(next.name).toBe(INITIAL_COLUMN_WIDTHS.name)
    expect(next.tags).toBe(INITIAL_COLUMN_WIDTHS.tags)
  })

  it('向左拖动收窄到最小宽度为止', () => {
    const next = resizeWidths(INITIAL_COLUMN_WIDTHS, 'name', -9999)
    expect(next.name).toBe(COLUMN_MIN_WIDTH)
  })

  it('不修改传入的宽度对象', () => {
    const base = { ...INITIAL_COLUMN_WIDTHS }
    resizeWidths(base, 'tags', -40)
    expect(base).toEqual(INITIAL_COLUMN_WIDTHS)
  })
})

describe('tableWidth', () => {
  it('表格宽度 = 各可拖动列 + 固定列宽合计', () => {
    const sum = Object.values(INITIAL_COLUMN_WIDTHS).reduce((a, b) => a + b, 0)
    expect(tableWidth(INITIAL_COLUMN_WIDTHS)).toBe(sum + 40)
  })
})

describe('layoutWidths', () => {
  it('容器更宽时用尾部空白列补足余量,表格铺满容器', () => {
    const natural = tableWidth(INITIAL_COLUMN_WIDTHS)
    const layout = layoutWidths(INITIAL_COLUMN_WIDTHS, natural + 200)
    expect(layout.tableWidth).toBe(natural + 200)
    expect(layout.spacerWidth).toBe(200)
  })

  it('容器更窄时不补空白列,保持自然宽度(由容器横向滚动)', () => {
    const natural = tableWidth(INITIAL_COLUMN_WIDTHS)
    const layout = layoutWidths(INITIAL_COLUMN_WIDTHS, 100)
    expect(layout.tableWidth).toBe(natural)
    expect(layout.spacerWidth).toBe(0)
  })

  it('容器恰好等于自然宽度时空白列为 0', () => {
    const natural = tableWidth(INITIAL_COLUMN_WIDTHS)
    expect(layoutWidths(INITIAL_COLUMN_WIDTHS, natural).spacerWidth).toBe(0)
  })

  it('各列宽度 + 空白列 = 表格宽度', () => {
    const natural = tableWidth(INITIAL_COLUMN_WIDTHS)
    const layout = layoutWidths(INITIAL_COLUMN_WIDTHS, natural + 137)
    expect(natural + layout.spacerWidth).toBe(layout.tableWidth)
  })
})
