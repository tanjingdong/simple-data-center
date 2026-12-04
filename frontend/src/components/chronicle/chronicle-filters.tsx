import ImportanceFilter from '@/components/chronicle/importance-filter'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import MultiSelect from '@/components/ui/multi-select'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue
} from '@/components/ui/select'
import type { ChronicleFilters } from '@/lib/chronicle-filters'

const ALL = 'all'

// 大事纪筛选栏:宽屏常驻一行,窄屏由页面收进抽屉。
// 所有条件即时生效(数据已全量在前端,无「查询」按钮)。
export default function ChronicleFiltersBar({
  filters,
  onChange,
  tagOptions,
  ownerOptions,
  updatedByOptions
}: {
  filters: ChronicleFilters
  onChange(next: ChronicleFilters): void
  tagOptions: string[]
  ownerOptions: { id: string; name: string }[]
  updatedByOptions: { id: string; name: string }[]
}) {
  const patch = (next: Partial<ChronicleFilters>) =>
    onChange({ ...filters, ...next })

  return (
    <div className='flex flex-col gap-3 rounded-lg border p-3 md:flex-row md:flex-wrap md:items-end'>
      <div className='min-w-44 flex-1 space-y-1'>
        <Label>关键词</Label>
        <Input
          value={filters.keyword}
          placeholder='搜索纪要 / 类型 / 标签'
          onChange={(e) => patch({ keyword: e.target.value })}
        />
      </div>

      <div className='space-y-1'>
        <Label>时间范围</Label>
        <div className='flex items-center gap-1'>
          <Input
            aria-label='起始日期'
            type='date'
            className='w-36'
            value={filters.from}
            onChange={(e) => patch({ from: e.target.value })}
          />
          <span className='text-muted-foreground text-xs'>至</span>
          <Input
            aria-label='结束日期'
            type='date'
            className='w-36'
            value={filters.to}
            onChange={(e) => patch({ to: e.target.value })}
          />
        </div>
      </div>

      <div className='w-36 space-y-1'>
        <Label>重要等级</Label>
        <ImportanceFilter
          value={filters.levels}
          onChange={(levels) => patch({ levels })}
        />
      </div>

      <div className='w-36 space-y-1'>
        <Label>标签</Label>
        <MultiSelect
          options={tagOptions}
          labels={Object.fromEntries(tagOptions.map((tag) => [tag, `#${tag}`]))}
          value={filters.tags}
          placeholder='全部'
          onValueChange={(tags) => patch({ tags })}
        />
      </div>

      <div className='w-32 space-y-1'>
        <Label>记录人</Label>
        <UserSelect
          value={filters.ownerId}
          options={ownerOptions}
          onChange={(ownerId) => patch({ ownerId })}
        />
      </div>

      <div className='w-32 space-y-1'>
        <Label>最后更新人</Label>
        <UserSelect
          value={filters.updatedById}
          options={updatedByOptions}
          onChange={(updatedById) => patch({ updatedById })}
        />
      </div>

      <Button
        type='button'
        variant={filters.mine ? 'default' : 'outline'}
        onClick={() => patch({ mine: !filters.mine })}>
        只看我记录的
      </Button>
    </div>
  )
}

function UserSelect({
  value,
  options,
  onChange
}: {
  value: string
  options: { id: string; name: string }[]
  onChange(id: string): void
}) {
  return (
    <Select
      value={value || ALL}
      onValueChange={(next) => onChange(next === ALL ? '' : next)}>
      <SelectTrigger className='w-full'>
        <SelectValue />
      </SelectTrigger>
      <SelectContent>
        <SelectItem value={ALL}>全部</SelectItem>
        {options.map((option) => (
          <SelectItem key={option.id} value={option.id}>
            {option.name || option.id}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  )
}
