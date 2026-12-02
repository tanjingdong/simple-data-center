import { Button } from '@/components/ui/button'
import { canEditAccess } from '@/lib/social-access'
import { errorToast, successToast } from '@/lib/toast'
import { buildOrgVCard } from '@/lib/vcard'
import {
  deleteOrganization,
  organizationDetailQueryOptions
} from '@/services/api-organizations'
import {
  useMutation,
  useQueryClient,
  useSuspenseQuery
} from '@tanstack/react-query'
import { PencilIcon, PlusIcon, QrCodeIcon, Trash2Icon } from 'lucide-react'
import { useState } from 'react'
import AccessBadge from './access-badge'
import AccessBanner from './access-banner'
import EventFormDialog from './event-form-dialog'
import OrganizationEventsTab from './organization-events-tab'
import OrganizationForm from './organization-form'
import OrganizationOverview from './organization-overview'
import OrganizationPeopleTab from './organization-people-tab'
import { SimpleTabs } from './simple-tabs'
import VCardQrDialog from './vcard-qr-dialog'

// 组织详情:概况/相关人员/事件 三个 Tab(相关人员=全部提及该组织且含人物 token 的事件);编辑进入 OrganizationForm;
// 删除确认后:引用该组织的事件整条保留(事件里的组织 token 仍指向已删组织,参与方显示为已删除),
// 完成后回调 onDeleted 清空选中。人员单位/职务由事件派生,删除组织不会回写人员记录。
export default function OrganizationDetail({
  orgId,
  onDeleted,
  onSelectTarget
}: {
  orgId: string
  onDeleted?: () => void
  onSelectTarget?: (target: {
    type: 'persons' | 'organizations'
    id: string
  }) => void
}) {
  const { data: organization } = useSuspenseQuery(
    organizationDetailQueryOptions(orgId)
  )
  const [editing, setEditing] = useState(false)
  const [showQr, setShowQr] = useState(false)
  const [eventOpen, setEventOpen] = useState(false)
  const queryClient = useQueryClient()
  // 只有 own/public 记录可编辑/删除;share 为共享只读,隐藏写入口(后端仍会 403 兜底)。
  const canEdit = canEditAccess(organization.access)

  const deleteMutation = useMutation({
    mutationFn: deleteOrganization,
    onSuccess: () => {
      successToast('已删除')
      queryClient.invalidateQueries({ queryKey: ['organizations'] })
      onDeleted?.()
    },
    onError: (error) => errorToast('删除失败', error)
  })

  if (editing) {
    return (
      <OrganizationForm
        key={organization.id}
        organization={organization}
        onCancel={() => setEditing(false)}
        onSaved={() => setEditing(false)}
        onMerged={(id) => {
          // 合并后当前编辑记录可能已被删除,退出编辑态并切到保留者详情
          setEditing(false)
          onSelectTarget?.({ type: 'organizations', id })
        }}
      />
    )
  }

  if (showQr) {
    return (
      <VCardQrDialog
        title='组织二维码'
        name={organization.name}
        vcard={buildOrgVCard(organization)}
        hint='用手机相机扫码即可保存组织联系方式'
        overLimitText='组织信息过多,超出二维码容量上限'
        onClose={() => setShowQr(false)}
      />
    )
  }

  return (
    <div className='flex h-full flex-col gap-3 p-2'>
      {/* 窄屏放不下时按钮组整体换行,避免挤压组织名称标题 */}
      <div className='flex flex-wrap items-center justify-between gap-2'>
        <div className='flex min-w-0 items-center gap-2'>
          <h1 className='text-xl font-bold'>{organization.name}</h1>
          <AccessBadge access={organization.access} />
        </div>
        <div className='flex items-center gap-2'>
          <Button
            variant='outline'
            size='sm'
            onClick={() => setEventOpen(true)}>
            <PlusIcon className='size-4' /> 新增事件
          </Button>
          <Button variant='outline' size='sm' onClick={() => setShowQr(true)}>
            <QrCodeIcon className='size-4' /> 二维码
          </Button>
          {canEdit && (
            <>
              <Button
                variant='outline'
                size='sm'
                onClick={() => setEditing(true)}>
                <PencilIcon className='size-4' /> 编辑
              </Button>
              <Button
                variant='destructive'
                size='sm'
                onClick={() => {
                  if (
                    confirm(
                      `确定删除「${organization.name}」?引用该组织的事件将保留(参与方显示为已删除)。此操作不可撤销。`
                    )
                  ) {
                    deleteMutation.mutate(organization.id)
                  }
                }}>
                <Trash2Icon className='size-4' /> 删除
              </Button>
            </>
          )}
        </div>
      </div>

      <AccessBanner
        access={organization.access}
        ownerName={organization.ownerName}
        visibility={organization.visibility}
      />

      <SimpleTabs
        tabs={[
          { value: 'overview', label: '概况' },
          { value: 'people', label: '相关人员' },
          { value: 'events', label: '事件' }
        ]}
        defaultValue='overview'>
        {(active) => (
          <>
            {active === 'overview' && (
              <OrganizationOverview organization={organization} />
            )}
            {active === 'people' && (
              <OrganizationPeopleTab
                orgId={orgId}
                onSelectTarget={onSelectTarget}
              />
            )}
            {active === 'events' && (
              <OrganizationEventsTab
                orgId={orgId}
                onSelectTarget={onSelectTarget}
              />
            )}
          </>
        )}
      </SimpleTabs>
      {/* 头部「新增事件」按钮打开:prefill 当前组织 token */}
      <EventFormDialog
        open={eventOpen}
        prefill={{ kind: 'o', id: orgId, label: organization.name }}
        onOpenChange={setEventOpen}
      />
    </div>
  )
}
