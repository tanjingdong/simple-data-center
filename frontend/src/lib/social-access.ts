import type { Access, Visibility } from '@/services/api-social'

// 权限色标:own=绿、share=蓝、public=橙,列表与详情共用同一份映射。
// 颜色用浅底色 + 深文字,徽章在白色卡片和表格行上都可读。
export interface AccessMeta {
  label: string
  className: string
  banner: string
}

const ACCESS_META: Record<Access, AccessMeta> = {
  own: {
    label: '我的',
    className: 'border-green-200 bg-green-100 text-green-700',
    banner: 'border-green-300 bg-green-50 text-green-900'
  },
  share: {
    label: '共享',
    className: 'border-blue-200 bg-blue-100 text-blue-700',
    banner: 'border-blue-300 bg-blue-50 text-blue-900'
  },
  public: {
    label: '公开',
    className: 'border-orange-200 bg-orange-100 text-orange-700',
    banner: 'border-orange-300 bg-orange-50 text-orange-900'
  }
}

// 旧响应/异常值兜底:不抛错,统一显示灰色「未知」。
const UNKNOWN_ACCESS_META: AccessMeta = {
  label: '未知',
  className: 'border-border bg-muted text-muted-foreground',
  banner: 'border-border bg-muted text-muted-foreground'
}

export function accessMeta(
  access: Access | string | null | undefined
): AccessMeta {
  if (access === 'own' || access === 'share' || access === 'public') {
    return ACCESS_META[access]
  }
  return UNKNOWN_ACCESS_META
}

// 编辑/删除入口的唯一判定口径:own(本人/超管)与 public(公开可编辑)可改,
// share(共享只读)与未知值一律不可改(最小权限)。
export function canEditAccess(
  access: Access | string | null | undefined
): boolean {
  return access === 'own' || access === 'public'
}

// 列表行强调:只用左侧色条区分 own/share/public;底色留给选中/焦点态。
const ACCESS_ROW: Record<Access, string> = {
  own: 'border-l-green-500',
  share: 'border-l-blue-500',
  public: 'border-l-orange-500'
}

export function accessRowClass(
  access: Access | string | null | undefined
): string {
  if (access === 'own' || access === 'share' || access === 'public') {
    return ACCESS_ROW[access]
  }
  return 'border-l-border'
}

// 可见性卡片:私有=绿、共享=蓝、公开=橙;选中时加强边框与底色。
const VISIBILITY_CARD: Record<Visibility, { on: string; off: string }> = {
  private: {
    on: 'border-green-500 bg-green-50 text-green-900',
    off: 'border-border hover:border-green-300 hover:bg-green-50/50'
  },
  share: {
    on: 'border-blue-500 bg-blue-50 text-blue-900',
    off: 'border-border hover:border-blue-300 hover:bg-blue-50/50'
  },
  public: {
    on: 'border-orange-500 bg-orange-50 text-orange-900',
    off: 'border-border hover:border-orange-300 hover:bg-orange-50/50'
  }
}

export function visibilityCardClass(
  visibility: Visibility,
  selected: boolean
): string {
  return VISIBILITY_CARD[visibility][selected ? 'on' : 'off']
}

// 可见性:表单选择器、详情/合并对话框的文案共用。
export interface VisibilityMeta {
  label: string
  hint: string
}

const VISIBILITY_META: Record<Visibility, VisibilityMeta> = {
  private: { label: '私有', hint: '仅自己可见' },
  share: { label: '共享', hint: '所有人可见，仅你可编辑' },
  public: { label: '公开', hint: '所有人可见，可编辑' }
}

export const visibilityOptions: {
  value: Visibility
  label: string
  hint: string
}[] = [
  { value: 'private', ...VISIBILITY_META.private },
  { value: 'share', ...VISIBILITY_META.share },
  { value: 'public', ...VISIBILITY_META.public }
]

export function visibilityMeta(
  visibility: Visibility | string | null | undefined
): VisibilityMeta {
  if (
    visibility === 'private' ||
    visibility === 'share' ||
    visibility === 'public'
  ) {
    return VISIBILITY_META[visibility]
  }
  // 未知值按最小可见性处理,与三个响应 schema 的 .catch('private') 同口径。
  return VISIBILITY_META.private
}
