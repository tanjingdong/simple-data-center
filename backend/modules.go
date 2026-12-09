package main

import (
	"github.com/pocketbase/pocketbase/core"
	"github.com/s-petr/longhabit/modules"
)

// setupModules 注册基座模块入口并挂载 /api/me/modules。
//
// 模块清单属于代码：业务模块在自己的 setupXxx() 里调用 modules.Register 追加。
// 每个模块在注册时声明 DefaultVisible：true 表示不对任何角色配置也可见（从宽并集），
// false 表示必须至少有一个角色被授予才可见——敏感模块应当保持 false。
func (app *application) setupModules() {
	modules.Register(modules.Module{
		Key:            "files",
		Title:          "我的文件",
		Description:    "管理你上传的文件",
		Icon:           "files",
		DefaultVisible: true,
	})
	modules.Register(modules.Module{
		Key:            "user-setting",
		Title:          "用户设置",
		Description:    "管理账户信息与偏好",
		Icon:           "settings",
		DefaultVisible: true,
	})

	app.pb.OnServe().BindFunc(func(e *core.ServeEvent) error {
		modules.RegisterHandlers(e)
		return e.Next()
	})
}
