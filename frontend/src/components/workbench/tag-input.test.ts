import React from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import TagInput from './tag-input'

describe('TagInput', () => {
  it('把标签渲染成 #chip', () => {
    const html = renderToStaticMarkup(
      React.createElement(TagInput, {
        value: ['党建', '表彰'],
        onChange: () => {}
      })
    )
    expect(html).toContain('#党建')
    expect(html).toContain('#表彰')
    expect(html).toContain('添加标签')
  })

  it('空标签列表只渲染输入框', () => {
    const html = renderToStaticMarkup(
      React.createElement(TagInput, { value: [], onChange: () => {} })
    )
    expect(html).not.toContain('#')
    expect(html).toContain('添加标签')
  })
})
