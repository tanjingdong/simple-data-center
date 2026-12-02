import { cn } from '@/lib/shadcn'
import { visibilityCardClass, visibilityOptions } from '@/lib/social-access'
import type { Visibility } from '@/services/api-social'

// 可见性选择器:三张单选卡片(私有=绿、共享=蓝、公开=橙)。
// 不用下拉:编辑页需要一眼看到当前状态与三档差异;不引入图标文件。
export default function VisibilitySelect({
  value,
  onValueChange,
  disabled
}: {
  value: Visibility
  onValueChange(value: Visibility): void
  disabled?: boolean
}) {
  return (
    <div
      role='radiogroup'
      aria-label='可见性'
      className='grid grid-cols-3 gap-2'>
      {visibilityOptions.map((option) => {
        const selected = value === option.value
        return (
          <button
            key={option.value}
            type='button'
            role='radio'
            aria-checked={selected}
            disabled={disabled}
            className={cn(
              'rounded-md border-2 px-3 py-2 text-left transition-colors',
              visibilityCardClass(option.value, selected),
              disabled && 'cursor-not-allowed opacity-60'
            )}
            onClick={() => onValueChange(option.value)}>
            <span className='block text-sm font-semibold'>{option.label}</span>
            <span className='block text-xs opacity-80'>{option.hint}</span>
          </button>
        )
      })}
    </div>
  )
}
