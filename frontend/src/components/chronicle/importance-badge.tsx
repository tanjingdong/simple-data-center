import { Badge } from '@/components/ui/badge'
import { importanceMeta } from '@/lib/importance'
import { cn } from '@/lib/shadcn'

// 重要等级徽章:5 最深、1 最浅,0/未知显示「未定级」。
export default function ImportanceBadge({
  value
}: {
  value: number | null | undefined
}) {
  const meta = importanceMeta(value)
  return (
    <Badge variant='outline' className={cn('text-xs', meta.badgeClass)}>
      {meta.label}
    </Badge>
  )
}
