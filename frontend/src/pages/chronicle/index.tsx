import ChronicleFiltersBar from '@/components/chronicle/chronicle-filters'
import ChroniclePagination, {
  DEFAULT_PAGE_SIZE
} from '@/components/chronicle/chronicle-pagination'
import ChronicleRow from '@/components/chronicle/chronicle-row'
import EventTimeline from '@/components/chronicle/event-timeline'
import { Button } from '@/components/ui/button'
import {
  Sheet,
  SheetContent,
  SheetHeader,
  SheetTitle
} from '@/components/ui/sheet'
import { ToggleGroup, ToggleGroupItem } from '@/components/ui/toggle-group'
import EventFormDialog from '@/components/workbench/event-form-dialog'
import type { EventTarget } from '@/components/workbench/event-summary-text'
import useAuth from '@/hooks/use-auth'
import {
  emptyChronicleFilters,
  filterChronicleEvents,
  groupEventsByYear,
  sortChronicleEvents,
  tagOptionsOf,
  userOptionsOf,
  type ChronicleFilters,
  type ChronicleSortOrder
} from '@/lib/chronicle-filters'
import { errorToast } from '@/lib/toast'
import { chronicleEventsQueryOptions, deleteEvent } from '@/services/api-events'
import type { EventWithAccess } from '@/services/api-social'
import {
  useMutation,
  useQueryClient,
  useSuspenseQuery
} from '@tanstack/react-query'
import {
  ListIcon,
  PlusIcon,
  SlidersHorizontalIcon,
  TimelineIcon
} from 'lucide-react'
import { useState } from 'react'

type ViewMode = 'timeline' | 'list'

