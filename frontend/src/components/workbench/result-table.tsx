import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Checkbox } from '@/components/ui/checkbox'
import { Input } from '@/components/ui/input'
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow
} from '@/components/ui/table'
import {
  type ColumnKey,
  type ColumnWidths,
  INITIAL_COLUMN_WIDTHS,
  layoutWidths,
  resizeWidths,
  SELECT_COLUMN_WIDTH
} from '@/lib/column-widths'
import { positionLabel } from '@/lib/position-label'
import { buildPositionIndex } from '@/lib/position-slots'
import {
  buildResultRows,
  clampResultPage,
  paginateResultRows,
  parsePageInput,
  resultPageCount
} from '@/lib/result-pagination'
import {
  buildDatasetKey,
  checkKey,
  countChecked,
  exceedsExportLimit,
  SearchScope,
  selectExportTargets,
  toggleCheck,
  visibleSelectionKeys
} from '@/lib/selection'
import { cn } from '@/lib/shadcn'
import { accessRowClass } from '@/lib/social-access'
import { errorToast } from '@/lib/toast'
import { downloadVCard } from '@/lib/vcard'
import type { Organization } from '@/schemas/organization-schema'
import { employmentEventsQueryOptions } from '@/services/api-events'
import type { PersonWithOrg } from '@/services/api-persons'
import { useQuery } from '@tanstack/react-query'
import { DownloadIcon } from 'lucide-react'
import type { KeyboardEvent, PointerEvent } from 'react'
import { useEffect, useMemo, useRef, useState } from 'react'
import AccessBadge from './access-badge'
import { TrustStars } from './trust-stars'

// 列顺序 + 表头文案。列宽由 lib/column-widths.ts 提供,拖动结果只存在内存里(不持久化)。
// 「单位 / 职务」「标签 / 类型」两列按行类型取不同内容:
//   人员行 → 单位 职务 / 人脉+社会标签;组织行 → 空(类型已在第三列)/ 组织类型。
const COLUMN_HEADERS: { key: ColumnKey; label: string }[] = [
  { key: 'name', label: '名称' },
  { key: 'position', label: '单位 / 职务' },
  { key: 'tags', label: '标签 / 类型' },
  { key: 'contact', label: '联系方式' },
  { key: 'trust', label: '评级' }
]

const COLUMN_KEYS = COLUMN_HEADERS.map((column) => column.key)

// 键盘微调步长(px),与鼠标拖动的像素口径一致
const NUDGE_STEP = 16

// 人脉标签 + 社会标签合并(去重,保留顺序)
function tagsOf(person: PersonWithOrg): string[] {
  const tags = [
    ...person.person_tags.split(','),
    ...person.social_tags.split(',')
  ]
    .map((t) => t.trim())
    .filter(Boolean)
  return [...new Set(tags)]
}

// 表头右侧的拖拽把手:纯展示元素,拖动/键盘逻辑由 ResultTable 注入。
// 命中区比视觉线宽(4px),避免 1px 竖线难以抓取。
function ResizeHandle({
  label,
  onPointerDown,
  onPointerMove,
  onPointerUp,
  onKeyDown
}: {
  label: string
  onPointerDown(e: PointerEvent<HTMLSpanElement>): void
  onPointerMove(e: PointerEvent<HTMLSpanElement>): void
  onPointerUp(e: PointerEvent<HTMLSpanElement>): void
  onKeyDown(e: KeyboardEvent<HTMLSpanElement>): void
}) {
  return (
    <span
      role='separator'
      aria-orientation='vertical'
      aria-label={`拖动调整「${label}」列宽`}
      tabIndex={0}
      className='after:bg-border hover:after:bg-primary/60 focus-visible:after:bg-primary absolute inset-y-1 -right-1.5 w-4 cursor-col-resize touch-none rounded-sm outline-none select-none after:absolute after:inset-y-0 after:left-1/2 after:w-px after:-translate-x-1/2'
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={onPointerUp}
      onPointerCancel={onPointerUp}
      onKeyDown={onKeyDown}
    />
  )
}

interface ResultTableProps {
  persons: PersonWithOrg[]
  orgs: Organization[]
  scope: SearchScope
  viewMode: string
  applied: unknown
  selectedTarget: { type: 'persons' | 'organizations'; id: string } | null
  onSelect(
    target: { type: 'persons' | 'organizations'; id: string } | null
  ): void
  emptyHint: string
  // 初始页码(默认 1):正常使用由分页器驱动,静态渲染测试可指定从第几页开始。
  initialPage?: number
}

