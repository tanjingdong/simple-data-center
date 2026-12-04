import ImportanceSelect from '@/components/chronicle/importance-select'
import { Button } from '@/components/ui/button'
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle
} from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { eventBackdateConfirm } from '@/lib/event-date'
import {
  initialEventFormValues,
  shouldResetOnOpen,
  type EventPrefill
} from '@/lib/event-form-reset'
import { mentionConfirmMessage, type EventScene } from '@/lib/event-scene'
import {
  EMPLOYMENT_SUMMARY_TEMPLATE,
  shouldShowSummaryTemplate
} from '@/lib/event-summary-template'
import { errorToast, successToast } from '@/lib/toast'
import {
  Event,
  EventFormFields,
  eventFormSchema,
  eventTypeSuggestions
} from '@/schemas/event-schema'
import { createEvent, updateEvent } from '@/services/api-events'
import { zodResolver } from '@hookform/resolvers/zod'
import { useMutation, useQueryClient } from '@tanstack/react-query'
import { useEffect, useRef } from 'react'
import { useForm, type Resolver } from 'react-hook-form'
import AccessBanner from './access-banner'
import MentionEditor from './mention-editor'
import TagInput from './tag-input'
import VisibilitySelect from './visibility-select'

// 事件录入弹窗:日期 + 类型 + @提及纪要编辑器。
// prefill:从人/组织详情页发起时预插一个 token(保便利);event:编辑模式预填。
// prefillType:新增模式下预置 type(如联系人编辑页「当前任职」的新建任职事件),编辑模式忽略。
// backdateGuardDate:新建模式的回溯日期守卫——所选日期早于该日期时 confirm,
// 取消则不提交(用于「+」新建任职:回溯日期不会成为最新,概况不会变化)。
// submit 只发 happen_at/type/summary(参与方靠 summary 内 token,反查用 summary~)。
export default function EventFormDialog({
  open,
  onOpenChange,
  prefill,
  prefillType,
  backdateGuardDate,
  event,
  scene = 'contact'
}: {
  open: boolean
  onOpenChange(open: boolean): void
  prefill?: EventPrefill
  prefillType?: string
  backdateGuardDate?: string
  event?: Event
  /** 录入场景:contact(联系人窗口)默认私有;chronicle(大事纪)默认公开 */
  scene?: EventScene
}) {
  const queryClient = useQueryClient()
  // 事件可见性只有创建者(own)能改。
  const canChangeVisibility = !event || event.access === 'own'

  const form = useForm<EventFormFields, any, EventFormFields>({
    resolver: zodResolver(eventFormSchema) as Resolver<EventFormFields>,
    defaultValues: initialEventFormValues(
      undefined,
      undefined,
      undefined,
      undefined,
      scene
    )
  })

  // 打开边沿复位所需入参的最新值:每次渲染后同步进 ref,但不放进重置 effect 的依赖。
  // 否则父级重渲染(内联 prefill/prefillType 对象重建、后台数据刷新)会触发
  // form.reset,吞掉用户正在输入的日期与纪要。
  const latestPropsRef = useRef({ prefill, prefillType, event, scene })
  useEffect(() => {
    latestPropsRef.current = { prefill, prefillType, event, scene }
  })
  // 上一轮的 open:把重置收敛为 false→true 的打开边沿,每次打开只初始化一次
  const wasOpenRef = useRef(false)

  useEffect(() => {
    const wasOpen = wasOpenRef.current
    wasOpenRef.current = open
    if (!shouldResetOnOpen(wasOpen, open)) return
    // 打开时用当时最新的 prefill/prefillType/event 初始化
    const latest = latestPropsRef.current
    form.reset(
      initialEventFormValues(
        latest.event,
        latest.prefill,
        latest.prefillType,
        undefined,
        latest.scene
      )
    )
  }, [open, form])

  const mutation = useMutation({
    mutationFn: (data: EventFormFields) =>
      event ? updateEvent(event.id, data) : createEvent(data),
    onSuccess: () => {
      successToast(event ? '事件已更新' : '事件已记录')
      // 跨实体失效:summary 含多参与方,任一相关人/组织的事件缓存都需刷新。
      // 用前缀失效覆盖 ['persons', id, 'events'] 与 ['organizations', id, 'events']。
      queryClient.invalidateQueries({ queryKey: ['persons'] })
      queryClient.invalidateQueries({ queryKey: ['organizations'] })
      queryClient.invalidateQueries({ queryKey: ['chronicle'] })
      form.reset(
        initialEventFormValues(
          undefined,
          undefined,
          undefined,
          undefined,
          scene
        )
      )
      onOpenChange(false)
    },
    onError: (error) => errorToast(event ? '保存失败' : '记录事件失败', error)
  })

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{event ? '编辑事件' : '新增事件'}</DialogTitle>
        </DialogHeader>
        <form
          className='flex flex-col gap-3'
          onSubmit={form.handleSubmit((d) => {
            // 仅新建「任职」事件的回溯日期需要确认:编辑不改变「最新」的选取,
            // 非任职类型(送礼/电话等)回溯也不影响概况的单位/职务六项。
            const confirmMessage = eventBackdateConfirm({
              isEditing: Boolean(event),
              type: d.type,
              date: d.happen_at,
              latestDate: backdateGuardDate
            })
            if (confirmMessage && !confirm(confirmMessage)) return
            // 联系人窗口新建纯文字事件:软提醒一次;取消则不提交。
            const mentionMessage = mentionConfirmMessage(
              d.summary,
              scene,
              Boolean(event)
            )
            if (mentionMessage && !confirm(mentionMessage)) return
            mutation.mutate(d)
          })}>
          {event && (
            <AccessBanner
              access={event.access}
              ownerName={event.ownerName}
              visibility={event.visibility}
            />
          )}
          <div className='space-y-1'>
            <Label>日期</Label>
            <Input type='date' {...form.register('happen_at')} />
            {form.formState.errors.happen_at && (
              <p className='text-destructive text-xs'>
                {form.formState.errors.happen_at.message}
              </p>
            )}
          </div>
          <div className='space-y-1'>
            <Label>类型</Label>
            <Input
              list='event-type-suggestions'
              placeholder='如:任职'
              {...form.register('type')}
            />
            <datalist id='event-type-suggestions'>
              {eventTypeSuggestions.map((type) => (
                <option key={type} value={type} />
              ))}
            </datalist>
          </div>
          <div className='space-y-1'>
            <Label>重要等级</Label>
            <ImportanceSelect
              value={form.watch('importance') ?? 0}
              onChange={(value) =>
                form.setValue('importance', value, { shouldValidate: true })
              }
            />
            {form.formState.errors.importance && (
              <p className='text-destructive text-xs'>
                {form.formState.errors.importance.message}
              </p>
            )}
          </div>
          <div className='space-y-1'>
            <Label>可见性</Label>
            <VisibilitySelect
              disabled={!canChangeVisibility}
              value={form.watch('visibility')}
              onValueChange={(value) =>
                form.setValue('visibility', value, { shouldValidate: true })
              }
            />
            {!canChangeVisibility && (
              <p className='text-muted-foreground text-xs'>
                仅创建者可修改可见性
              </p>
            )}
          </div>
          <div className='space-y-1'>
            <Label>纪要(用 @ 提及参与对象)</Label>
            <MentionEditor
              value={form.watch('summary')}
              onChange={(v) =>
                form.setValue('summary', v, { shouldValidate: true })
              }
            />
            {form.formState.errors.summary && (
              <p className='text-destructive text-xs'>
                {form.formState.errors.summary.message}
              </p>
            )}
            {/* 任职才提示多行岗位模板:其它类型的纪要里不骚扰 */}
            {shouldShowSummaryTemplate(form.watch('type')) && (
              <p className='text-muted-foreground text-xs'>
                {EMPLOYMENT_SUMMARY_TEMPLATE}
              </p>
            )}
          </div>
          <div className='space-y-1'>
            <Label>标签</Label>
            <TagInput
              value={form.watch('tags') ?? []}
              onChange={(next) =>
                form.setValue('tags', next, { shouldValidate: true })
              }
            />
            {form.formState.errors.tags && (
              <p className='text-destructive text-xs'>
                {form.formState.errors.tags.message}
              </p>
            )}
          </div>
          <div className='flex justify-end gap-2'>
            <Button
              type='button'
              variant='outline'
              onClick={() => onOpenChange(false)}>
              取消
            </Button>
            <Button type='submit' disabled={mutation.isPending}>
              保存
            </Button>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  )
}
