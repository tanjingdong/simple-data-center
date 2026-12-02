import AutoCompleteField from '@/components/form/autocomplete-field'
import InputField from '@/components/form/input-field'
import TextAreaField from '@/components/form/text-area-field'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import {
  Form,
  FormControl,
  FormField,
  FormItem,
  FormLabel,
  FormMessage
} from '@/components/ui/form'
import { Input } from '@/components/ui/input'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue
} from '@/components/ui/select'
import { useDebouncedValue } from '@/hooks/use-debounced-value'
import { type TagPoolEntry } from '@/lib/person-tags'
import {
  latestEmploymentEventFor,
  positionRows,
  resolvePositionSlotAction
} from '@/lib/position-rows'
import { buildPositionIndex, type PositionSlots } from '@/lib/position-slots'
import { errorToast, successToast } from '@/lib/toast'
import { EMPLOYMENT_TYPE, type Event } from '@/schemas/event-schema'
import {
  DEFAULT_TRUST_LEVEL,
  Person,
  PersonFormFields,
  personFormSchema,
  politicalStatusOptions,
  trustLevelOptions
} from '@/schemas/person-schema'
import { employmentEventsQueryOptions } from '@/services/api-events'
import {
  PersonWithOrg,
  createPerson,
  duplicatePersonCandidatesQueryOptions,
  hasDuplicateCriteria,
  personTagPoolQueryOptions,
  updatePerson
} from '@/services/api-persons'
import { type MergeInput } from '@/services/api-pim-merge'
import type { Access } from '@/services/api-social'
import { zodResolver } from '@hookform/resolvers/zod'
import {
  keepPreviousData,
  useMutation,
  useQuery,
  useQueryClient
} from '@tanstack/react-query'
import { useMemo, useState } from 'react'
import {
  useForm,
  useWatch,
  type Resolver,
  type UseFormReturn
} from 'react-hook-form'
import AccessBanner from './access-banner'
import DuplicatePersonHint from './duplicate-person-hint'
import EventFormDialog from './event-form-dialog'
import MergeDialog from './merge-dialog'
import TagSuggestRow from './tag-suggest-row'
import VisibilitySelect from './visibility-select'

// 派生缺省值:该人没有任职事件时回落空位次,「当前任职」六行按空位处理(显示「+」)
const EMPTY_POSITIONS: PositionSlots = {
  units: ['', '', ''],
  titles: ['', '', '']
}

// 标签字段输入块:文本框唯一事实源 + 下方候选行(行为风格对齐本文件 trust_level 块)
function TagFieldRow({
  form,
  name,
  label,
  pool
}: {
  form: UseFormReturn<PersonFormFields>
  name: 'person_tags' | 'social_tags'
  label: string
  pool: TagPoolEntry[]
}) {
  return (
    <FormField
      control={form.control}
      name={name}
      render={({ field }) => (
        <FormItem>
          <div className='flex items-baseline justify-between'>
            <FormLabel>{label}</FormLabel>
            <FormMessage className='text-xs font-normal' />
          </div>
          <FormControl>
            <Input {...field} value={(field.value as string) ?? ''} />
          </FormControl>
          <TagSuggestRow
            pool={pool}
            text={(field.value as string) ?? ''}
            onChange={(value) => field.onChange(value)}
          />
        </FormItem>
      )}
    />
  )
}

