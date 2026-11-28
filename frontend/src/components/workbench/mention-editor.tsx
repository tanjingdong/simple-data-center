import { Popover, PopoverAnchor, PopoverContent } from '@/components/ui/popover'
import { buildInitialContent, htmlToTokenText } from '@/lib/mention-serialize'
import { buildPersonCandidateDisplay } from '@/lib/person-candidate'
import {
  emptyOrganizationFilters,
  organizationsQueryOptions
} from '@/services/api-organizations'
import { emptyPersonFilters, personsQueryOptions } from '@/services/api-persons'
import { useQuery } from '@tanstack/react-query'
import Mention from '@tiptap/extension-mention'
import { PluginKey } from '@tiptap/pm/state'
import { EditorContent, useEditor } from '@tiptap/react'
import StarterKit from '@tiptap/starter-kit'
import { useEffect, useMemo, useRef, useState } from 'react'
import QuickCreateDialog, {
  type QuickCreatedRecord,
  type QuickCreateKind
} from './quick-create-dialog'

// 候选项统一结构:kind p=人 / o=组织;昵称仅人员用于展示
// (单位已改由事件派生,候选不展示单位,因此没有 orgName 字段)
type Candidate = {
  kind: 'p' | 'o'
  id: string
  label: string
  nickname?: string
}

// @ 提及 suggestion 插件的 plugin key(选中时据此取整个 @query 选区替换)
const mentionPluginKey = new PluginKey('event-mention-suggest')

// Mention 扩展:默认只带 id/label,补一个 kind(p=人 / o=组织)属性,
// 序列化时输出 data-kind,供 htmlToTokenText 反解出 token。
const MentionWithKind = Mention.extend({
  addAttributes() {
    return {
      ...this.parent?.(),
      kind: {
        default: null as string | null,
        parseHTML: (element) => element.getAttribute('data-kind'),
        renderHTML: (attributes) =>
          attributes.kind ? { 'data-kind': attributes.kind } : {}
      }
    }
  }
})

