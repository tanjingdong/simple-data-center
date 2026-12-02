import { z } from 'zod/v4'
import { pbIdSchema } from './pb-schema'

// 默认资源评级:表单默认值与「快速新建」共用一个来源,避免多处各自写 3 而漂移。
// 后端 organizations 钩子的 validateRating 要求 1-5,省略该字段会被读作 0 并返回 400,
// 因此凡是创建组织都必须显式带上一个合法值(含最小创建)。
export const DEFAULT_IMPORTANCE_LEVEL = 3

export const organizationSchema = z.object({
  id: pbIdSchema,
  name: z.string().min(1, '组织名称不能为空'),
  type: z.string().default(''),
  importance_level: z.coerce
    .number()
    .int('资源评级必须为整数')
    .min(1, '资源评级必须为 1-5')
    .max(5, '资源评级必须为 1-5')
    .default(DEFAULT_IMPORTANCE_LEVEL),
  phone: z.string().default(''),
  email: z.string().default(''),
  map: z.string().url('地图链接格式不正确').or(z.literal('')).default(''),
  address: z.string().default(''),
  notes: z.string().default('')
})

// 响应解析 schema:PocketBase 序列化格式 → UI 格式
//  - 文本/select:null → '';map 为 url 可空 → null → ''
//  - 评级:非法值 → 0(服务端已保证 1-5)
export const organizationResponseSchema = z.object({
  id: pbIdSchema,
  name: z.string(),
  // search_text 为服务端维护的聚合检索冗余列(= TrimSpace(name)),前端只消费不提交
  // (organizationSchema 表单与 OrganizationFormFields 不含该字段)
  search_text: z.string().catch(''),
  type: z.string().catch(''),
  importance_level: z.number().catch(0),
  phone: z.string().catch(''),
  email: z.string().catch(''),
  map: z.string().catch(''),
  address: z.string().catch(''),
  notes: z.string().catch(''),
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
// Organization 字面量不必被迫补齐这几个字段(新客户端用 OrganizationWithAccess 收紧)。
type OrganizationResponse = z.infer<typeof organizationResponseSchema>
export type Organization = Omit<
  OrganizationResponse,
  'owner' | 'visibility' | 'access' | 'ownerName' | 'updated'
> &
  Partial<
    Pick<
      OrganizationResponse,
      'owner' | 'visibility' | 'access' | 'ownerName' | 'updated'
    >
  >

// visibility 只进表单 schema(响应 schema 已单独解析),默认 private(最小可见性);
// 服务端只允许 owner 修改可见性,非 owner 提交相同值时放行。
export const organizationFormSchema = organizationSchema
  .omit({ id: true })
  .extend({
    visibility: z.enum(['private', 'share', 'public']).default('private')
  })
export type OrganizationFormFields = z.infer<typeof organizationFormSchema>

export const importanceLevelOptions = [1, 2, 3, 4, 5] as const
