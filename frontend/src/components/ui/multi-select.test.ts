import React from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import MultiSelect from './multi-select'

describe('MultiSelect', () => {
  it('已选值同时显示标签与颜色点', () => {
    const html = renderToStaticMarkup(
      React.createElement(MultiSelect, {
        options: ['4', '2'],
        labels: { '4': '档案级', '2': '记录级' },
        dots: { '4': 'bg-amber-500', '2': 'bg-slate-400' },
        value: ['4'],
        onValueChange: () => {}
      })
    )
    expect(html).toContain('档案级')
    expect(html).toContain('bg-amber-500')
    expect(html).not.toContain('记录级')
  })

  it('未选值时显示占位文案', () => {
    const html = renderToStaticMarkup(
      React.createElement(MultiSelect, {
        options: ['4'],
        value: [],
        placeholder: '全部',
        onValueChange: () => {}
      })
    )
    expect(html).toContain('全部')
  })
})
