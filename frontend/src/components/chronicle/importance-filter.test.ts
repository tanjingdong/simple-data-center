import React from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import ImportanceFilter from './importance-filter'

describe('ImportanceFilter', () => {
  it('已选等级在触发按钮上逐项显示颜色与名称', () => {
    const html = renderToStaticMarkup(
      React.createElement(ImportanceFilter, {
        value: [4, 2],
        onChange: () => {}
      })
    )
    expect(html).toContain('档案级')
    expect(html).toContain('记录级')
    expect(html).toContain('bg-amber-500')
    expect(html).toContain('bg-slate-400')
  })

  it('未选时显示「全部」', () => {
    const html = renderToStaticMarkup(
      React.createElement(ImportanceFilter, {
        value: [],
        onChange: () => {}
      })
    )
    expect(html).toContain('全部')
    expect(html).not.toContain('bg-amber-500')
  })
})
