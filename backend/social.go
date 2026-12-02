package main

import (
	"github.com/pocketbase/pocketbase/core"

	"github.com/s-petr/longhabit/authz"
)

// setupSocialRoutes 总装 /api/social 下的自定义 REST 接口并注册 member 角色权限。
//
// 三类资源(persons/organizations/events)各自的 setup*Routes 只负责把路由绑定到
// 传入的 *core.ServeEvent;真正的启动装配统一放在这里,main.go 只需调用本方法。
//
// 注意:合并接口 setupPimMergeRoutes 自带 OnServe 绑定,必须留在 main.go 顶层调用。
// hook.Trigger 会先对已注册的 handler 做快照,在 OnServe 内部再绑定 OnServe 钩子
// 不会在该次触发中生效,合并路由会因此静默丢失。
func (app *application) setupSocialRoutes() {
	authz.RegisterRolePermissions("member", "social.read", "social.write")

	app.pb.OnServe().BindFunc(func(se *core.ServeEvent) error {
		app.setupSocialPersonRoutes(se)
		app.setupSocialOrgRoutes(se)
		app.setupSocialEventRoutes(se)
		return se.Next()
	})
}
