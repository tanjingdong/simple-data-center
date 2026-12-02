import { cn } from '@/lib/shadcn'
import { accessMeta, visibilityMeta } from '@/lib/social-access'
import type { Access, Visibility } from '@/services/api-social'

// 详情/编辑页顶部的权限横幅:整宽彩色底 + 明确的规则文案,
// 比标题旁的小徽标更容易一眼确认「这条记录谁能看、谁能改」。
export default function AccessBanner({
  access,
  ownerName,
  visibility
}: {
  access: Access | string | null | undefined
  ownerName?: string
  visibility?: Visibility | string | null
}) {
  const meta = accessMeta(access)
  const who = ownerName?.trim() || '创建者'
  const vis = visibilityMeta(visibility)

  const rule =
    access === 'own'
      ? `仅有你可见（${vis.label}：${vis.hint}），可在编辑页调整可见性`
      : access === 'share'
        ? `${who} 共享 · 团队成员可查看，只有创建者可修改`
        : access === 'public'
          ? `${who} 公开 · 所有成员可查看和修改`
          : '权限未知 · 按只读处理'

  return (
    <div
      className={cn(
        'flex flex-wrap items-baseline gap-x-2 gap-y-1 rounded-md border px-3 py-2 text-sm',
        meta.banner
      )}
      role='status'>
      <span className='font-semibold'>{meta.label}</span>
      <span className='opacity-90'>{rule}</span>
    </div>
  )
}
