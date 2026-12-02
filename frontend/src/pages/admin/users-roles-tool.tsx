import { Button } from '@/components/ui/button'
import { Checkbox } from '@/components/ui/checkbox'
import {
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle
} from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { errorToast, successToast } from '@/lib/toast'
import { isSuperuserAuthed } from '@/services/api-frpc'
import {
  createRole,
  createUser,
  deleteRole,
  listRoles,
  listUsers,
  renameRole,
  setUserRoles,
  type AdminUser,
  type RoleRecord
} from '@/services/api-roles'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useMemo, useState } from 'react'

const CODE_RE = /^[a-z][a-z0-9_]{1,30}$/

export default function UsersRolesToolPage() {
  const authed = isSuperuserAuthed()
  const qc = useQueryClient()

  const rolesQuery = useQuery({
    queryKey: ['roles'],
    queryFn: listRoles,
    enabled: authed
  })
  const usersQuery = useQuery({
    queryKey: ['admin-users'],
    queryFn: listUsers,
    enabled: authed
  })

  const roles = rolesQuery.data ?? []
  const users = usersQuery.data ?? []
  const customRoles = useMemo(() => roles.filter((r) => !r.builtin), [roles])

  const [search, setSearch] = useState('')
  const [roleName, setRoleName] = useState('')
  const [roleCode, setRoleCode] = useState('')
  const [renaming, setRenaming] = useState<RoleRecord | null>(null)
  const [renameValue, setRenameValue] = useState('')
  const [editUser, setEditUser] = useState<AdminUser | null>(null)
  const [editRoles, setEditRoles] = useState<string[]>([])
  const [createOpen, setCreateOpen] = useState(false)
  const [newEmail, setNewEmail] = useState('')
  const [newName, setNewName] = useState('')
  const [newPassword, setNewPassword] = useState('')
  const [newConfirm, setNewConfirm] = useState('')
  const [newRoles, setNewRoles] = useState<string[]>([])

  const invalidate = () => {
    qc.invalidateQueries({ queryKey: ['roles'] })
    qc.invalidateQueries({ queryKey: ['admin-users'] })
  }

  const addRole = useMutation({
    mutationFn: () =>
      createRole({ name: roleName.trim(), code: roleCode.trim() }),
    onSuccess: () => {
      successToast('角色已创建')
      setRoleName('')
      setRoleCode('')
      invalidate()
    },
    onError: (e) => errorToast('创建角色失败', e)
  })

  const doRename = useMutation({
    mutationFn: () => renameRole(renaming!.id, renameValue.trim()),
    onSuccess: () => {
      successToast('已改名')
      setRenaming(null)
      invalidate()
    },
    onError: (e) => errorToast('改名失败', e)
  })

  const doDelete = useMutation({
    mutationFn: (id: string) => deleteRole(id),
    onSuccess: () => {
      successToast('角色已删除')
      invalidate()
    },
    onError: (e) => errorToast('删除失败', e)
  })

  const doCreateUser = useMutation({
    mutationFn: () =>
      createUser({
        email: newEmail.trim(),
        name: newName.trim(),
        password: newPassword,
        roleCodes: newRoles
      }),
    onSuccess: () => {
      successToast('用户已创建', '请将初始密码线下告知用户')
      setCreateOpen(false)
      setNewEmail('')
      setNewName('')
      setNewPassword('')
      setNewConfirm('')
      setNewRoles([])
      invalidate()
    },
    onError: (e) => errorToast('创建用户失败', e)
  })

  const doSaveRoles = useMutation({
    mutationFn: () => setUserRoles(editUser!.id, editRoles),
    onSuccess: () => {
      successToast('角色已更新')
      setEditUser(null)
      invalidate()
    },
    onError: (e) => errorToast('更新角色失败', e)
  })

  const filteredUsers = users.filter((u) => {
    const q = search.trim().toLowerCase()
    if (!q) return true
    return (
      u.email.toLowerCase().includes(q) ||
      (u.name ?? '').toLowerCase().includes(q)
    )
  })

  const countHolders = (code: string) =>
    users.filter((u) => (u.role_codes ?? []).includes(code)).length

  const roleNameOf = (code: string) =>
    roles.find((r) => r.code === code)?.name ?? code

  const canAddRole =
    roleName.trim() !== '' &&
    CODE_RE.test(roleCode.trim()) &&
    !addRole.isPending

  const canCreateUser =
    newEmail.trim() !== '' &&
    newPassword.length >= 8 &&
    newPassword === newConfirm &&
    !doCreateUser.isPending

  if (!authed) return null

  return (
    <div className='flex flex-col gap-8'>
      <section className='flex flex-col gap-4'>
        <h2 className='text-lg font-semibold'>角色</h2>
        <p className='text-muted-foreground text-sm'>
          未登录用户是匿名请求，不可指派角色；权限由代码定义，本页只管理角色种类与用户归属。
        </p>

        <div className='overflow-hidden rounded-lg border'>
          <table className='w-full text-sm'>
            <thead className='bg-muted/50 text-left'>
              <tr>
                <th className='p-3'>名称</th>
                <th className='p-3'>code</th>
                <th className='p-3'>类型</th>
                <th className='p-3'>持有人数</th>
                <th className='p-3'>操作</th>
              </tr>
            </thead>
            <tbody>
              {roles.map((r) => (
                <tr key={r.id} className='border-t'>
                  <td className='p-3'>{r.name}</td>
                  <td className='p-3 font-mono text-xs'>{r.code}</td>
                  <td className='p-3'>{r.builtin ? '内建' : '自定义'}</td>
                  <td className='p-3'>{countHolders(r.code)}</td>
                  <td className='p-3'>
                    {r.builtin ? (
                      <span className='text-muted-foreground'>不可编辑</span>
                    ) : (
                      <div className='flex gap-2'>
                        <Button
                          variant='outline'
                          size='sm'
                          onClick={() => {
                            setRenaming(r)
                            setRenameValue(r.name)
                          }}>
                          改名
                        </Button>
                        <Button
                          variant='outline'
                          size='sm'
                          disabled={countHolders(r.code) > 0}
                          title={
                            countHolders(r.code) > 0
                              ? '该角色仍有用户持有，请先解绑'
                              : undefined
                          }
                          onClick={() => doDelete.mutate(r.id)}>
                          删除
                        </Button>
                      </div>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>

        <div className='flex flex-wrap items-end gap-2'>
          <Input
            className='max-w-48'
            placeholder='角色名称'
            value={roleName}
            onChange={(e) => setRoleName(e.target.value)}
          />
          <Input
            className='max-w-48 font-mono'
            placeholder='code（如 finance）'
            value={roleCode}
            onChange={(e) => setRoleCode(e.target.value)}
          />
          <Button disabled={!canAddRole} onClick={() => addRole.mutate()}>
            新建角色
          </Button>
        </div>
      </section>

      <section className='flex flex-col gap-4'>
        <div className='flex items-center justify-between gap-3'>
          <h2 className='text-lg font-semibold'>用户</h2>
          <Button onClick={() => setCreateOpen(true)}>新建用户</Button>
        </div>

        <Input
          className='max-w-64'
          placeholder='搜索邮箱或姓名'
          value={search}
          onChange={(e) => setSearch(e.target.value)}
        />

        <div className='overflow-hidden rounded-lg border'>
          <table className='w-full text-sm'>
            <thead className='bg-muted/50 text-left'>
              <tr>
                <th className='p-3'>邮箱</th>
                <th className='p-3'>姓名</th>
                <th className='p-3'>角色</th>
                <th className='p-3'>创建时间</th>
                <th className='p-3'>操作</th>
              </tr>
            </thead>
            <tbody>
              {filteredUsers.map((u) => (
                <tr key={u.id} className='border-t'>
                  <td className='p-3'>{u.email}</td>
                  <td className='p-3'>{u.name || '—'}</td>
                  <td className='p-3'>
                    <div className='flex flex-wrap gap-1'>
                      {(u.role_codes ?? []).map((c) => (
                        <span
                          key={c}
                          className='bg-muted rounded px-2 py-0.5 text-xs'>
                          {roleNameOf(c)}
                        </span>
                      ))}
                    </div>
                  </td>
                  <td className='p-3'>
                    {new Date(u.created).toLocaleDateString('zh-CN')}
                  </td>
                  <td className='p-3'>
                    <Button
                      variant='outline'
                      size='sm'
                      onClick={() => {
                        setEditUser(u)
                        setEditRoles(
                          (u.role_codes ?? []).filter((c) => c !== 'member')
                        )
                      }}>
                      编辑角色
                    </Button>
                  </td>
                </tr>
              ))}
              {filteredUsers.length === 0 && (
                <tr>
                  <td className='text-muted-foreground p-3' colSpan={5}>
                    暂无用户
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </section>

      <Dialog
        open={renaming !== null}
        onOpenChange={(o) => !o && setRenaming(null)}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>重命名角色</DialogTitle>
          </DialogHeader>
          <Input
            value={renameValue}
            onChange={(e) => setRenameValue(e.target.value)}
          />
          <DialogFooter>
            <Button
              disabled={!renameValue.trim() || doRename.isPending}
              onClick={() => doRename.mutate()}>
              保存
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog
        open={editUser !== null}
        onOpenChange={(o) => !o && setEditUser(null)}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>编辑角色：{editUser?.email}</DialogTitle>
          </DialogHeader>
          <p className='text-muted-foreground text-sm'>
            内建角色「登录用户」恒在，不可取消。
          </p>
          <div className='flex flex-col gap-2'>
            {customRoles.length === 0 && (
              <span className='text-muted-foreground text-sm'>
                暂无自定义角色
              </span>
            )}
            {customRoles.map((r) => (
              <label key={r.id} className='flex items-center gap-2 text-sm'>
                <Checkbox
                  checked={editRoles.includes(r.code)}
                  onCheckedChange={(v) =>
                    setEditRoles((prev) =>
                      v ? [...prev, r.code] : prev.filter((c) => c !== r.code)
                    )
                  }
                />
                {r.name}
                <span className='text-muted-foreground font-mono text-xs'>
                  {r.code}
                </span>
              </label>
            ))}
          </div>
          <DialogFooter>
            <Button
              disabled={doSaveRoles.isPending}
              onClick={() => doSaveRoles.mutate()}>
              保存
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog open={createOpen} onOpenChange={setCreateOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>新建用户</DialogTitle>
          </DialogHeader>
          <div className='flex flex-col gap-3'>
            <Input
              placeholder='邮箱'
              value={newEmail}
              onChange={(e) => setNewEmail(e.target.value)}
            />
            <Input
              placeholder='姓名（可选）'
              value={newName}
              onChange={(e) => setNewName(e.target.value)}
            />
            <Input
              type='password'
              placeholder='初始密码（至少 8 位）'
              value={newPassword}
              onChange={(e) => setNewPassword(e.target.value)}
            />
            <Input
              type='password'
              placeholder='确认密码'
              value={newConfirm}
              onChange={(e) => setNewConfirm(e.target.value)}
            />
            <div className='flex flex-col gap-2'>
              <span className='text-sm font-medium'>初始角色（可选）</span>
              {customRoles.map((r) => (
                <label key={r.id} className='flex items-center gap-2 text-sm'>
                  <Checkbox
                    checked={newRoles.includes(r.code)}
                    onCheckedChange={(v) =>
                      setNewRoles((prev) =>
                        v ? [...prev, r.code] : prev.filter((c) => c !== r.code)
                      )
                    }
                  />
                  {r.name}
                </label>
              ))}
              {customRoles.length === 0 && (
                <span className='text-muted-foreground text-sm'>
                  暂无自定义角色
                </span>
              )}
            </div>
            <p className='text-muted-foreground text-xs'>
              用户创建后即视为已验证；请将初始密码线下告知用户。
            </p>
          </div>
          <DialogFooter>
            <Button
              disabled={!canCreateUser}
              onClick={() => doCreateUser.mutate()}>
              创建
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  )
}
