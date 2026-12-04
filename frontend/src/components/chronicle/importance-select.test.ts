import React from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import ImportanceSelect from './importance-select'

describe('ImportanceSelect', () => {
  it('已选等级在触发按钮上显示颜色点与文案', () => {
    const html = renderToStaticMarkup(
      React.createElement(ImportanceSelect, {
        value: 4,
        onChange: () => {}
      })
    )
    expect(html).toContain('档案级事件')
    expect(html).toContain('bg-amber-500')
  })

  it('未选时显示占位且不带色点', () => {
    const html = renderToStaticMarkup(
      React.createElement(ImportanceSelect, {
        value: 0,
        onChange: () => {}
      })
    )
    expect(html).toContain('请选择')
    expect(html).not.toContain('bg-amber-500')
  })
})
