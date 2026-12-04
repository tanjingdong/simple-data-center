import { Button } from '@/components/ui/button'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue
} from '@/components/ui/select'

/** 每页条数可选值:默认 200,最高 4000 */
export const PAGE_SIZE_OPTIONS = [200, 500, 1000, 2000, 4000] as const
export const DEFAULT_PAGE_SIZE = 200

// 列表/时间轴共用的分页条:每页条数 + 页码 + 上一页/下一页。
export default function ChroniclePagination({
  page,
  totalPages,
  pageSize,
  total,
  onPageChange,
  onPageSizeChange
}: {
  page: number
  totalPages: number
  pageSize: number
  total: number
  onPageChange(page: number): void
  onPageSizeChange(size: number): void
}) {
  return (
    <div className='flex flex-wrap items-center justify-between gap-3 border-t pt-3'>
      <label className='flex items-center gap-2'>
        <span className='text-muted-foreground text-xs'>每页</span>
        <Select
          value={String(pageSize)}
          onValueChange={(value) => onPageSizeChange(Number(value))}>
          <SelectTrigger className='h-8 w-28'>
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {PAGE_SIZE_OPTIONS.map((size) => (
              <SelectItem key={size} value={String(size)}>
                {size} 条
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </label>

      <div className='flex items-center gap-2'>
        <span className='text-muted-foreground text-xs'>
          第 {page} / {totalPages} 页 · 共 {total} 条
        </span>
        <Button
          disabled={page <= 1}
          size='sm'
          variant='outline'
          onClick={() => onPageChange(page - 1)}>
          上一页
        </Button>
        <Button
          disabled={page >= totalPages}
          size='sm'
          variant='outline'
          onClick={() => onPageChange(page + 1)}>
          下一页
        </Button>
      </div>
    </div>
  )
}
