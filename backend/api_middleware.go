package main

import (
	"net/http"
	"strconv"
	"strings"
	"time"

	"github.com/pocketbase/pocketbase/core"
	"github.com/pocketbase/pocketbase/tools/hook"
	"github.com/pocketbase/pocketbase/tools/router"
	"github.com/s-petr/longhabit/authz"
	"github.com/s-petr/longhabit/usertoken"
)

// apiScopes 是需要「令牌兜底 + 写限流 + 契约补全」的路径前缀。
// 只放自定义业务 API;不能通配 /api/,否则会把 Bearer 身份注入 PocketBase 原生路由。
var apiScopes = []string{"/api/social/"}

func apiInScope(path string) bool {
	for _, prefix := range apiScopes {
		if strings.HasPrefix(path, prefix) {
			return true
		}
	}
	return false
}

// setupAPIMiddleware 把通用中间件绑到根路由组,并在同一处注册契约端点。
// 根组中间件覆盖全部路由,内部再按 apiScopes 过滤;因此 18 条业务路由无需改动。
func (app *application) setupAPIMiddleware() {
	// 装配时一次性初始化,避免首个并发写请求触发惰性初始化的数据竞态。
	app.rateLimiter = newAPIRateLimiter(time.Now)
	app.pb.OnServe().BindFunc(func(e *core.ServeEvent) error {
		e.Router.Bind(
			&hook.Handler[*core.RequestEvent]{Func: app.apiLoadAuth()},
			&hook.Handler[*core.RequestEvent]{Func: app.apiWriteRateLimit()},
			&hook.Handler[*core.RequestEvent]{Func: app.apiContractOnError()},
		)

		e.Router.GET("/api/social/contract", app.apiContractHandler).
			Bind(authz.RequirePermission("social.read"))

		return e.Next()
	})
}

// apiLoadAuth 在业务前缀内补 Bearer 身份(会话优先)。
func (app *application) apiLoadAuth() func(e *core.RequestEvent) error {
	load := usertoken.LoadAuthFunc(app.pb)
	return func(e *core.RequestEvent) error {
		if !apiInScope(e.Request.URL.Path) {
			return e.Next()
		}
		return load(e)
	}
}

// apiWriteRateLimit 对业务前缀内的写方法按用户限流;preview 只读、不计入。
func (app *application) apiWriteRateLimit() func(e *core.RequestEvent) error {
	return func(e *core.RequestEvent) error {
		if !apiInScope(e.Request.URL.Path) {
			return e.Next()
		}
		switch e.Request.Method {
		case http.MethodPost, http.MethodPatch, http.MethodDelete:
		default:
			return e.Next()
		}
		if strings.HasPrefix(e.Request.URL.Path, "/api/social/merge/preview") {
			return e.Next()
		}
		if e.HasSuperuserAuth() || e.Auth == nil {
			return e.Next()
		}

		allowed, retryAfter := app.writeLimiter().Allow(e.Auth.Id)
		if !allowed {
			seconds := int(retryAfter / time.Second)
			if seconds < 1 {
				seconds = 1
			}
			e.Response.Header().Set("Retry-After", strconv.Itoa(seconds))
			return e.TooManyRequestsError("写入过于频繁，请稍后再试", nil)
		}
		return e.Next()
	}
}

// apiContractOnError 在业务前缀内把 400 的响应补上「当前接口」契约。
func (app *application) apiContractOnError() func(e *core.RequestEvent) error {
	return func(e *core.RequestEvent) error {
		if !apiInScope(e.Request.URL.Path) {
			return e.Next()
		}
		err := e.Next()
		if err == nil {
			return nil
		}

		apiErr := router.ToApiError(err)
		if apiErr.Status != http.StatusBadRequest {
			return err
		}
		endpoint, ok := contractFor(e.Request.Pattern)
		if !ok {
			return err
		}
		if apiErr.Data == nil {
			apiErr.Data = map[string]any{}
		}
		apiErr.Data["contract"] = renderContractEndpoint(endpoint)
		apiErr.Data["contract_version"] = contractVersion()
		apiErr.Data["docs"] = "/api/social/contract"
		return apiErr
	}
}

// writeLimiter 返回装配时创建的进程内限流器。
func (app *application) writeLimiter() *apiRateLimiter {
	return app.rateLimiter
}
