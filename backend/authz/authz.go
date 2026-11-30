package authz

import (
	"fmt"
	"sync"

	"github.com/pocketbase/pocketbase/core"
)

// Permission 是代码里定义的权限键，例如 "contacts.read"。
// 权限只能由代码注册，管理界面不得写入。
type Permission string

var (
	mu        sync.RWMutex
	rolePerms = map[string]map[Permission]bool{}
)

// RegisterRolePermissions 把权限追加到角色上；启动时调用，运行期只读。
// 重复注册同一权限幂等。
func RegisterRolePermissions(roleCode string, perms ...Permission) {
	mu.Lock()
	defer mu.Unlock()

	if rolePerms[roleCode] == nil {
		rolePerms[roleCode] = map[Permission]bool{}
	}
	for _, p := range perms {
		rolePerms[roleCode][p] = true
	}
}

// PermissionsOf 返回用户各角色权限的并集；未知角色忽略。
func PermissionsOf(user *core.Record) map[Permission]bool {
	out := map[Permission]bool{}
	if user == nil {
		return out
	}

	mu.RLock()
	defer mu.RUnlock()

	for _, code := range user.GetStringSlice("role_codes") {
		for p := range rolePerms[code] {
			out[p] = true
		}
	}
	return out
}

// Authorize 返回 nil 表示允许；否则返回拒绝原因。
func Authorize(user *core.Record, perm Permission) error {
	if PermissionsOf(user)[perm] {
		return nil
	}
	return fmt.Errorf("无权限: %s", perm)
}

// resetRegistry 仅供测试使用。
func resetRegistry() {
	mu.Lock()
	defer mu.Unlock()
	rolePerms = map[string]map[Permission]bool{}
}
