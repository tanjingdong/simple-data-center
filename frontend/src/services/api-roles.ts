import { withMemberRole } from '@/lib/roles'
import { adminPb } from './api-frpc'

export interface RoleRecord {
  id: string
  name: string
  code: string
  builtin: boolean
  /** 该角色可进入的功能模块 key(由管理端矩阵维护)。 */
  module_keys?: string[]
  created: string
  updated: string
}

export interface AdminUser {
  id: string
  email: string
  name: string
  role_codes: string[]
  created: string
  updated: string
}

export async function listRoles(): Promise<RoleRecord[]> {
  const items = await adminPb.collection('roles').getFullList({
    sort: '-builtin,code'
  })
  return items as unknown as RoleRecord[]
}

export async function createRole(input: {
  name: string
  code: string
}): Promise<RoleRecord> {
  const rec = await adminPb.collection('roles').create(input)
  return rec as unknown as RoleRecord
}

export async function renameRole(id: string, name: string): Promise<void> {
  await adminPb.collection('roles').update(id, { name })
}

export async function deleteRole(id: string): Promise<void> {
  await adminPb.collection('roles').delete(id)
}

/** 保存某个角色的模块入口授予(整体覆盖 module_keys)。 */
export async function setRoleModules(
  roleId: string,
  keys: string[]
): Promise<void> {
  await adminPb.collection('roles').update(roleId, { module_keys: keys })
}

export async function listUsers(): Promise<AdminUser[]> {
  const items = await adminPb.collection('users').getFullList({
    sort: '-created'
  })
  return items as unknown as AdminUser[]
}

export async function createUser(input: {
  email: string
  name: string
  password: string
  roleCodes: string[]
}): Promise<AdminUser> {
  const rec = await adminPb.collection('users').create({
    email: input.email,
    name: input.name,
    password: input.password,
    passwordConfirm: input.password,
    verified: true,
    role_codes: withMemberRole(input.roleCodes)
  })
  return rec as unknown as AdminUser
}

export async function setUserRoles(
  userId: string,
  codes: string[]
): Promise<void> {
  await adminPb.collection('users').update(userId, {
    role_codes: withMemberRole(codes)
  })
}