// @提及编辑器:输 @ 弹候选(人/组织),选中插入 mention node;
// 序列化为 [[p|o:id|名]] 文本回吐 onChange(与 splitSummary 对称)。
//
// 焦点/IME 关键设计:候选浮层用 Radix Popover 但 **不抢焦点**——
//  - onOpenAutoFocus/onCloseAutoFocus 阻止 Radix 把焦点移到浮层;
//  - 浮层里不放输入框(查询词来自编辑器内的 @query,经 suggestion.onUpdate 流入),
//    避免 cmdk 的 CommandInput 抢焦点——否则每输入一字 Radix 重抢焦点、
//    且中文 IME 合成被焦点跳转打断。
//
// 快速新建:候选列表末尾(仅 query 非空时)固定给两个入口——新建联系人 / 新建组织,
// 名字预填当前 @query。它解决「先记一条关系、那个人还没建档」的现实场景:
// 建库成功后把返回的 id/label 当作已选候选插入,后续由父级保存事件。
export default function MentionEditor({
  value,
  onChange
}: {
  value: string
  onChange(v: string): void
}) {
  const [suggestOpen, setSuggestOpen] = useState(false)
  const [query, setQuery] = useState('')
  // 快速新建弹窗:null=从未打开;打开时带上 kind 与当前 @query 作为预填名。
  // 关闭只把 open 置 false(不丢 kind/name),让 Radix 退出动画期间内容不换版式。
  const [quickCreate, setQuickCreate] = useState<{
    kind: QuickCreateKind
    name: string
    open: boolean
  } | null>(null)
  // 记录已应用到编辑器的 value,避免受控回灌时反复 setContent
  const lastValueRef = useRef(value)
  // 快速新建期间记下「@query」选区(取消时删除)与成功标记(成功时跳过删除)
  const quickCreateRangeRef = useRef<{ from: number; to: number } | null>(null)
  const quickCreateCreatedRef = useRef(false)

  const { data: persons } = useQuery(
    personsQueryOptions({ ...emptyPersonFilters, query })
  )
  const { data: orgs } = useQuery(
    organizationsQueryOptions(emptyOrganizationFilters)
  )

  // extensions 用 useMemo 固定引用,避免每次渲染让 useEditor 重新配置编辑器
  // (contenteditable 被重建会丢焦点 + 打断 IME)。
  const extensions = useMemo(
    () => [
      StarterKit,
      MentionWithKind.configure({
        HTMLAttributes: { class: 'bg-muted rounded px-1' },
        suggestion: {
          char: '@',
          pluginKey: mentionPluginKey,
          render: () => ({
            onStart: () => setSuggestOpen(true),
            onUpdate: ({ query: q }) => {
              setQuery(q)
              setSuggestOpen(true)
            },
            onExit: () => {
              setSuggestOpen(false)
              setQuery('')
            }
          })
        }
      })
    ],
    []
  )

  const editor = useEditor({
    extensions,
    content: buildInitialContent(value),
    onUpdate: ({ editor }) => {
      // 序列化:把 mention 节点转成 [[kind:id|label]] 文本,普通文本原样
      const text = htmlToTokenText(editor.getHTML())
      lastValueRef.current = text
      onChange(text)
    }
  })

  // value 变化时重新加载(编辑模式回灌),不触发 onChange
  useEffect(() => {
    if (!editor || value === lastValueRef.current) return
    lastValueRef.current = value
    editor.commands.setContent(buildInitialContent(value), {
      emitUpdate: false
    })
  }, [editor, value])

  const candidates: Candidate[] = [
    // 人员:服务端已按 search_text 过滤,本地不再 label 过滤
    // (否则"勇 康"这类倒序/空格命中会被原样比对误删)。
    // 展示昵称用于区分同名同姓,label 仍为姓名(供插入正文)
    ...(persons ?? []).map((p) => {
      const d = buildPersonCandidateDisplay(p)
      return {
        kind: 'p' as const,
        id: p.id,
        label: d.label,
        nickname: d.nickname
      }
    }),
    // 组织:组织查询未按名称服务端过滤,保留本地 label 过滤
    ...(orgs ?? [])
      .filter((o) => o.name.includes(query))
      .map((o) => ({ kind: 'o' as const, id: o.id, label: o.name }))
  ]

  const insertMention = (c: Candidate) => {
    if (!editor) return
    const state = mentionPluginKey.getState(editor.state)
    if (state?.active && state.range) {
      // suggestion 激活中:整体替换 @query 选区(与插件默认 command 行为一致)
      editor
        .chain()
        .focus()
        .insertContentAt(state.range, [
          {
            type: 'mention',
            attrs: { id: c.id, label: c.label, kind: c.kind }
          },
          { type: 'text', text: ' ' }
        ])
        .run()
    } else {
      editor
        .chain()
        .focus()
        .insertContent({
          type: 'mention',
          attrs: { id: c.id, label: c.label, kind: c.kind }
        })
        .insertContent(' ')
        .run()
    }
    setSuggestOpen(false)
    setQuery('')
  }

  // 点「快速新建…」:先收起建议浮层(避免两个浮层叠加/抢焦点),
  // 再把当前 @query 原文作为弹窗预填名交出去;插入延后到建库成功后。
  // 同时记下 suggestion 选区(即「@query」原文的范围):点按钮后编辑器失焦,
  // suggestion 可能退出、state.range 变空,取消时就没有位置可删了。
  const startQuickCreate = (kind: QuickCreateKind) => {
    const name = query.trim()
    const suggestState = editor ? mentionPluginKey.getState(editor.state) : null
    quickCreateRangeRef.current =
      suggestState?.active && suggestState.range
        ? { from: suggestState.range.from, to: suggestState.range.to }
        : null
    quickCreateCreatedRef.current = false
    setSuggestOpen(false)
    setQuery('')
    setQuickCreate({ kind, name, open: true })
  }

  // 取消快速新建:删掉「@query」原文再把焦点还给编辑器。
  // 否则纪要里会残留「@张」这类纯文本(@ 已不是 mention 节点,序列化后是孤儿文本),
  // 且焦点落到 body —— 用户得手动回编辑器清理。
  const discardPendingMention = () => {
    const range = quickCreateRangeRef.current
    quickCreateRangeRef.current = null
    if (!editor || editor.isDestroyed) return
    // 位置仍有效且内容仍以 @ 开头才删:期间用户若改了正文,宁可只收焦点也不误删
    if (
      range &&
      range.to <= editor.state.doc.content.size &&
      editor.state.doc.textBetween(range.from, range.to).startsWith('@')
    ) {
      editor.chain().focus().deleteRange(range).run()
      return
    }
    editor.commands.focus()
  }

  // 关闭弹窗(取消/ESC):先清残留 @query,再落 open(保留 kind/name 供退出动画使用)
  const closeQuickCreate = () => {
    setQuickCreate((cur) => (cur ? { ...cur, open: false } : cur))
  }

  // 快速新建成功:先关弹窗,等本轮渲染与 Radix 关闭(焦点归还)之后再插入,
  // 避免对话框的自动聚焦与编辑器抢焦点。编辑器已销毁(父级卸载)时静默跳过,
  // 保证「选区丢失」最多是不插入,不抛错。
  // 成功路径由 insertMention 负责替换/插入 token,关闭回调里不得再删选区。
  const handleQuickCreated = (created: QuickCreatedRecord) => {
    quickCreateCreatedRef.current = true
    quickCreateRangeRef.current = null
    closeQuickCreate()
    window.setTimeout(() => {
      quickCreateCreatedRef.current = false
      if (!editor || editor.isDestroyed) return
      insertMention({
        kind: created.kind,
        id: created.id,
        label: created.label
      })
    }, 0)
  }

  const quickCreateName = query.trim()

  return (
    <>
      <Popover open={suggestOpen} onOpenChange={setSuggestOpen}>
        {/* PopoverAnchor 锚到编辑器,浮层定位到编辑器下方(无锚点会飘到视口左上角不可见)。
          asChild 包外层 div:该 div 既是单层边框容器,又是浮层锚点。 */}
        <PopoverAnchor asChild>
          <div className='border-input bg-background rounded-md border text-sm'>
            <EditorContent
              editor={editor}
              className='[&_.ProseMirror]:min-h-20 [&_.ProseMirror]:p-2 [&_.ProseMirror]:outline-none'
            />
          </div>
        </PopoverAnchor>
        {/* onOpenAutoFocus/onCloseAutoFocus 阻止抢焦点:编辑器保持焦点、IME 不被打断。
          键盘输入不触发 focus/interact-outside(只有指针/焦点移动才触发),故无需额外阻止,
          点击外部自然关闭、suggestion.onExit 与 insertMention 也会关闭。 */}
        <PopoverContent
          className='w-72 p-1'
          align='start'
          sideOffset={4}
          onOpenAutoFocus={(e) => e.preventDefault()}
          onCloseAutoFocus={(e) => e.preventDefault()}>
          {candidates.length === 0 ? (
            <p className='text-muted-foreground px-2 py-1.5 text-xs'>无匹配</p>
          ) : (
            <ul className='max-h-60 overflow-auto'>
              {candidates.map((c) => (
                <li key={`${c.kind}:${c.id}`}>
                  <button
                    type='button'
                    className='hover:bg-accent flex w-full min-w-0 items-center gap-1.5 rounded-sm px-2 py-1.5 text-left'
                    onClick={() => insertMention(c)}>
                    <span className='text-muted-foreground shrink-0 text-xs'>
                      {c.kind === 'p' ? '人' : '组'}
                    </span>
                    <span className='shrink-0 font-medium'>{c.label}</span>
                    {c.nickname && (
                      <span className='text-muted-foreground shrink-0 text-xs'>
                        ({c.nickname})
                      </span>
                    )}
                  </button>
                </li>
              ))}
            </ul>
          )}
          {/* 快速新建入口:仅 query 非空时出现,固定在候选列表末尾(不随列表滚动)。
            kind 由用户在这里选,不按 query 猜(同样一个「张」既可能是人也是公司)。 */}
          {quickCreateName !== '' && (
            <div className='mt-1 border-t pt-1'>
              <button
                type='button'
                className='hover:bg-accent flex w-full min-w-0 items-center gap-1.5 rounded-sm px-2 py-1.5 text-left'
                onClick={() => startQuickCreate('p')}>
                <span className='text-muted-foreground shrink-0 text-xs'>
                  人
                </span>
                <span className='min-w-0 truncate'>
                  快速新建联系人「{quickCreateName}」
                </span>
              </button>
              <button
                type='button'
                className='hover:bg-accent flex w-full min-w-0 items-center gap-1.5 rounded-sm px-2 py-1.5 text-left'
                onClick={() => startQuickCreate('o')}>
                <span className='text-muted-foreground shrink-0 text-xs'>
                  组
                </span>
                <span className='min-w-0 truncate'>
                  快速新建组织「{quickCreateName}」
                </span>
              </button>
            </div>
          )}
        </PopoverContent>
      </Popover>
      {/* 弹窗常驻挂载:open 控制显隐,关闭时由 Radix 卸载内容(预填值每次打开重算) */}
      <QuickCreateDialog
        kind={quickCreate?.kind ?? 'p'}
        open={quickCreate?.open ?? false}
        defaultName={quickCreate?.name ?? ''}
        onCreated={handleQuickCreated}
        onOpenChange={(next) => {
          if (!next) {
            // 取消/ESC:清掉残留的「@query」;成功路径已置标记,由 insertMention 负责替换
            if (!quickCreateCreatedRef.current) discardPendingMention()
            closeQuickCreate()
          }
        }}
      />
    </>
  )
}