// 人员新建/编辑共用表单;字段按「个人信息/当前任职/联系信息/人脉信息/个人档案/经历信息」分组
export default function PersonForm({
  person,
  onCancel,
  onSaved,
  onMerged
}: {
  person?: Person
  onCancel(): void
  onSaved(): void
  onMerged?(survivorId: string): void
}) {
  const queryClient = useQueryClient()

  // 可见性只有创建者(own)能改;共享/公开记录即使可编辑内容,也不能改归属可见性。
  const canChangeVisibility = !person || person.access === 'own'

  // 标签候选池(最近更新 10 人聚合);失败/加载中静默,由 TagSuggestRow 空池隐藏兜底
  const tagPoolQuery = useQuery(personTagPoolQueryOptions())

  // 「当前任职」六行:口径与详情/概况完全一致(最新任职事件的并列位次)。
  // 新建联系人尚无 person.id,不发查询,六行全部落空位。
  const employmentEventsQuery = useQuery({
    ...employmentEventsQueryOptions(),
    enabled: Boolean(person)
  })
  const positions = useMemo<PositionSlots>(() => {
    if (!person) return EMPTY_POSITIONS
    return (
      buildPositionIndex(employmentEventsQuery.data ?? []).get(person.id) ??
      EMPTY_POSITIONS
    )
  }, [person, employmentEventsQuery.data])
  // 编辑链向同一条事件:有值位的链接打开「该人最新任职事件」的编辑弹窗
  const latestEmploymentEvent = useMemo(
    () =>
      person
        ? latestEmploymentEventFor(employmentEventsQuery.data ?? [], person.id)
        : undefined,
    [person, employmentEventsQuery.data]
  )
  // 任职位次数据未就绪(首次加载中/加载失败)时,空位「+」禁用:
  // 数据没回来就点会建出与现状不符的「最新」事件;新建联系人走「先保存」提示,不受此限。
  const employmentQueryBlocked =
    Boolean(person) &&
    (employmentEventsQuery.isPending || employmentEventsQuery.isError)
  const employmentBlockedHint = employmentEventsQuery.isError
    ? '任职数据加载失败，暂时无法新增任职事件，请稍后重试'
    : '任职数据加载中，暂时无法新增任职事件'
  // 任职弹窗:create=空位新建一条任职事件(按模型成为最新);
  // edit=编辑该人最新任职事件(所有有值位次指向同一条)
  const [employmentDialog, setEmploymentDialog] = useState<
    { mode: 'create' } | { mode: 'edit'; event: Event } | null
  >(null)

  // schema 带 default('') 的字段使 zod 输入类型为可选,与 RHF 期望的字段类型不完全一致,
  // 故按输出类型(即 PersonFormFields)断言 resolver;同时显式声明转换值类型避免泛型别名未解析
  const form = useForm<PersonFormFields, any, PersonFormFields>({
    resolver: zodResolver(personFormSchema) as Resolver<PersonFormFields>,
    defaultValues: person
      ? {
          last_name: person.last_name,
          first_name: person.first_name,
          // 响应解析 schema 对枚举字段用宽松 string,此处收敛为表单枚举类型
          gender: person.gender as PersonFormFields['gender'],
          birthday: person.birthday,
          id_card: person.id_card,
          ethnicity: person.ethnicity,
          blood_type: person.blood_type as PersonFormFields['blood_type'],
          zodiac: person.zodiac,
          native_place: person.native_place,
          birth_place: person.birth_place,
          political_status:
            person.political_status as PersonFormFields['political_status'],
          person_tags: person.person_tags,
          social_tags: person.social_tags,
          nickname: person.nickname,
          legal_info: person.legal_info,
          graduate_school: person.graduate_school,
          degree: person.degree as PersonFormFields['degree'],
          major: person.major,
          continuing_edu: person.continuing_edu,
          mobile: person.mobile,
          office_phone: person.office_phone,
          email: person.email,
          office_address: person.office_address,
          home_address: person.home_address,
          interests: person.interests,
          children_info: person.children_info,
          taboo: person.taboo,
          concern: person.concern,
          trust_level: person.trust_level,
          visibility: person.visibility ?? 'private'
        }
      : {
          last_name: '',
          first_name: '',
          gender: '',
          birthday: '',
          id_card: '',
          ethnicity: '',
          blood_type: '',
          zodiac: '',
          native_place: '',
          birth_place: '',
          political_status: '',
          person_tags: '',
          social_tags: '',
          nickname: '',
          legal_info: '',
          graduate_school: '',
          degree: '',
          major: '',
          continuing_edu: '',
          mobile: '',
          office_phone: '',
          email: '',
          office_address: '',
          home_address: '',
          interests: '',
          children_info: '',
          taboo: '',
          concern: '',
          trust_level: DEFAULT_TRUST_LEVEL,
          visibility: 'private'
        }
  })

  const saveMutation = useMutation({
    mutationFn: (data: PersonFormFields) =>
      person ? updatePerson(person.id, data) : createPerson(data),
    onSuccess: () => {
      successToast(person ? '已保存' : '已创建')
      queryClient.invalidateQueries({ queryKey: ['persons'] })
      onSaved()
    },
    onError: (error) => errorToast(person ? '保存失败' : '创建失败', error)
  })

  // 重复联系人检索:监听姓/名/手机,去抖后查询聚合列并做拼接精确判定;编辑模式排除自身
  const watchedLastName = useWatch({ control: form.control, name: 'last_name' })
  const watchedFirstName = useWatch({
    control: form.control,
    name: 'first_name'
  })
  const watchedMobile = useWatch({ control: form.control, name: 'mobile' })
  const duplicateParams = useMemo(
    () => ({
      lastName: watchedLastName ?? '',
      firstName: watchedFirstName ?? '',
      mobile: watchedMobile ?? '',
      excludeId: person?.id
    }),
    [watchedLastName, watchedFirstName, watchedMobile, person?.id]
  )
  const debouncedDuplicateParams = useDebouncedValue(duplicateParams, 400)
  const duplicatesQuery = useQuery({
    ...duplicatePersonCandidatesQueryOptions(debouncedDuplicateParams),
    // 加载新结果时保留旧候选,避免警示块闪烁
    placeholderData: keepPreviousData
  })
  // 条件清空后即便缓存里还留着上一次结果(keepPreviousData)也不再展示,避免残留警示
  const duplicateCandidates = hasDuplicateCriteria(debouncedDuplicateParams)
    ? (duplicatesQuery.data ?? [])
    : []

  // 当前表单里的姓名(A 侧);合并资格判定与对话框标签都用它
  const currentName = {
    last_name: watchedLastName ?? '',
    first_name: watchedFirstName ?? ''
  }
  const currentNameLabel = currentName.last_name + currentName.first_name

  // 合并入口:A 侧字段在点击瞬间冻结为快照(预览查询键包含 input,不能每次渲染重建);
  // 候选姓名同时冻结,避免候选列表随后刷新导致对话框标签变化。
  const [mergeInput, setMergeInput] = useState<MergeInput | null>(null)
  const [mergeOtherLabel, setMergeOtherLabel] = useState('')
  // 合并双方的可编辑性来自各自记录的 access(对话框据此禁用提交)。
  const [mergeAccess, setMergeAccess] = useState<{
    editing?: Access
    other?: Access
  }>({})

  // 新建模式没有 person,不提供合并入口
  function openMerge(candidate: PersonWithOrg) {
    if (!person) return
    setMergeInput({
      kind: 'persons',
      editingId: person.id,
      otherId: candidate.id,
      fields: form.getValues()
    })
    setMergeAccess({ editing: person.access, other: candidate.access })
    setMergeOtherLabel(
      `${candidate.last_name}${candidate.first_name}` || '未命名联系人'
    )
  }

  function closeMerge() {
    setMergeInput(null)
    setMergeOtherLabel('')
    setMergeAccess({})
  }

  // 「当前任职」行点击:有值→编辑最新任职事件;空位→新建任职事件;
  // 新建联系人(尚未落库,无 person.id)→ 只提示先保存,不打开弹窗。
  function handlePositionRowClick(row: { label: string; value: string }) {
    const action = resolvePositionSlotAction({
      value: row.value,
      hasPerson: Boolean(person)
    })
    if (action === 'unsaved') {
      errorToast('请先保存联系人，再创建单位和职务')
      return
    }
    if (action === 'create') {
      // 数据未就绪时按钮本身已禁用;这里再兜一层,避免键盘/样式异常时建出重复事件
      if (employmentQueryBlocked) return
      setEmploymentDialog({ mode: 'create' })
      return
    }
    if (!latestEmploymentEvent) {
      errorToast('未找到该联系人的任职事件', row.label)
      return
    }
    setEmploymentDialog({ mode: 'edit', event: latestEmploymentEvent })
  }

  return (
    <Form {...form}>
      <form
        className='mx-auto max-w-2xl space-y-4 pb-8'
        onSubmit={form.handleSubmit((data) => saveMutation.mutate(data))}>
        {/* 标题与操作行吸顶:窗口滚动下贴视口,top-10 避让上方 h-10 返回条 */}
        <div className='bg-background sticky top-10 z-20 flex items-center justify-between border-b py-2'>
          <h1 className='text-xl font-bold'>
            {person ? '编辑人员' : '新增人员'}
          </h1>
          <div className='flex gap-2'>
            <Button type='button' variant='outline' onClick={onCancel}>
              取消
            </Button>
            <Button type='submit' disabled={saveMutation.isPending}>
              保存
            </Button>
          </div>
        </div>

        {person && (
          <AccessBanner
            access={person.access}
            ownerName={person.ownerName}
            visibility={person.visibility}
          />
        )}

        {/* 疑似重复联系人警示(仅命中时显示,标题栏之下);合并入口仅编辑模式出现 */}
        <DuplicatePersonHint
          persons={duplicateCandidates}
          canMerge={Boolean(person)}
          currentName={currentName}
          onMerge={openMerge}
        />

        {/* 分组 1:个人信息(姓/名/昵称/性别/生日/民族/血型/生肖/籍贯/出生地/政治面貌/法人信息);单位/职务改由事件记录 */}
        <Card>
          <CardHeader className='pb-2'>
            <CardTitle className='text-base'>个人信息</CardTitle>
          </CardHeader>
          <CardContent className='grid grid-cols-2 gap-3'>
            <InputField form={form} name='last_name' label='姓' />
            <InputField form={form} name='first_name' label='名' />
            <InputField form={form} name='nickname' label='昵称' />
            <AutoCompleteField
              form={form}
              name='gender'
              label='性别'
              options={['男', '女']}
            />
            <InputField form={form} name='birthday' label='生日' />
            <InputField form={form} name='id_card' label='身份证号' />
            <InputField form={form} name='ethnicity' label='民族' />
            <AutoCompleteField
              form={form}
              name='blood_type'
              label='血型'
              options={['A', 'B', 'AB', 'O']}
            />
            <InputField form={form} name='zodiac' label='生肖' />
            <InputField form={form} name='native_place' label='籍贯' />
            <InputField form={form} name='birth_place' label='出生地' />
            <AutoCompleteField
              form={form}
              name='political_status'
              label='政治面貌'
              options={[...politicalStatusOptions]}
            />
            <InputField form={form} name='legal_info' label='法人信息' />
          </CardContent>
        </Card>

        {/* 分组 1.5:当前任职(六个预留栏位)。数据与详情/概况同源:最新任职事件的并列位次。
            有值 → 打开该人「最新任职事件」的编辑弹窗(所有有值位次编辑链向同一条事件);
            空位 → 新建一条「任职」事件(预填类型「任职」+ 本人 token),按模型它将成为最新;
            新建联系人尚未落库(无 person.id)时只提示先保存,不打开弹窗。 */}
        <Card>
          <CardHeader className='pb-2'>
            <CardTitle className='text-base'>当前任职</CardTitle>
          </CardHeader>
          <CardContent className='flex flex-col'>
            {positionRows(positions).map((row) => (
              <div
                key={row.label}
                className='flex min-w-0 items-center gap-2 py-1 text-sm'>
                <span className='text-muted-foreground w-20 shrink-0'>
                  {row.label}
                </span>
                {row.value !== '' ? (
                  <button
                    type='button'
                    className='text-primary max-w-full truncate text-left underline-offset-4 hover:underline'
                    title={`编辑最新任职事件：${row.value}`}
                    onClick={() => handlePositionRowClick(row)}>
                    {row.value}
                  </button>
                ) : (
                  <button
                    type='button'
                    aria-label={`新增${row.label}`}
                    title={
                      employmentQueryBlocked ? employmentBlockedHint : undefined
                    }
                    disabled={employmentQueryBlocked}
                    className='border-input text-muted-foreground hover:bg-muted/60 inline-flex size-6 shrink-0 items-center justify-center rounded-md border text-sm leading-none disabled:cursor-not-allowed disabled:opacity-50'
                    onClick={() => handlePositionRowClick(row)}>
                    +
                  </button>
                )}
              </div>
            ))}
            <p className='text-muted-foreground mt-2 text-xs'>
              新建任职事件会成为最新一条，并替换上方六项；行序即位次，请把要保留的岗位一并写全
            </p>
            {employmentQueryBlocked && (
              <p className='text-muted-foreground text-xs'>
                {employmentBlockedHint}
              </p>
            )}
          </CardContent>
        </Card>

        {/* 分组 2:联系信息(手机/座机/邮箱/办公地址/住宅地址) */}
        <Card>
          <CardHeader className='pb-2'>
            <CardTitle className='text-base'>联系信息</CardTitle>
          </CardHeader>
          <CardContent className='grid grid-cols-2 gap-3'>
            <InputField form={form} name='mobile' label='手机' />
            <InputField form={form} name='office_phone' label='座机' />
            <InputField form={form} name='email' label='邮箱' />
            <InputField form={form} name='office_address' label='办公地址' />
            <InputField form={form} name='home_address' label='住宅地址' />
          </CardContent>
        </Card>

        {/* 分组 3:人脉信息(人脉标签/社会标签/信任评级);标签输入框下候选行可点击填入,数据源为最近更新 10 人 */}
        <Card>
          <CardHeader className='pb-2'>
            <CardTitle className='text-base'>人脉信息</CardTitle>
          </CardHeader>
          <CardContent className='grid grid-cols-2 gap-3'>
            <TagFieldRow
              form={form}
              name='person_tags'
              label='人脉标签'
              pool={tagPoolQuery.data?.person ?? []}
            />
            <TagFieldRow
              form={form}
              name='social_tags'
              label='社会标签'
              pool={tagPoolQuery.data?.social ?? []}
            />
            <FormField
              control={form.control}
              name='trust_level'
              render={({ field }) => (
                <FormItem>
                  <div className='flex items-baseline justify-between'>
                    <FormLabel>信任评级</FormLabel>
                    <FormMessage className='text-xs font-normal' />
                  </div>
                  <Select
                    value={String(field.value)}
                    onValueChange={(value) => field.onChange(Number(value))}>
                    <FormControl>
                      <SelectTrigger>
                        <SelectValue placeholder='选择评级' />
                      </SelectTrigger>
                    </FormControl>
                    <SelectContent>
                      {trustLevelOptions.map((level) => (
                        <SelectItem key={level} value={String(level)}>
                          {level} 星
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </FormItem>
              )}
            />
            <FormField
              control={form.control}
              name='visibility'
              render={({ field }) => (
                <FormItem>
                  <div className='flex items-baseline justify-between'>
                    <FormLabel>可见性</FormLabel>
                    <FormMessage className='text-xs font-normal' />
                  </div>
                  <FormControl>
                    <VisibilitySelect
                      disabled={!canChangeVisibility}
                      value={field.value}
                      onValueChange={field.onChange}
                    />
                  </FormControl>
                  {!canChangeVisibility && (
                    <p className='text-muted-foreground text-xs'>
                      仅创建者可修改可见性
                    </p>
                  )}
                </FormItem>
              )}
            />
          </CardContent>
        </Card>

        {/* 分组 4:个人档案(兴趣/子女/禁忌/关注 — TextAreaField) */}
        <Card>
          <CardHeader className='pb-2'>
            <CardTitle className='text-base'>个人档案</CardTitle>
          </CardHeader>
          <CardContent className='grid grid-cols-2 gap-3'>
            <TextAreaField form={form} name='interests' label='兴趣' />
            <TextAreaField form={form} name='children_info' label='子女' />
            <TextAreaField form={form} name='taboo' label='禁忌' />
            <TextAreaField form={form} name='concern' label='关注' />
          </CardContent>
        </Card>

        {/* 分组 5:经历信息(毕业学校/学历/专业/继续教育) */}
        <Card>
          <CardHeader className='pb-2'>
            <CardTitle className='text-base'>经历信息</CardTitle>
          </CardHeader>
          <CardContent className='grid grid-cols-2 gap-3'>
            <InputField form={form} name='graduate_school' label='毕业学校' />
            <AutoCompleteField
              form={form}
              name='degree'
              label='学历'
              options={['专科', '本科', '硕士', '博士']}
            />
            <InputField form={form} name='major' label='专业' />
            <InputField form={form} name='continuing_edu' label='继续教育' />
          </CardContent>
        </Card>
      </form>
      {/* 合并确认对话框:预览/提交/失效/提示由对话框自理,本表单只提供 A 侧快照与落点回调 */}
      <MergeDialog
        open={mergeInput !== null}
        kind='persons'
        input={mergeInput}
        editingLabel={currentNameLabel}
        otherLabel={mergeOtherLabel}
        editingAccess={mergeAccess.editing}
        otherAccess={mergeAccess.other}
        onOpenChange={(open) => {
          if (!open) closeMerge()
        }}
        onMerged={(survivorId) => {
          closeMerge()
          onMerged?.(survivorId)
        }}
      />
      {/* 「当前任职」的任职事件弹窗:create=新建(预填类型「任职」+ 本人 token);
          edit=编辑最新任职事件(编辑模式由 EventFormDialog 忽略 prefill/prefillType) */}
      <EventFormDialog
        open={employmentDialog !== null}
        event={
          employmentDialog?.mode === 'edit' ? employmentDialog.event : undefined
        }
        prefill={
          person
            ? { kind: 'p', id: person.id, label: currentNameLabel }
            : undefined
        }
        prefillType={EMPLOYMENT_TYPE}
        backdateGuardDate={latestEmploymentEvent?.happen_at}
        onOpenChange={(open) => {
          if (!open) setEmploymentDialog(null)
        }}
      />
    </Form>
  )
}
