package authz

import (
	"github.com/pocketbase/pocketbase/core"
	"github.com/pocketbase/pocketbase/tools/hook"
)

// RequirePermission 供业务路由挂载：
//
//	e.Router.GET("/api/contacts", handler).Bind(authz.RequirePermission("contacts.read"))
func RequirePermission(perm Permission) *hook.Handler[*core.RequestEvent] {
	return &hook.Handler[*core.RequestEvent]{
		Id: "authzRequirePermission:" + string(perm),
		Func: func(e *core.RequestEvent) error {
			if e.HasSuperuserAuth() {
				return e.Next()
			}
			if e.Auth == nil {
				return e.UnauthorizedError("需要登录", nil)
			}
			if err := Authorize(e.Auth, perm); err != nil {
				return e.ForbiddenError(err.Error(), nil)
			}
			return e.Next()
		},
	}
}
