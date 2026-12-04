import React from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import ChroniclePagination from './chronicle-pagination'

function render(overrides: Record<string, unknown> = {}): string {
  return renderToStaticMarkup(
    React.createElement(ChroniclePagination, {
      page: 2,
      pageSize: 200,
      total: 450,
      totalPages: 3,
      onPageChange: () => {},
      onPageSizeChange: () => {},
      ...overrides
    })
  )
}

describe('ChroniclePagination', () => {
  it('显示页码、总条数与每页条数选择器', () => {
    const html = render()
    expect(html).toContain('第 2 / 3 页')
    expect(html).toContain('共 450 条')
    expect(html).toContain('role="combobox"')
  })

  it('首页禁用上一页,末页禁用下一页', () => {
    expect(render({ page: 1 })).toContain('disabled')
    const last = render({ page: 3 })
    expect(last).toContain('disabled')
  })

  it('只有一页时两个按钮都禁用', () => {
    const html = render({ page: 1, totalPages: 1, total: 120 })
    expect(html.match(/disabled=/g)?.length).toBe(2)
  })
})
