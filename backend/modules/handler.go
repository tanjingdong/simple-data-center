package modules

import (
	"net/http"

	"github.com/pocketbase/pocketbase/core"
)

// RegisterHandlers 注册模块相关路由。
//
// GET /api/me/modules 只返回当前用户可以进入的模块：
//   - superuser：全量（管理端据此渲染授予矩阵）
//   - 已登录用户：其角色授予的并集 + 恒可见模块
//   - 匿名：401
func RegisterHandlers(e *core.ServeEvent) {
	e.Router.GET("/api/me/modules", func(re *core.RequestEvent) error {
		if re.HasSuperuserAuth() {
			return re.JSON(http.StatusOK, map[string]any{"modules": All()})
		}
		if re.Auth == nil {
			return re.UnauthorizedError("需要登录", nil)
		}
		return re.JSON(http.StatusOK, map[string]any{"modules": VisibleFor(re.App, re.Auth)})
	})
}