// 右栏列表态:紧凑表格(人员/组织行 + 复选框)+ 勾选操作条 + 导出;列宽可用表头把手拖动。
export default function ResultTable({
  persons,
  orgs,
  scope,
  viewMode,
  applied,
  selectedTarget,
  onSelect,
  emptyHint,
  initialPage = 1
}: ResultTableProps) {
  const [checked, setChecked] = useState<Set<string>>(new Set())

  // 客户端分页:spec §8 的全量拉取 + 客户端筛选/分页;页码作用于当前过滤/检索结果。
  const [page, setPage] = useState(initialPage)
  const [jumpValue, setJumpValue] = useState('')

  // 列宽:拖动时的「起点快照 + 位移」,松手即定格;刷新页面回到 INITIAL_COLUMN_WIDTHS
  const [widths, setWidths] = useState<ColumnWidths>(INITIAL_COLUMN_WIDTHS)
  const dragRef = useRef<{
    key: ColumnKey
    startX: number
    base: ColumnWidths
  } | null>(null)

  const startResize = (e: PointerEvent<HTMLSpanElement>, key: ColumnKey) => {
    if (e.button !== 0) return
    e.preventDefault()
    e.stopPropagation()
    // preventDefault 会拦掉默认聚焦,显式聚焦使松手后仍可用方向键微调(focus-visible 不显示鼠标焦点环)
    e.currentTarget.focus()
    e.currentTarget.setPointerCapture?.(e.pointerId)
    dragRef.current = { key, startX: e.clientX, base: widths }
  }

  // 指针捕获后 move 事件只落在把手自身,位移始终相对拖动起点计算,避免累积误差
  const moveResize = (e: PointerEvent<HTMLSpanElement>) => {
    const drag = dragRef.current
    if (!drag) return
    setWidths(resizeWidths(drag.base, drag.key, e.clientX - drag.startX))
  }

  const endResize = (e: PointerEvent<HTMLSpanElement>) => {
    if (!dragRef.current) return
    dragRef.current = null
    e.currentTarget.releasePointerCapture?.(e.pointerId)
  }

  // 键盘可达:聚焦把手后方向键按 16px 微调(←收窄 / →放宽)
  const nudgeResize = (e: KeyboardEvent<HTMLSpanElement>, key: ColumnKey) => {
    const step =
      e.key === 'ArrowLeft'
        ? -NUDGE_STEP
        : e.key === 'ArrowRight'
          ? NUDGE_STEP
          : 0
    if (step === 0) return
    e.preventDefault()
    setWidths((prev) => resizeWidths(prev, key, step))
  }

  // 容器宽度:宽屏时用尾部空白列吃掉余量,让表格铺满右栏而不拉伸各列
  const containerRef = useRef<HTMLDivElement>(null)
  const [containerWidth, setContainerWidth] = useState(0)
  useEffect(() => {
    const el = containerRef.current
    if (!el || typeof ResizeObserver === 'undefined') return

    const sync = () => setContainerWidth(el.clientWidth)
    sync()
    const observer = new ResizeObserver(sync)
    observer.observe(el)
    return () => observer.disconnect()
  }, [])

  const layout = layoutWidths(widths, containerWidth)

  // 单位/职务由「任职」事件派生的并列位次:一次取回全部任职事件建索引(列表展示与导出共用)
  const employmentEvents = useQuery(employmentEventsQueryOptions())
  const positionIndex = useMemo(
    () => buildPositionIndex(employmentEvents.data ?? []),
    [employmentEvents.data]
  )

  // 当前 scope 下的全部行;分页作用于过滤/检索后的结果(而不是全量缓存)。
  const rows = buildResultRows(persons, orgs, scope)
  const totalPages = resultPageCount(rows.length)
  const currentPage = clampResultPage(page, totalPages)
  // 结果变少(删除/刷新)时把页码同步回有效范围,避免状态停在空页导致上一页跳页。
  if (page !== currentPage) setPage(currentPage)
  const pageRows = paginateResultRows(rows, currentPage)
  const pagePersons = pageRows.flatMap((row) =>
    row.type === 'persons' ? [row.person] : []
  )
  const pageOrgs = pageRows.flatMap((row) =>
    row.type === 'organizations' ? [row.org] : []
  )

  // 勾选状态生命周期 = 当前数据集 + 当前页:条件/视图/范围/页码任一变化即清空勾选。
  // 全选与导出只作用于当前页,跨页保留勾选会让「已选」计数与可导出集合不一致。
  const datasetKey = buildDatasetKey(viewMode, scope, applied)
  const [prevDatasetKey, setPrevDatasetKey] = useState(datasetKey)
  if (prevDatasetKey !== datasetKey) {
    setPrevDatasetKey(datasetKey)
    setPage(1)
  }

  const selectionKey = `${datasetKey}|${currentPage}`
  const [prevSelectionKey, setPrevSelectionKey] = useState(selectionKey)
  if (prevSelectionKey !== selectionKey) {
    setPrevSelectionKey(selectionKey)
    setChecked(new Set())
  }

  const handleCheck = (
    type: 'persons' | 'organizations',
    id: string,
    c: boolean
  ) => {
    setChecked((prev) => toggleCheck(prev, checkKey(type, id), c))
  }

  // 全选/取消全选当前页(只含当前 scope 下当前页实际渲染的行)
  const visibleKeys = visibleSelectionKeys(pagePersons, pageOrgs, scope)
  const allVisibleChecked =
    visibleKeys.length > 0 && visibleKeys.every((k) => checked.has(k))
  const toggleSelectAll = () => {
    setChecked((prev) => {
      const next = new Set(prev)
      if (allVisibleChecked) visibleKeys.forEach((k) => next.delete(k))
      else visibleKeys.forEach((k) => next.add(k))
      return next
    })
  }

  // 导出勾选的人员与组织(只导出当前页,合计 200 条上限)
  const handleExport = () => {
    const { persons: exportedPersons, orgs: exportedOrgs } =
      selectExportTargets(checked, pagePersons, pageOrgs)
    const total = exportedPersons.length + exportedOrgs.length
    if (total === 0) {
      errorToast('没有可导出的联系人', '')
      return
    }
    if (exceedsExportLimit(total)) {
      errorToast('一次最多导出 200 个联系人', '请分批导出')
      return
    }
    const downloaded = downloadVCard(
      { persons: exportedPersons, orgs: exportedOrgs },
      positionIndex
    )
    if (!downloaded) errorToast('没有可导出的联系人', '')
  }

  const { persons: checkedPersons, organizations: checkedOrgs } =
    countChecked(checked)
  const showPersons = scope === 'all' || scope === 'persons'
  const showOrgs = scope === 'all' || scope === 'organizations'
  // 当前 scope 下没有任何行即视为空,避免 scope 过滤后无提示
  const isEmpty = rows.length === 0

  const goToPage = (next: number) => {
    setPage(clampResultPage(next, totalPages))
  }

  return (
    <div className='flex h-full flex-col'>
      {/* 勾选操作条 */}
      <div className='flex items-center gap-2 border-b px-2 py-1'>
        <Button size='sm' variant='outline' onClick={toggleSelectAll}>
          {allVisibleChecked ? '取消全选' : '全选当前页'}
        </Button>
        <span className='text-muted-foreground flex-1 text-xs'>
          已选 {checkedPersons} 人 / {checkedOrgs} 个组织
        </span>
        <Button size='sm' disabled={checked.size === 0} onClick={handleExport}>
          <DownloadIcon className='size-4' /> 导出 vCard
        </Button>
      </div>

      {/* 紧凑表格:table-fixed + colgroup 让拖动后的像素宽度精确生效 */}
      <div ref={containerRef} className='flex-1 overflow-y-auto'>
        <Table className='table-fixed' style={{ width: layout.tableWidth }}>
          <colgroup>
            <col style={{ width: SELECT_COLUMN_WIDTH }} />
            {COLUMN_KEYS.map((key) => (
              <col key={key} style={{ width: widths[key] }} />
            ))}
            {/* 宽屏余量:尾随空白列(无表头、无内容),只用于把表格撑满容器 */}
            <col style={{ width: layout.spacerWidth }} />
          </colgroup>
          <TableHeader>
            <TableRow>
              <TableHead />
              {COLUMN_HEADERS.map(({ key, label }) => (
                <TableHead key={key} className='relative'>
                  <span className='block truncate pr-2'>{label}</span>
                  <ResizeHandle
                    label={label}
                    onPointerDown={(e) => startResize(e, key)}
                    onPointerMove={moveResize}
                    onPointerUp={endResize}
                    onKeyDown={(e) => nudgeResize(e, key)}
                  />
                </TableHead>
              ))}
              <TableHead />
            </TableRow>
          </TableHeader>
          <TableBody>
            {showPersons &&
              pagePersons.map((person) => (
                <TableRow
                  key={person.id}
                  className={cn(
                    'cursor-pointer border-l-4',
                    accessRowClass(person.access)
                  )}
                  data-state={
                    selectedTarget?.type === 'persons' &&
                    selectedTarget.id === person.id
                      ? 'selected'
                      : undefined
                  }
                  onClick={() => onSelect({ type: 'persons', id: person.id })}>
                  <TableCell>
                    <Checkbox
                      checked={checked.has(checkKey('persons', person.id))}
                      aria-label={`选择 ${person.last_name}${person.first_name}`}
                      onCheckedChange={(v) =>
                        handleCheck('persons', person.id, v === true)
                      }
                      onClick={(e) => e.stopPropagation()}
                    />
                  </TableCell>
                  <TableCell data-col='name' className='truncate font-medium'>
                    {person.last_name}
                    {person.first_name}
                    {person.nickname && (
                      <span className='text-muted-foreground ml-1 text-xs font-normal'>
                        ({person.nickname})
                      </span>
                    )}
                    <AccessBadge access={person.access} className='ml-1' />
                  </TableCell>
                  <TableCell
                    data-col='position'
                    className='text-muted-foreground truncate'>
                    {positionLabel(positionIndex.get(person.id))}
                  </TableCell>
                  <TableCell data-col='tags'>
                    <div className='flex flex-wrap gap-1'>
                      {tagsOf(person).map((tag) => (
                        <Badge
                          key={tag}
                          variant='outline'
                          className='text-[10px]'>
                          {tag}
                        </Badge>
                      ))}
                    </div>
                  </TableCell>
                  <TableCell
                    data-col='contact'
                    className='text-muted-foreground truncate'>
                    {person.mobile || '—'}
                  </TableCell>
                  <TableCell data-col='trust'>
                    <TrustStars value={person.trust_level} />
                  </TableCell>
                  <TableCell />
                </TableRow>
              ))}
            {showOrgs &&
              pageOrgs.map((org) => (
                <TableRow
                  key={org.id}
                  className={cn(
                    'cursor-pointer border-l-4',
                    accessRowClass(org.access)
                  )}
                  data-state={
                    selectedTarget?.type === 'organizations' &&
                    selectedTarget.id === org.id
                      ? 'selected'
                      : undefined
                  }
                  onClick={() =>
                    onSelect({ type: 'organizations', id: org.id })
                  }>
                  <TableCell>
                    <Checkbox
                      checked={checked.has(checkKey('organizations', org.id))}
                      aria-label={`选择 ${org.name}`}
                      onCheckedChange={(v) =>
                        handleCheck('organizations', org.id, v === true)
                      }
                      onClick={(e) => e.stopPropagation()}
                    />
                  </TableCell>
                  <TableCell data-col='name' className='truncate font-medium'>
                    {org.name}
                    <AccessBadge access={org.access} className='ml-1' />
                  </TableCell>
                  {/* 组织没有「单位/职务」:类型统一显示在「标签 / 类型」列 */}
                  <TableCell data-col='position' />
                  <TableCell data-col='tags'>
                    {org.type && <Badge variant='secondary'>{org.type}</Badge>}
                  </TableCell>
                  <TableCell
                    data-col='contact'
                    className='text-muted-foreground truncate'>
                    {org.phone || '—'}
                  </TableCell>
                  <TableCell data-col='trust'>
                    <TrustStars value={org.importance_level} />
                  </TableCell>
                  <TableCell />
                </TableRow>
              ))}
          </TableBody>
        </Table>
        {isEmpty && (
          <p className='text-muted-foreground p-4 text-center text-sm'>
            {emptyHint}
          </p>
        )}
      </div>

      {/* 客户端分页器:仅当结果超过一页时显示;全选/导出只作用于当前页 */}
      {totalPages > 1 && (
        <div className='flex items-center justify-center gap-2 border-t px-2 py-1'>
          <Button
            size='sm'
            variant='outline'
            disabled={currentPage <= 1}
            onClick={() => goToPage(currentPage - 1)}>
            上一页
          </Button>
          <span className='text-muted-foreground text-xs'>
            第 {currentPage} / {totalPages} 页 · 共 {rows.length}{' '}
            条（全选与导出仅限当前页）
          </span>
          <Button
            size='sm'
            variant='outline'
            disabled={currentPage >= totalPages}
            onClick={() => goToPage(currentPage + 1)}>
            下一页
          </Button>
          {/* 跳页:输入页码后回车或点「跳转」;非法/空值禁用跳转,越界由 goToPage 夹紧 */}
          <form
            className='flex items-center gap-1'
            onSubmit={(e) => {
              e.preventDefault()
              const target = parsePageInput(jumpValue, totalPages)
              if (target === null) return
              goToPage(target)
              setJumpValue('')
            }}>
            <Input
              value={jumpValue}
              inputMode='numeric'
              aria-label='跳转到页码'
              placeholder='页码'
              className='h-8 w-16 px-2 text-center text-xs'
              onChange={(e) => setJumpValue(e.target.value)}
            />
            <Button
              size='sm'
              type='submit'
              variant='outline'
              disabled={parsePageInput(jumpValue, totalPages) === null}>
              跳转
            </Button>
          </form>
        </div>
      )}
    </div>
  )
}
