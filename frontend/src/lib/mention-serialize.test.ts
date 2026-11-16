import { describe, expect, it } from 'vitest'
import { buildInitialContent, htmlToTokenText } from './mention-serialize'

const PID = 'abc123456789012' // 15 位 PocketBase id
const PID2 = 'bbb222ccc333ddd'
const OID = 'zzz999yyy888xxx'

describe('htmlToTokenText — 属性顺序无关', () => {
  it('真实 Tiptap v3 输出(data-kind 排最后)能正确提取 token', () => {
    // 实测 Mention.extend({kind}) 的 toDOM 属性顺序:
    // class, data-type, data-id, data-label, data-mention-suggestion-char, data-kind
    const html = `<p>开会 <span class="bg-muted rounded px-1" data-type="mention" data-id="${PID}" data-label="张三" data-mention-suggestion-char="@" data-kind="p">@张三</span> 结束</p>`
    expect(htmlToTokenText(html)).toBe(`开会 [[p:${PID}|张三]] 结束`)
  })

  it('buildInitialContent 产出的 span(data-kind 在前)也能提取', () => {
    const html = buildInitialContent(`与[[p:${PID}|张三]]吃饭`)
    expect(htmlToTokenText(html)).toBe(`与[[p:${PID}|张三]]吃饭`)
  })
})

describe('htmlToTokenText — 段落换行', () => {
  it('两个段落序列化为换行', () => {
    // 真实 Tiptap v3 getHTML() 形态:段落之间没有任何空白
    expect(htmlToTokenText('<p>一</p><p>二</p>')).toBe('一\n二')
  })

  it('段内 <br> 也视为换行(三种写法)', () => {
    expect(htmlToTokenText('<p>一<br>二</p>')).toBe('一\n二')
    expect(htmlToTokenText('<p>一<br/>二</p>')).toBe('一\n二')
    expect(htmlToTokenText('<p>一<br />二</p>')).toBe('一\n二')
  })

  it('连续空段落折叠为一个换行', () => {
    expect(htmlToTokenText('<p>一</p><p></p><p>二</p>')).toBe('一\n二')
  })

  it('首尾换行裁掉', () => {
    expect(htmlToTokenText('<p></p><p>一</p><p>二</p><p></p>')).toBe('一\n二')
  })

  it('单段落不引入换行', () => {
    expect(htmlToTokenText('<p>一</p>')).toBe('一')
  })

  it('空文档(空段落)序列化为空串', () => {
    expect(htmlToTokenText('<p></p>')).toBe('')
  })
})

describe('buildInitialContent — 换行还原为多个段落', () => {
  it('换行反序列化为多个段落', () => {
    expect(buildInitialContent('一\n二')).toBe('<p>一</p><p>二</p>')
  })

  it('空字符串仍返回单个空段落', () => {
    expect(buildInitialContent('')).toBe('<p></p>')
  })

  it('多行逐段渲染', () => {
    expect(buildInitialContent('一\n二\n三')).toBe(
      '<p>一</p><p>二</p><p>三</p>'
    )
  })

  it('token 与换行共存', () => {
    expect(buildInitialContent(`与[[p:${PID}|张三]]吃饭\n第二行`)).toBe(
      `<p>与<span data-type="mention" data-kind="p" data-id="${PID}" data-label="张三">@张三</span>吃饭</p><p>第二行</p>`
    )
  })
})

describe('多行 + token 往返稳定', () => {
  it('序列化→反序列化→再序列化 === 第一次', () => {
    const s = `与[[p:${PID}|张三]]吃饭\n在[[o:${OID}|龙餐馆]]\n第三行纯文本`
    const html = buildInitialContent(s)
    // 钉住中间态:三行必须真的落成三个 <p>。只断言 text === s 没有判别力 ——
    // 旧实现把 \n 当普通文本塞进单个 <p>,剥标签时 \n 原样留下,text === s 照样成立。
    expect(html).toBe(
      `<p>与<span data-type="mention" data-kind="p" data-id="${PID}" data-label="张三">@张三</span>吃饭</p>` +
        `<p>在<span data-type="mention" data-kind="o" data-id="${OID}" data-label="龙餐馆">@龙餐馆</span></p>` +
        `<p>第三行纯文本</p>`
    )
    const text = htmlToTokenText(html)
    expect(text).toBe(s)
    expect(htmlToTokenText(buildInitialContent(text))).toBe(text)
  })

  it('换行开头/结尾的 token 文本往返后换行被裁掉', () => {
    const s = `\n[[p:${PID}|张三]]\n`
    const text = htmlToTokenText(buildInitialContent(s))
    expect(text).toBe(`[[p:${PID}|张三]]`)
  })
})

describe('round-trip: htmlToTokenText(buildInitialContent(x)) === x', () => {
  it('人 token 往返不变', () => {
    const s = `与[[p:${PID}|张三]]吃饭`
    expect(htmlToTokenText(buildInitialContent(s))).toBe(s)
  })

  it('组织 token 往返不变', () => {
    const s = `在[[o:${OID}|龙餐馆]]吃饭`
    expect(htmlToTokenText(buildInitialContent(s))).toBe(s)
  })

  it('多 token(人+人+组织)往返不变', () => {
    const s = `与[[p:${PID}|张三]][[p:${PID2}|李四]]在[[o:${OID}|龙餐馆]]吃饭`
    expect(htmlToTokenText(buildInitialContent(s))).toBe(s)
  })

  it('纯文本(无 token)往返不变', () => {
    const s = '纯文本无引用'
    expect(htmlToTokenText(buildInitialContent(s))).toBe(s)
  })
})
