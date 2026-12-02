import { Button } from '@/components/ui/button'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger
} from '@/components/ui/dropdown-menu'
import { latestEmploymentEventFor } from '@/lib/position-rows'
import { buildPositionIndex, type PositionSlots } from '@/lib/position-slots'
import { canEditAccess } from '@/lib/social-access'
import { errorToast, successToast } from '@/lib/toast'
import { buildVCard } from '@/lib/vcard'
import { employmentEventsQueryOptions } from '@/services/api-events'
import { deletePerson, personDetailQueryOptions } from '@/services/api-persons'
import {
  useMutation,
  useQuery,
  useQueryClient,
  useSuspenseQuery
} from '@tanstack/react-query'
import {
  ChevronDownIcon,
  PencilIcon,
  PlusIcon,
  QrCodeIcon,
  Trash2Icon
} from 'lucide-react'
import { useMemo, useState } from 'react'
import AccessBadge from './access-badge'
import AccessBanner from './access-banner'
import EventFormDialog from './event-form-dialog'
import ExperiencePanel from './experience-panel'
import PersonEventsTab from './person-events-tab'
import PersonForm from './person-form'
import PersonNetworkTab from './person-network-tab'
import PersonOverview from './person-overview'
import { SimpleTabs } from './simple-tabs'
import VCardQrDialog from './vcard-qr-dialog'

// 派生缺省值:该人没有任职事件时回落空位次,概况六行按「空值占位」处理(显示「—」)
const EMPTY_POSITIONS: PositionSlots = {
  units: ['', '', ''],
  titles: ['', '', '']
}

// 「编辑」下拉只保留两项;「新增任职」入口已删除(连带分隔线),
// 并列位次的录入统一改到联系人编辑页的「当前任职」区块。
export const EDIT_MENU_ITEMS = [
  { key: 'edit-person', label: '编辑联系人' },
  { key: 'add-event', label: '新增事件' }
] as const

