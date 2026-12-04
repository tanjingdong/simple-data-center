import { Button } from '@/components/ui/button'
import {
  Command,
  CommandGroup,
  CommandItem,
  CommandList
} from '@/components/ui/command'
import {
  Popover,
  PopoverContent,
  PopoverTrigger
} from '@/components/ui/popover'
import { importanceMeta, importanceOptions } from '@/lib/importance'
import { cn } from '@/lib/shadcn'
import { Check, ChevronsUpDown } from 'lucide-react'
import { useState } from 'react'

// 重要等级单选:触发按钮与选项都带颜色点,与时间轴色点、列表左条同源。
// 用 Popover + Command 而不是 Select:选项里要同时放色点与文案,
// 且触发按钮要能稳定渲染色点(SelectValue 只搬运文本)。
export default function ImportanceSelect({
  value,
  onChange
}: {
  /** 0 = 未选 */
  value: number
  onChange(value: number): void
}) {
  const [open, setOpen] = useState(false)
  const selected = value > 0 ? importanceMeta(value) : null

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <Button
          aria-expanded={open}
          className='h-9 w-full justify-between font-normal'
          role='combobox'
          type='button'
          variant='outline'>
          {selected ? (
            <span className='flex items-center gap-2 truncate'>
              <span
                className={cn('size-1.5 rounded-full', selected.dotClass)}
              />
              {selected.label}
            </span>
          ) : (
            <span className='text-muted-foreground'>请选择</span>
          )}
          <ChevronsUpDown className='ml-auto size-4 shrink-0 opacity-50' />
        </Button>
      </PopoverTrigger>
      <PopoverContent className='w-(--radix-popover-trigger-width) p-0'>
        <Command>
          <CommandList>
            <CommandGroup>
              {importanceOptions.map((option) => (
                <CommandItem
                  key={option.value}
                  value={option.label}
                  onSelect={() => {
                    onChange(option.value)
                    setOpen(false)
                  }}>
                  <Check
                    className={cn(
                      'mr-2',
                      value === option.value ? 'opacity-100' : 'opacity-0'
                    )}
                  />
                  <span
                    className={cn(
                      'mr-2 size-1.5 rounded-full',
                      option.dotClass
                    )}
                  />
                  <span>{option.label}</span>
                </CommandItem>
              ))}
            </CommandGroup>
          </CommandList>
        </Command>
      </PopoverContent>
    </Popover>
  )
}