// 大事纪:每人记录自己的事件,页面按可见性汇总;筛选/排序/分组全在客户端。
export default function ChroniclePage() {
  const { user } = useAuth()
  const queryClient = useQueryClient()
  const { data: events } = useSuspenseQuery(chronicleEventsQueryOptions())

  const [filters, setFilters] = useState<ChronicleFilters>(
    emptyChronicleFilters
  )
  const [view, setView] = useState<ViewMode>('list')
  const [order, setOrder] = useState<ChronicleSortOrder>('desc')
  const [page, setPage] = useState(1)
  const [pageSize, setPageSize] = useState(DEFAULT_PAGE_SIZE)
  const [filtersOpen, setFiltersOpen] = useState(false)
  const [creating, setCreating] = useState(false)
  const [editing, setEditing] = useState<EventWithAccess | null>(null)

  const visible = filterChronicleEvents(events, filters, user?.id ?? '')
  const sorted = sortChronicleEvents(visible, order)
  const totalPages = Math.max(1, Math.ceil(sorted.length / pageSize))
  const currentPage = Math.min(page, totalPages)
  const paged = sorted.slice(
    (currentPage - 1) * pageSize,
    currentPage * pageSize
  )
  const groups = groupEventsByYear(paged, order)

  // 条件变化时回到第一页,避免停在一个已经不存在的页码上。
  const applyFilters = (next: ChronicleFilters) => {
    setFilters(next)
    setPage(1)
  }
  const applyOrder = (next: ChronicleSortOrder) => {
    setOrder(next)
    setPage(1)
  }
  const applyPageSize = (next: number) => {
    setPageSize(next)
    setPage(1)
  }

  const tagOptions = tagOptionsOf(events)
  const ownerOptions = userOptionsOf(events, 'owner')
  const updatedByOptions = userOptionsOf(events, 'updatedBy')

  const deleteMutation = useMutation({
    mutationFn: deleteEvent,
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['chronicle'] })
      queryClient.invalidateQueries({ queryKey: ['persons'] })
      queryClient.invalidateQueries({ queryKey: ['organizations'] })
    },
    onError: (error) => errorToast('删除失败', error)
  })

  const requestDelete = (event: EventWithAccess) => {
    if (confirm(`确定删除 ${event.happen_at} 的事件记录?`)) {
      deleteMutation.mutate(event.id)
    }
  }

  // 参与方 chip → 联系人/组织详情。/social 在挂载时读取 query 选中记录,
  // 整页跳转即工作台既有的深链约定(/social?person=<id> / ?org=<id>)。
  const openTarget = (target: EventTarget) => {
    const query = target.type === 'persons' ? 'person' : 'org'
    window.location.assign(`/social?${query}=${encodeURIComponent(target.id)}`)
  }

  const filtersBar = (
    <ChronicleFiltersBar
      filters={filters}
      tagOptions={tagOptions}
      ownerOptions={ownerOptions}
      updatedByOptions={updatedByOptions}
      onChange={applyFilters}
    />
  )

  return (
    <main className='mx-auto flex w-full max-w-5xl flex-col gap-4 px-4 py-6'>
      <div className='flex items-center justify-between'>
        <div>
          <h1 className='text-2xl font-bold'>大事纪</h1>
          <p className='text-muted-foreground text-sm'>
            部门工作大事记与岁月史书
          </p>
        </div>
        <Button onClick={() => setCreating(true)}>
          <PlusIcon className='size-4' /> 新建
        </Button>
      </div>

      <div className='hidden md:block'>{filtersBar}</div>
      <div className='md:hidden'>
        <Button
          variant='outline'
          className='w-full'
          onClick={() => setFiltersOpen(true)}>
          <SlidersHorizontalIcon className='size-4' /> 筛选
        </Button>
        <Sheet open={filtersOpen} onOpenChange={setFiltersOpen}>
          <SheetContent className='w-[340px] overflow-y-auto' side='left'>
            <SheetHeader>
              <SheetTitle>筛选</SheetTitle>
            </SheetHeader>
            {filtersBar}
          </SheetContent>
        </Sheet>
      </div>

      <div className='flex flex-wrap items-center justify-between gap-2'>
        <div className='flex flex-wrap items-center gap-2'>
          <ToggleGroup
            type='single'
            value={view}
            onValueChange={(value) => {
              if (value === 'timeline' || value === 'list') setView(value)
            }}>
            <ToggleGroupItem value='timeline' aria-label='时间轴视图'>
              <TimelineIcon className='size-4' /> 时间轴
            </ToggleGroupItem>
            <ToggleGroupItem value='list' aria-label='列表视图'>
              <ListIcon className='size-4' /> 列表
            </ToggleGroupItem>
          </ToggleGroup>

          <ToggleGroup
            type='single'
            value={order}
            onValueChange={(value) => {
              if (value === 'asc' || value === 'desc') applyOrder(value)
            }}>
            <ToggleGroupItem value='desc' aria-label='倒序'>
              倒序
            </ToggleGroupItem>
            <ToggleGroupItem value='asc' aria-label='正序'>
              正序
            </ToggleGroupItem>
          </ToggleGroup>
        </div>
        <span className='text-muted-foreground text-xs'>
          共 {visible.length} 条
        </span>
      </div>

      {events.length === 0 ? (
        <p className='text-muted-foreground py-16 text-center text-sm'>
          暂无可展示的事件
        </p>
      ) : visible.length === 0 ? (
        <p className='text-muted-foreground py-16 text-center text-sm'>
          没有匹配的结果
        </p>
      ) : view === 'timeline' ? (
        <EventTimeline
          groups={groups}
          onDelete={requestDelete}
          onEdit={setEditing}
          onSelectTarget={openTarget}
        />
      ) : (
        <div className='mx-auto w-full max-w-[760px] divide-y'>
          {paged.map((event) => (
            <ChronicleRow
              key={event.id}
              event={event}
              onDelete={() => requestDelete(event)}
              onEdit={() => setEditing(event)}
              onSelectTarget={openTarget}
            />
          ))}
        </div>
      )}

      {visible.length > 0 && (
        <ChroniclePagination
          page={currentPage}
          pageSize={pageSize}
          total={sorted.length}
          totalPages={totalPages}
          onPageChange={setPage}
          onPageSizeChange={applyPageSize}
        />
      )}

      <EventFormDialog
        event={editing ?? undefined}
        open={creating || editing !== null}
        scene='chronicle'
        onOpenChange={(open) => {
          if (!open) {
            setCreating(false)
            setEditing(null)
          }
        }}
      />
    </main>
  )
}