// 人员详情:概况/关系/事件 三个 Tab(任职履历事件化,单位与职务全部由「任职」事件派生)。
// 概况的单位1-3/职务1-3 只读、空值占位(缺值显示「—」),录入入口在联系人编辑页。
// 关系不再是独立集合,「关系」页签展示按对方聚合的事件人脉;
// 删除人员只删人员档,事件保留(参与方显示"已删除"),完成后回调 onDeleted 清空选中
export default function PersonDetail({
  personId,
  onDeleted,
  onSelectTarget
}: {
  personId: string
  onDeleted?: () => void
  onSelectTarget?: (target: {
    type: 'persons' | 'organizations'
    id: string
  }) => void
}) {
  const { data: person } = useSuspenseQuery(personDetailQueryOptions(personId))
  // 单位/职务的并列位次由「任职」事件派生:与列表/导出同源(employmentEventsQueryOptions),
  // 概况六行与二维码展示同一口径;queryKey 挂在 ['persons'] 前缀下,事件变更即刷新
  const employmentEvents = useQuery(employmentEventsQueryOptions())
  const positionIndex = useMemo(
    () => buildPositionIndex(employmentEvents.data ?? []),
    [employmentEvents.data]
  )
  const positions = positionIndex.get(person.id) ?? EMPTY_POSITIONS
  // 通用「新增事件」弹窗的回溯守卫:取该人最新任职事件日期(与当前任职六行同源取法);
  // 弹窗内再按 type === 任职 精确判定,非任职事件不弹确认。
  const latestEmploymentEvent = useMemo(
    () => latestEmploymentEventFor(employmentEvents.data ?? [], person.id),
    [employmentEvents.data, person.id]
  )
  const [editing, setEditing] = useState(false)
  const [showQr, setShowQr] = useState(false)
  const [eventOpen, setEventOpen] = useState(false)
  // 当前页签由详情持有：「查看全部」需要从概况切到关系页签
  const [activeTab, setActiveTab] = useState('overview')
  const queryClient = useQueryClient()
  // 只有 own/public 记录可编辑/删除;share 为共享只读,隐藏写入口(后端仍会 403 兜底)。
  const canEdit = canEditAccess(person.access)

  const deleteMutation = useMutation({
    mutationFn: deletePerson,
    onSuccess: () => {
      successToast('已删除')
      queryClient.invalidateQueries({ queryKey: ['persons'] })
      onDeleted?.()
    },
    onError: (error) => errorToast('删除失败', error)
  })

  if (editing) {
    return (
      <PersonForm
        key={person.id}
        person={person}
        onCancel={() => setEditing(false)}
        onSaved={() => setEditing(false)}
        onMerged={(id) => {
          // 合并后当前编辑记录可能已被删除,退出编辑态并切到保留者详情
          setEditing(false)
          onSelectTarget?.({ type: 'persons', id })
        }}
      />
    )
  }

  if (showQr) {
    return (
      <VCardQrDialog
        title='通讯录二维码'
        name={`${person.last_name}${person.first_name}`}
        vcard={buildVCard(person, positions)}
        hint='用手机相机或微信扫码即可添加联系人'
        overLimitText='联系人信息过多,超出二维码容量上限'
        onClose={() => setShowQr(false)}
      />
    )
  }

  return (
    <div className='flex h-full flex-col gap-3 p-2'>
      {/* 窄屏放不下时按钮组整体换行,避免挤压姓名标题 */}
      <div className='flex flex-wrap items-center justify-between gap-2'>
        <div className='flex min-w-0 items-center gap-2'>
          <h1 className='text-xl font-bold'>
            {person.last_name}
            {person.first_name}
          </h1>
          <AccessBadge access={person.access} />
        </div>
        <div className='flex items-center gap-2'>
          {/* 编辑入口收敛为下拉,只保留「编辑联系人」「新增事件」;
            概况页保持只读,单位与职务(并列位次)的录入统一在联系人编辑页「当前任职」。
            share(共享只读)记录没有编辑权:隐藏编辑/删除,但保留「新增事件」——
            事件是独立记录,不构成对当前联系人的修改。 */}
          {canEdit ? (
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <Button
                  variant='outline'
                  size='sm'
                  className='min-w-32 justify-center'>
                  <PencilIcon className='size-4' /> 编辑
                  <ChevronDownIcon className='size-3 opacity-60' />
                </Button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align='end'>
                {EDIT_MENU_ITEMS.map((item) => (
                  <DropdownMenuItem
                    key={item.key}
                    onSelect={() =>
                      item.key === 'edit-person'
                        ? setEditing(true)
                        : setEventOpen(true)
                    }>
                    {item.key === 'edit-person' ? (
                      <PencilIcon className='size-4' />
                    ) : (
                      <PlusIcon className='size-4' />
                    )}
                    {item.label}
                  </DropdownMenuItem>
                ))}
              </DropdownMenuContent>
            </DropdownMenu>
          ) : (
            <Button
              variant='outline'
              size='sm'
              onClick={() => setEventOpen(true)}>
              <PlusIcon className='size-4' /> 新增事件
            </Button>
          )}
          <Button
            variant='outline'
            size='sm'
            onClick={() => {
              // 姓名双空时 buildVCard 返回空串,无法生成二维码
              if (!buildVCard(person)) {
                errorToast('该联系人缺少姓名', '无法生成二维码')
                return
              }
              setShowQr(true)
            }}>
            <QrCodeIcon className='size-4' /> 二维码
          </Button>
          {canEdit && (
            <Button
              variant='destructive'
              size='sm'
              onClick={() => {
                if (
                  confirm(
                    `确定删除「${person.last_name}${person.first_name}」?该人员的联系人关系事件将保留(对方显示为已删除);此操作不可撤销。`
                  )
                ) {
                  deleteMutation.mutate(person.id)
                }
              }}>
              <Trash2Icon className='size-4' /> 删除
            </Button>
          )}
        </div>
      </div>

      <AccessBanner
        access={person.access}
        ownerName={person.ownerName}
        visibility={person.visibility}
      />

      <SimpleTabs
        tabs={[
          { value: 'overview', label: '概况' },
          { value: 'network', label: '关系' },
          { value: 'events', label: '事件' }
        ]}
        defaultValue='overview'
        value={activeTab}
        onValueChange={setActiveTab}>
        {(active) => (
          <>
            {active === 'overview' && (
              <div className='flex flex-col gap-4 lg:flex-row'>
                <div className='min-w-0 flex-1'>
                  <PersonOverview person={person} positions={positions} />
                </div>
                <aside className='w-full shrink-0 lg:w-[360px]'>
                  <ExperiencePanel
                    personId={personId}
                    onSelectTarget={onSelectTarget}
                    onViewAllNetwork={() => setActiveTab('network')}
                  />
                </aside>
              </div>
            )}
            {active === 'network' && (
              <PersonNetworkTab
                personId={personId}
                onSelectTarget={onSelectTarget}
              />
            )}
            {active === 'events' && (
              <PersonEventsTab
                personId={personId}
                onSelectTarget={onSelectTarget}
              />
            )}
          </>
        )}
      </SimpleTabs>
      <EventFormDialog
        open={eventOpen}
        prefill={{
          kind: 'p',
          id: personId,
          label: `${person.last_name}${person.first_name}`
        }}
        backdateGuardDate={latestEmploymentEvent?.happen_at}
        onOpenChange={setEventOpen}
      />
    </div>
  )
}
