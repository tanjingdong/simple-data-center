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
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue
} from '@/components/ui/select'
import { useDebouncedValue } from '@/hooks/use-debounced-value'
import { errorToast, successToast } from '@/lib/toast'
import {
  DEFAULT_IMPORTANCE_LEVEL,
  importanceLevelOptions,
  Organization,
  OrganizationFormFields,
  organizationFormSchema
} from '@/schemas/organization-schema'
import {
  createOrganization,
  duplicateOrgCandidatesQueryOptions,
  updateOrganization
} from '@/services/api-organizations'
import { type MergeInput } from '@/services/api-pim-merge'
import type { Access } from '@/services/api-social'
import { zodResolver } from '@hookform/resolvers/zod'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useMemo, useState } from 'react'
import { useForm, useWatch, type Resolver } from 'react-hook-form'
import AccessBanner from './access-banner'
import DuplicateOrganizationHint from './duplicate-organization-hint'
import MergeDialog from './merge-dialog'
import VisibilitySelect from './visibility-select'

// 组织新建/编辑共用表单;名称必填,资源评级 1-5,地图链接为可空 URL
export default function OrganizationForm({
  organization,
  onCancel,
  onSaved,
  onMerged
}: {
  organization?: Organization
  onCancel(): void
  onSaved(): void
  onMerged?(survivorId: string): void
}) {
  const queryClient = useQueryClient()

  // 可见性只有创建者(own)能改;共享/公开记录即使可编辑内容,也不能改归属可见性。
  const canChangeVisibility = !organization || organization.access === 'own'

  // schema 带 default 的字段使 zod 输入类型为可选,与 RHF 期望的字段类型不完全一致,
  // 故按输出类型(即 OrganizationFormFields)断言 resolver;同时显式声明转换值类型避免泛型别名未解析
  const form = useForm<OrganizationFormFields, any, OrganizationFormFields>({
    resolver: zodResolver(
      organizationFormSchema
    ) as Resolver<OrganizationFormFields>,
    defaultValues: organization
      ? {
          name: organization.name,
          type: organization.type,
          importance_level: organization.importance_level,
          phone: organization.phone,
          email: organization.email,
          map: organization.map,
          address: organization.address,
          notes: organization.notes,
          visibility: organization.visibility ?? 'private'
        }
      : {
          name: '',
          type: '',
          importance_level: DEFAULT_IMPORTANCE_LEVEL,
          phone: '',
          email: '',
          map: '',
          address: '',
          notes: '',
          visibility: 'private'
        }
  })

  const saveMutation = useMutation({
    mutationFn: (data: OrganizationFormFields) =>
      organization
        ? updateOrganization(organization.id, data)
        : createOrganization(data),
    onSuccess: () => {
      successToast(organization ? '已保存' : '已创建')
      queryClient.invalidateQueries({ queryKey: ['organizations'] })
      onSaved()
    },
    onError: (error) =>
      errorToast(organization ? '保存失败' : '创建失败', error)
  })

  // 组织重名检索:监听名称,去抖后查询聚合列并做 trim 精确判定;编辑模式排除自身。
  // 查询自身在名称为空时禁用(见 duplicateOrgCandidatesQueryOptions),此处再兜底清空,
  // 避免禁用状态下缓存里残留的上一次候选继续展示。
  const watchedName = useWatch({ control: form.control, name: 'name' })
  const duplicateParams = useMemo(
    () => ({ name: watchedName ?? '', excludeId: organization?.id }),
    [watchedName, organization?.id]
  )
  const debouncedDuplicateParams = useDebouncedValue(duplicateParams, 400)
  const duplicatesQuery = useQuery(
    duplicateOrgCandidatesQueryOptions(debouncedDuplicateParams)
  )
  const duplicateCandidates = debouncedDuplicateParams.name.trim()
    ? (duplicatesQuery.data ?? [])
    : []

  // 当前表单里的组织名称(A 侧);合并资格判定与对话框标签都用它
  const currentNameLabel =
    (watchedName ?? '').trim() || organization?.name || ''

  // 合并入口:A 侧字段在点击瞬间冻结为快照(预览查询键包含 input,不能每次渲染重建);
  // 候选名称同时冻结,避免候选列表随后刷新导致对话框标签变化。
  const [mergeInput, setMergeInput] = useState<MergeInput | null>(null)
  const [mergeOtherLabel, setMergeOtherLabel] = useState('')
  // 合并双方的可编辑性来自各自记录的 access(对话框据此禁用提交)。
  const [mergeAccess, setMergeAccess] = useState<{
    editing?: Access
    other?: Access
  }>({})

  // 新建模式没有 organization,不提供合并入口
  function openMerge(candidate: Organization) {
    if (!organization) return
    setMergeInput({
      kind: 'organizations',
      editingId: organization.id,
      otherId: candidate.id,
      fields: form.getValues()
    })
    setMergeAccess({
      editing: organization.access,
      other: candidate.access
    })
    setMergeOtherLabel(candidate.name || '未命名组织')
  }

  function closeMerge() {
    setMergeInput(null)
    setMergeOtherLabel('')
    setMergeAccess({})
  }

  return (
    <Form {...form}>
      <form
        className='mx-auto max-w-2xl space-y-4 pb-8'
        onSubmit={form.handleSubmit((data) => saveMutation.mutate(data))}>
        {/* 标题与操作行吸顶:窗口滚动下贴视口,top-10 避让上方 h-10 返回条 */}
        <div className='bg-background sticky top-10 z-20 flex items-center justify-between border-b py-2'>
          <h1 className='text-xl font-bold'>
            {organization ? '编辑组织' : '新增组织'}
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

        {organization && (
          <AccessBanner
            access={organization.access}
            ownerName={organization.ownerName}
            visibility={organization.visibility}
          />
        )}

        {/* 疑似重复组织警示(仅命中时显示,标题栏之下);合并入口仅编辑模式出现 */}
        <DuplicateOrganizationHint
          orgs={duplicateCandidates}
          canMerge={Boolean(organization)}
          onMerge={openMerge}
        />

        <Card>
          <CardHeader className='pb-2'>
            <CardTitle className='text-base'>基本信息</CardTitle>
          </CardHeader>
          <CardContent className='grid grid-cols-2 gap-3'>
            <InputField form={form} name='name' label='名称' />
            <AutoCompleteField
              form={form}
              name='type'
              label='类型'
              options={[
                '国家机关',
                '事业单位',
                '企业',
                '学校',
                '医院',
                '媒体',
                '社会团体'
              ]}
            />
            <FormField
              control={form.control}
              name='importance_level'
              render={({ field }) => (
                <FormItem>
                  <div className='flex items-baseline justify-between'>
                    <FormLabel>资源评级</FormLabel>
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
                      {importanceLevelOptions.map((level) => (
                        <SelectItem key={level} value={String(level)}>
                          {level} 星
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </FormItem>
              )}
            />
            <InputField form={form} name='phone' label='电话' />
            <InputField form={form} name='email' label='邮箱' />
            <InputField form={form} name='map' label='地图链接' />
            <InputField form={form} name='address' label='地址' />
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
            <div className='col-span-2'>
              <TextAreaField form={form} name='notes' label='备注' rows={4} />
            </div>
          </CardContent>
        </Card>
      </form>
      {/* 合并确认对话框:预览/提交/失效/提示由对话框自理,本表单只提供 A 侧快照与落点回调 */}
      <MergeDialog
        open={mergeInput !== null}
        kind='organizations'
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
    </Form>
  )
}
