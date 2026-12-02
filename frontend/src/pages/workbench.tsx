import { Button } from '@/components/ui/button'
import { Sheet, SheetContent } from '@/components/ui/sheet'
import { ChatButton } from '@/components/workbench/chat-drawer'
import ControlPanel from '@/components/workbench/control-panel'
import OrganizationDetail from '@/components/workbench/organization-detail'
import OrganizationForm from '@/components/workbench/organization-form'
import PersonDetail from '@/components/workbench/person-detail'
import PersonForm from '@/components/workbench/person-form'
import ResultTable from '@/components/workbench/result-table'
import { mergePersonResults } from '@/lib/person-search-merge'
import { isDefaultSearch, type SearchScope } from '@/lib/selection'
import { pbIdSchema } from '@/schemas/pb-schema'
import {
  emptyOrganizationFilters,
  organizationDetailQueryOptions,
  OrganizationFilters,
  organizationsQueryOptions
} from '@/services/api-organizations'
import {
  emptyPersonFilters,
  personDetailQueryOptions,
  PersonFilters,
  personsByIdsQueryOptions,
  personsMentionedInEventsQueryOptions,
  personsQueryOptions,
  PersonViewMode
} from '@/services/api-persons'
import { useQuery, useSuspenseQuery } from '@tanstack/react-query'
import { ChevronLeftIcon, SearchIcon } from 'lucide-react'
import { ClientResponseError } from 'pocketbase'
import { useState } from 'react'

export type WorkbenchTarget = {
  type: 'persons' | 'organizations'
  id: string
} | null

// 右侧新建模式(打开对应空表单)
type CreatingMode = 'persons' | 'organizations' | null

// 已应用的检索条件(点【查询】后冻结)
interface AppliedSearch {
  query: string
  personFilters: PersonFilters
  orgFilters: OrganizationFilters
}

// 详情接口对「不存在」与「无权查看」统一返回 404(部分路径 403):
// 用同一句模糊提示,不泄漏记录是否存在,也不影响深链返回列表的恢复能力。
function isInvisibleTargetError(error: unknown): boolean {
  return (
    error instanceof ClientResponseError &&
    (error.status === 404 || error.status === 403)
  )
}

