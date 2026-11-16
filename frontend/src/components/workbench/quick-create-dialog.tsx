import { Button } from '@/components/ui/button'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle
} from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { splitPersonDefaultName } from '@/lib/quick-create-name'
import { errorToast } from '@/lib/toast'
import { createOrganizationMinimal } from '@/services/api-organizations'
import { createPersonMinimal } from '@/services/api-persons'
import { useQueryClient } from '@tanstack/react-query'
import { useState, type FormEvent } from 'react'

// 提及下拉「快速新建」弹窗:kind='p' 联系人(姓/名 两栏),kind='o' 组织(名称一栏)。
//
// 设计要点:
//  - defaultName 来自当前 @query,打开时预填;人员两栏的拆分规则见 lib/quick-create-name。
//  - 表单用 defaultValue(非受控)+ name + FormData 提交,而不是把 props 同步进 state:
//    Radix Dialog 关闭后会卸载内容,表单随之重新挂载,预填值与校验/提交中状态天然复位,
//    不需要 effect(那种写法会被 react-hooks 的 set-state-in-effect 规则拦下)。
//  - 提交只调 minimal 创建函数(只发必填字段),成功后失效对应集合前缀(与事件表单同一
//    保存路径),再回调 onCreated(id/label) 并关闭;失败用 errorToast。
//  - 父级负责在 onCreated 里把新记录插入编辑器(弹窗只负责建库与回报)。
export type QuickCreateKind = 'p' | 'o'

export interface QuickCreatedRecord {
  kind: QuickCreateKind
  id: string
  label: string
}

export default function QuickCreateDialog({
  kind,
  open,
  defaultName,
  onCreated,
  onOpenChange
}: {
  kind: QuickCreateKind
  open: boolean
  defaultName: string
  onCreated(created: QuickCreatedRecord): void
  onOpenChange(open: boolean): void
}) {
  const isPerson = kind === 'p'

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className='sm:max-w-sm'>
        <DialogHeader>
          <DialogTitle>
            {isPerson ? '快速新建联系人' : '快速新建组织'}
          </DialogTitle>
          <DialogDescription>
            {isPerson
              ? '先只填姓和名(都必填),其余资料可稍后在人员详情里补充。'
              : '先只填名称,其余资料可稍后在组织详情里补充。'}
          </DialogDescription>
        </DialogHeader>
        <QuickCreateForm
          kind={kind}
          defaultName={defaultName}
          onCreated={onCreated}
          onOpenChange={onOpenChange}
        />
      </DialogContent>
    </Dialog>
  )
}

// 表单实体:放在 DialogContent 内部,每次打开随内容重新挂载(状态复位见文件头说明)
function QuickCreateForm({
  kind,
  defaultName,
  onCreated,
  onOpenChange
}: {
  kind: QuickCreateKind
  defaultName: string
  onCreated(created: QuickCreatedRecord): void
  onOpenChange(open: boolean): void
}) {
  const queryClient = useQueryClient()
  const [submitting, setSubmitting] = useState(false)
  const [error, setError] = useState('')
  const isPerson = kind === 'p'
  const personDefault = splitPersonDefaultName(defaultName)

  async function handleSubmit(e: FormEvent<HTMLFormElement>) {
    // 弹窗由 Radix Portal 挂到 body,但 React 事件沿 React 树冒泡:
    // 本组件在树的祖先里就是事件表单的 <form onSubmit>,不拦住的话
    // 「快速新建」提交会顺带触发父级保存事件(把还没填完的事件写库)。
    e.stopPropagation()
    e.preventDefault()
    // FormData 必须在 await 之前同步取:事件对象的 currentTarget 在异步阶段已被回收
    const data = new FormData(e.currentTarget)
    const lastName = String(data.get('last_name') ?? '').trim()
    const firstName = String(data.get('first_name') ?? '').trim()
    const orgName = String(data.get('name') ?? '').trim()

    if (isPerson) {
      if (!lastName) {
        setError('姓不能为空')
        return
      }
      if (!firstName) {
        setError('名不能为空')
        return
      }
    } else if (!orgName) {
      setError('名称不能为空')
      return
    }

    setError('')
    setSubmitting(true)
    try {
      const created = isPerson
        ? await createPersonMinimal({
            last_name: lastName,
            first_name: firstName
          })
        : await createOrganizationMinimal({ name: orgName })
      // 前缀失效覆盖列表、候选、详情等派生查询;不 await 重取,避免弹窗卡在「新建中…」
      queryClient.invalidateQueries({
        queryKey: isPerson ? ['persons'] : ['organizations']
      })
      onCreated({ kind, id: created.id, label: created.label })
      onOpenChange(false)
    } catch (err) {
      errorToast(isPerson ? '新建联系人失败' : '新建组织失败', err)
    } finally {
      setSubmitting(false)
    }
  }

  return (
    <form className='flex flex-col gap-3' onSubmit={handleSubmit}>
      {isPerson ? (
        <>
          <div className='space-y-1'>
            <Label htmlFor='quick-create-last-name'>姓</Label>
            <Input
              autoFocus
              id='quick-create-last-name'
              name='last_name'
              defaultValue={personDefault.last_name}
            />
          </div>
          <div className='space-y-1'>
            <Label htmlFor='quick-create-first-name'>名</Label>
            <Input
              id='quick-create-first-name'
              name='first_name'
              defaultValue={personDefault.first_name}
            />
          </div>
        </>
      ) : (
        <div className='space-y-1'>
          <Label htmlFor='quick-create-name'>名称</Label>
          <Input
            autoFocus
            id='quick-create-name'
            name='name'
            defaultValue={defaultName.trim()}
          />
        </div>
      )}
      {error && <p className='text-destructive text-xs'>{error}</p>}
      <DialogFooter className='gap-2'>
        <Button
          type='button'
          variant='outline'
          onClick={() => onOpenChange(false)}>
          取消
        </Button>
        <Button type='submit' disabled={submitting}>
          {submitting ? '新建中…' : '新建并插入'}
        </Button>
      </DialogFooter>
    </form>
  )
}
