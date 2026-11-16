import { EMPLOYMENT_TYPE } from '@/schemas/event-schema'

// 任职纪要的「每行一个岗位」模板提示。
// 口径与解析一致:每行一组 `@本人 担任 @单位 职务`;没有单位的行(如职称)省略 @单位。
// 抽成常量 + 纯判断在此脱离 DOM 单测(Radix Dialog 走 portal,react-dom/server
// 无法静态渲染弹窗;项目未引入 @testing-library/react / jsdom)。
export const EMPLOYMENT_SUMMARY_TEMPLATE =
  '每行一个岗位：@本人 担任 @单位 职务；同时多个岗位就换行写；职称等无单位的省略 @单位'

// 只在类型为「任职」时显示模板:类型为空(新建默认态)或「送礼」「电话」等其它
// 纪要里出现岗位模板只会骚扰。
export function shouldShowSummaryTemplate(type: string | undefined): boolean {
  return type?.trim() === EMPLOYMENT_TYPE
}
