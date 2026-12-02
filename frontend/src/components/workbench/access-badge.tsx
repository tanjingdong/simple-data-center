import { Badge } from '@/components/ui/badge'
import { cn } from '@/lib/shadcn'
import { accessMeta } from '@/lib/social-access'
import type { Access } from '@/services/api-social'

// 权限徽标:标题区/列表行共用。access 缺失时由 accessMeta 回退为「未知」。
export default function AccessBadge({
  access,
  className
}: {
  access?: Access | null
  className?: string
}) {
  const meta = accessMeta(access)
  return (
    <Badge
      variant='outline'
      className={cn(
        'shrink-0 px-1.5 py-0 text-[10px] font-medium',
        meta.className,
        className
      )}
      title={`权限：${meta.label}`}>
      {meta.label}
    </Badge>
  )
}