export default function WorkbenchPage() {
  // 重复联系人/组织链接在新标签页打开 /social?person=<id> 或 /social?org=<id>:
  // 初始态直接按参数选中该记录;person 优先,参数都非法时为 null(列表态)
  const [target, setTarget] = useState<WorkbenchTarget>(() => {
    const params = new URLSearchParams(window.location.search)
    const personId = params.get('person')
    if (personId && pbIdSchema.safeParse(personId).success) {
      return { type: 'persons', id: personId }
    }
    const orgId = params.get('org')
    return orgId && pbIdSchema.safeParse(orgId).success
      ? { type: 'organizations', id: orgId }
      : null
  })
  const [creating, setCreating] = useState<CreatingMode>(null)
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false)

  // 检索状态(草稿 + 已应用)
  const [scope, setScope] = useState<SearchScope>('all')
  const [viewMode, setViewMode] = useState<PersonViewMode>('recent')
  const [queryDraft, setQueryDraft] = useState('')
  const [personFiltersDraft, setPersonFiltersDraft] =
    useState<PersonFilters>(emptyPersonFilters)
  const [orgFiltersDraft, setOrgFiltersDraft] = useState<OrganizationFilters>(
    emptyOrganizationFilters
  )
  const [applied, setApplied] = useState<AppliedSearch>({
    query: '',
    personFilters: emptyPersonFilters,
    orgFilters: emptyOrganizationFilters
  })

  // 查询列表(始终查询,按 scope 过滤渲染)
  const personsQuery = useSuspenseQuery(
    personsQueryOptions(
      { ...applied.personFilters, query: applied.query },
      viewMode
    )
  )
  const orgsQuery = useSuspenseQuery(
    organizationsQueryOptions({ ...applied.orgFilters, query: applied.query })
  )

  // 检索跨表合并:persons.search_text 已不聚合单位/职务,关键词非空时再从事件纪要
  // 召回人物(summary~关键词 → p token id → 按 id 回查),与直查结果合并成一张表。
  // 两路都用 useQuery(非 suspense):首屏不等召回即可出直查结果。
  const mentionedIdsQuery = useQuery(
    personsMentionedInEventsQueryOptions(applied.query)
  )
  const matchedPersonsQuery = useQuery(
    personsByIdsQueryOptions(
      mentionedIdsQuery.data ?? [],
      applied.personFilters
    )
  )
  const persons = mergePersonResults(
    personsQuery.data,
    matchedPersonsQuery.data ?? []
  )

  // 详情态说明区对象名(与详情组件共享查询缓存,无额外网络开销)
  const targetPerson = useQuery({
    ...personDetailQueryOptions(target?.type === 'persons' ? target.id : ''),
    enabled: target?.type === 'persons'
  })
  const targetOrg = useQuery({
    ...organizationDetailQueryOptions(
      target?.type === 'organizations' ? target.id : ''
    ),
    enabled: target?.type === 'organizations'
  })

  // 说明区文案
  const targetName =
    (targetPerson.data?.last_name || '') +
      (targetPerson.data?.first_name || '') ||
    targetOrg.data?.name ||
    ''
  const summary = creating
    ? creating === 'persons'
      ? '新增人员'
      : '新增组织'
    : target
      ? targetName
        ? `【${targetName}】- 详情`
        : '加载中…'
      : `共 ${persons.length} 人 / ${orgsQuery.data.length} 个组织`

  // 默认检索判断(空条件 = 未检索):空态文案区分。viewMode 不再参与——
  // 默认视图改为「最近更新」后,进入即空列表仍提示"暂无联系人"
  const emptyHint = isDefaultSearch({
    query: applied.query,
    personTags: applied.personFilters.personTags,
    socialTags: applied.personFilters.socialTags,
    nativePlace: applied.personFilters.nativePlace,
    graduateSchool: applied.personFilters.graduateSchool,
    trustLevel: applied.personFilters.trustLevel,
    orgType: applied.orgFilters.type
  })
    ? '暂无联系人'
    : '没有匹配的结果'

  const closeCreating = () => setCreating(null)
  const clearTarget = () => setTarget(null)
  const handleSelect = (t: WorkbenchTarget) => {
    setTarget(t)
    setCreating(null)
    setMobileMenuOpen(false)
  }
  const handleAdd = (type: 'persons' | 'organizations') => {
    setTarget(null)
    setCreating(type)
    setMobileMenuOpen(false)
  }

  const controlPanel = (
    <ControlPanel
      scope={scope}
      viewMode={viewMode}
      queryDraft={queryDraft}
      personFiltersDraft={personFiltersDraft}
      orgFiltersDraft={orgFiltersDraft}
      summary={summary}
      onScopeChange={(s) => {
        setScope(s)
        // 检索切换回到列表态(详情/表单态下切换也应可见列表变化)
        setTarget(null)
        setCreating(null)
      }}
      onViewModeChange={(m) => {
        setViewMode(m)
        setTarget(null)
        setCreating(null)
      }}
      onQueryDraftChange={setQueryDraft}
      onPersonFiltersDraftChange={setPersonFiltersDraft}
      onOrgFiltersDraftChange={setOrgFiltersDraft}
      onApplySearch={() => {
        setApplied({
          query: queryDraft,
          personFilters: personFiltersDraft,
          orgFilters: orgFiltersDraft
        })
        setMobileMenuOpen(false)
      }}
      onClearFilters={() => {
        setQueryDraft('')
        setPersonFiltersDraft(emptyPersonFilters)
        setOrgFiltersDraft(emptyOrganizationFilters)
        setApplied({
          query: '',
          personFilters: emptyPersonFilters,
          orgFilters: emptyOrganizationFilters
        })
        setMobileMenuOpen(false)
      }}
      onAdd={handleAdd}
    />
  )

  // 右栏内容:列表态常驻挂载(隐藏而非卸载),详情/表单态条件渲染
  const detailOrForm = creating ? (
    creating === 'persons' ? (
      <PersonForm onCancel={closeCreating} onSaved={closeCreating} />
    ) : (
      <OrganizationForm onCancel={closeCreating} onSaved={closeCreating} />
    )
  ) : target?.type === 'persons' ? (
    targetPerson.isError ? (
      // 深链 /social?person=<id> 指向已删除/不存在的联系人时,给可恢复的提示,
      // 避免整页落到全局错误页(新标签页里返回按钮往往是 no-op)
      <div className='flex flex-col items-center gap-3 py-16 text-center'>
        <p className='text-muted-foreground text-sm'>
          {isInvisibleTargetError(targetPerson.error)
            ? '无权查看或已删除。'
            : '联系人加载失败，请稍后重试。'}
        </p>
        <Button variant='outline' size='sm' onClick={clearTarget}>
          返回列表
        </Button>
      </div>
    ) : (
      <PersonDetail
        personId={target.id}
        onDeleted={clearTarget}
        onSelectTarget={handleSelect}
      />
    )
  ) : target?.type === 'organizations' ? (
    targetOrg.isError ? (
      // 深链 /social?org=<id> 指向已删除/不存在的组织时,给可恢复的提示,
      // 避免整页落到全局错误页(与上面的联系人分支对称)
      <div className='flex flex-col items-center gap-3 py-16 text-center'>
        <p className='text-muted-foreground text-sm'>
          {isInvisibleTargetError(targetOrg.error)
            ? '无权查看或已删除。'
            : '组织加载失败，请稍后重试。'}
        </p>
        <Button variant='outline' size='sm' onClick={clearTarget}>
          返回列表
        </Button>
      </div>
    ) : (
      <OrganizationDetail
        orgId={target.id}
        onDeleted={clearTarget}
        onSelectTarget={handleSelect}
      />
    )
  ) : null

  return (
    <main className='flex min-h-[calc(100dvh-8rem)] flex-col gap-4 md:flex-row'>
      {/* 窄屏:菜单按钮 + 抽屉 */}
      <div className='md:hidden'>
        <Button
          variant='outline'
          className='w-full'
          onClick={() => setMobileMenuOpen(true)}>
          <SearchIcon className='size-4' /> 搜索 / 菜单
        </Button>
        <Sheet open={mobileMenuOpen} onOpenChange={setMobileMenuOpen}>
          <SheetContent side='left' className='w-[320px] p-0'>
            {controlPanel}
          </SheetContent>
        </Sheet>
      </div>

      {/* 宽屏:常驻左栏控制区 */}
      <div className='hidden w-[300px] shrink-0 md:block'>{controlPanel}</div>

      {/* 右栏:分时使用(页面为窗口滚动,吸顶元素 sticky 直达视口顶) */}
      <section className='flex min-w-0 flex-1 flex-col'>
        {/* 详情/表单态返回条:吸顶 */}
        {detailOrForm && (
          <div className='bg-background sticky top-0 z-30 flex h-10 items-center gap-1 border-b px-2'>
            <Button
              variant='ghost'
              size='sm'
              onClick={() => {
                setCreating(null)
                setTarget(null)
              }}>
              <ChevronLeftIcon className='size-4' /> 返回列表
            </Button>
          </div>
        )}
        <div className={detailOrForm ? 'hidden flex-1' : 'min-h-0 flex-1'}>
          <ResultTable
            persons={persons}
            orgs={orgsQuery.data}
            scope={scope}
            viewMode={viewMode}
            applied={applied}
            selectedTarget={target}
            emptyHint={emptyHint}
            onSelect={handleSelect}
          />
        </div>
        {detailOrForm && <div className='min-h-0 flex-1'>{detailOrForm}</div>}
      </section>
      <ChatButton target={target} />
    </main>
  )
}
