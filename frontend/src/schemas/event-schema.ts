import { SUMMARY_MIN_TOKEN_RE } from '@/lib/event-tokens'
import { z } from 'zod/v4'
import { pbIdSchema } from './pb-schema'

// 约定类型(代码常量):单位/职务由「任职」事件承载,一条事件的每一行是一组并列位次
export const EMPLOYMENT_TYPE = '任职'

// 事件表单类型字段的 datalist 提示(类型仍开放,允许自定义)。
// 提示项与派生口径一致:只有「任职」参与单位/职务派生,提示出别的类型会写出无人读取的数据。
export const eventTypeSuggestions: readonly string[] = [EMPLOYMENT_TYPE]

// 事件 schema:summary 带参与方 token([[p:id|名]]/[[o:id|名]]),必须含 ≥1 token(与服务端 pattern 对齐)
export const eventSchema = z.object({
  id: pbIdSchema,
  happen_at: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, '日期格式应为 yyyy-MM-dd'),
  type: z.string().default(''),
  summary: z
    .string()
    .min(1, '事件纪要不能为空')
    .regex(SUMMARY_MIN_TOKEN_RE, '纪要中至少提及 1 个参与对象(用 @ 选择)')
})

// 响应解析 schema:PocketBase 序列化格式 → UI 格式
//  - type:null → ''
//  - 日期:完整时间戳 → 'yyyy-MM-dd'(取前 10 位)
export const eventResponseSchema = z.object({
  id: pbIdSchema,
  happen_at: z
    .string()
    .catch('')
    .transform((v) => v.slice(0, 10)),
  type: z.string().catch(''),
  summary: z.string(),
  // 权限/审计字段:旧响应/旧夹具可能缺失,用 .catch() 补默认值以便过渡期解析。
  // access 的 'share' 兜底只服务旧数据(R10):迁移到 /api/social 后服务端必然下发 access,
  // 届时不应再依赖该兜底去判定编辑权。
  owner: z.string().catch(''),
  visibility: z.enum(['private', 'share', 'public']).catch('private'),
  access: z.enum(['own', 'share', 'public']).catch('share'),
  ownerName: z.string().catch(''),
  updated: z.string().catch('')
})

// UI 使用的数据层类型:来自响应解析 schema(而非严格表单 schema)。
// 权限字段在类型上保持可选:解析时已由 .catch() 补齐,但既有代码/夹具里的
// Event 字面量不必被迫补齐这几个字段(新客户端用 EventWithAccess 收紧)。
type EventResponse = z.infer<typeof eventResponseSchema>
export type Event = Omit<
  EventResponse,
  'owner' | 'visibility' | 'access' | 'ownerName' | 'updated'
> &
  Partial<
    Pick<
      EventResponse,
      'owner' | 'visibility' | 'access' | 'ownerName' | 'updated'
    >
  >

// 事件表单(无 person_id/org_id)。
// visibility 只进表单 schema(响应 schema 已单独解析),默认 private(最小可见性);
// 服务端只允许 owner 修改可见性,非 owner 提交相同值时放行。
export const eventFormSchema = eventSchema.omit({ id: true }).extend({
  visibility: z.enum(['private', 'share', 'public']).default('private')
})
export type EventFormFields = z.infer<typeof eventFormSchema>
