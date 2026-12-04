import { Button } from '@/components/ui/button'
import { Checkbox } from '@/components/ui/checkbox'
import {
  Popover,
  PopoverContent,
  PopoverTrigger
} from '@/components/ui/popover'
import { importanceOptions } from '@/lib/importance'
import { cn } from '@/lib/shadcn'
import { ChevronsUpDown } from 'lucide-react'
import { useState } from 'react'

// 重要等级筛选:复选,可同时勾选多个级别;触发按钮逐项显示色点与等级名。
export default function ImportanceFilter({
  value,
  onChange
}: {
  value: number[]
  onChange(next: number[]): void
}) {
  const [open, setOpen] = useState(false)
  const selected = importanceOptions.filter((option) =>
    value.includes(option.value)
  )

  const toggle = (level: number) => {
    onChange(
      value.includes(level)
        ? value.filter((item) => item !== level)
        : [...value, level]
    )
  }

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <Button
          aria-expanded={open}
          className='h-9 w-full justify-between font-normal'
          role='combobox'
          type='button'
          variant='outline'>
          {selected.length > 0 ? (
            <span className='flex flex-wrap items-center gap-1.5 truncate'>
              {selected.map((option) => (
                <span
                  key={option.value}
                  className='inline-flex items-center gap-1'>
                  <span
                    className={cn('size-1.5 rounded-full', option.dotClass)}
                  />
                  <span className={option.textClass}>
                    {option.label.replace('事件', '')}
                  </span>
                </span>
              ))}
            </span>
          ) : (
            <span className='text-muted-foreground'>全部</span>
          )}
          <ChevronsUpDown className='ml-auto size-4 shrink-0 opacity-50' />
        </Button>
      </PopoverTrigger>
      <PopoverContent align='start' className='w-56 p-2'>
        <p className='text-muted-foreground px-1 pb-1 text-xs'>可多选</p>
        {importanceOptions.map((option) => (
          <label
            key={option.value}
            className='hover:bg-muted/40 flex cursor-pointer items-center gap-2 rounded px-1 py-1.5 text-sm'>
            <Checkbox
              checked={value.includes(option.value)}
              onCheckedChange={() => toggle(option.value)}
            />
            <span className={cn('size-2 rounded-full', option.dotClass)} />
            <span className={option.textClass}>{option.label}</span>
          </label>
        ))}
      </PopoverContent>
    </Popover>
  )
}
