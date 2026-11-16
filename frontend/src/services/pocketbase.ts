import { TypedPocketBase } from '@/types/pocketbase-types'
import PocketBase from 'pocketbase'

export const pb = new PocketBase() as TypedPocketBase

// 关闭 SDK 的自动取消(auto cancellation)。
//
// 为什么必须关:SDK 计算取消键时只用「method + 请求路径」,**不包含查询串**
// (见 node_modules/pocketbase/dist/pocketbase.es.mjs 的 initSendOptions:
//   const s = t.requestKey || (t.method || "GET") + e)。
// 于是同一集合的多个并发 GET 会命中同一个取消键,后发的请求 abort 掉先发的:
// - 详情页并发发出 4 条 GET /api/collections/events/records(人员事件、任职事件、
//   单位职务、组织事件),仅有最后一条存活,「共事」块依赖的任职事件查询拿到空结果;
// - persons 列表在工作台列表与 @提及候选并发请求时同样会互相顶掉。
//
// 并发语义统一交给 TanStack Query 的 per-key 缓存(按 queryKey 去重、复用与合并
// 失效),不依赖 SDK 这一层。不要因为想省请求就把这行删掉——删掉会静默复现上述
// 空结果,且症状(偶发空列表 / 空「共事」块)很难再定位。
pb.autoCancellation(false)
