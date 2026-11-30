/** 保证内建角色存在且排首位，去重、去空。 */
export function withMemberRole(codes: string[]): string[] {
  const out = ['member']
  const seen = new Set(out)
  for (const raw of codes) {
    const code = raw.trim()
    if (!code || seen.has(code)) continue
    seen.add(code)
    out.push(code)
  }
  return out
}
