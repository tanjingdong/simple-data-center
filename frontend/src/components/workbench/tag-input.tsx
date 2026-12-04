import { Badge } from '@/components/ui/badge'
import { Input } from '@/components/ui/input'
import {
  isTagDelimiterKey,
  mergeTags,
  parseTagInput,
  removeTag
} from '@/lib/event-tags'
import { XIcon } from 'lucide-react'
import { useState } from 'react'

// 事件标签输入:chip 展示 `#标签`,输入框内回车/空格提交、失焦提交、
// 空输入 Backspace 删除最后一个。逗号按普通字符处理(进词)。
export default function TagInput({
  value,
  onChange,
  placeholder = '添加标签…'
}: {
  value: string[]
  onChange: (next: string[]) => void
  placeholder?: string
}) {
  const [draft, setDraft] = useState('')

  const commit = () => {
    if (!draft.trim()) {
      setDraft('')
      return
    }
    const next = mergeTags(value, parseTagInput(draft))
    setDraft('')
    if (next.join('\u0000') !== value.join('\u0000')) onChange(next)
  }

  return (
    <div className='space-y-2'>
      {value.length > 0 && (
        <div className='flex flex-wrap gap-1'>
          {value.map((tag) => (
            <Badge key={tag} variant='secondary' className='gap-1 font-normal'>
              #{tag}
              <button
                type='button'
                aria-label={`移除 ${tag}`}
                className='hover:text-foreground cursor-pointer opacity-60'
                onClick={() => onChange(removeTag(value, tag))}>
                <XIcon className='size-3' />
              </button>
            </Badge>
          ))}
        </div>
      )}
      <Input
        value={draft}
        placeholder={placeholder}
        onChange={(e) => setDraft(e.target.value)}
        onBlur={commit}
        onKeyDown={(e) => {
          // 输入法合成中(选词的空格/回车)不能提交,否则拼音会被当成标签。
          const composing = e.nativeEvent.isComposing || e.keyCode === 229
          if (isTagDelimiterKey(e.key, composing)) {
            // 阻止空格进入输入框,也阻止回车触发表单提交。
            e.preventDefault()
            commit()
            return
          }
          if (e.key === 'Backspace' && draft === '' && value.length > 0) {
            onChange(value.slice(0, -1))
          }
        }}
      />
    </div>
  )
}
