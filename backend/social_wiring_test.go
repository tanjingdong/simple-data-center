package main

import (
	"net/http"
	"net/http/httptest"
	"testing"

	"github.com/pocketbase/dbx"
	"github.com/pocketbase/pocketbase/apis"
	"github.com/pocketbase/pocketbase/core"
	"github.com/pocketbase/pocketbase/tests"
	"github.com/pocketbase/pocketbase/tools/router"
)

// buildSocialWiringMux 在测试应用上安装生产同款的 social 路由总装并构建 HTTP mux。
//
// setupSocialRoutes 自带 OnServe 绑定,因此不能像单个资源路由那样在 ApiScenario 的
// BeforeTestFunc 里直接调用:BeforeTestFunc 是在 OnServe 触发过程中执行的,而
// hook.Trigger 会先对已注册的 handler 做快照,此时新绑定的 OnServe 钩子不会生效。
// 这里改为与 PocketBase 启动一致的做法:先绑定钩子,再手动触发一次 ServeEvent,
// 最后 BuildMux,从而真正走一遍「setupSocialRoutes → 三个资源路由」的装配。
func buildSocialWiringMux(t *testing.T, testApp *tests.TestApp) http.Handler {
	t.Helper()

	mux, _, _ := buildSocialWiring(t, testApp)
	return mux
}

// buildSocialWiringMuxWithApp 与 buildSocialWiringMux 相同,但同时返回业务 application,
// 便于测试注入限流时钟或直接调用 handler。
func buildSocialWiringMuxWithApp(
	t *testing.T,
	testApp *tests.TestApp,
) (http.Handler, *application) {
	t.Helper()

	mux, app, _ := buildSocialWiring(t, testApp)
	return mux, app
}

// buildSocialWiringRouter 返回装配完成、尚未 BuildMux 的 router,
// 供 HasRoute 之类只在 router 上可用的断言使用。
func buildSocialWiringRouter(
	t *testing.T,
	testApp *tests.TestApp,
) (*router.Router[*core.RequestEvent], *application) {
	t.Helper()

	_, app, baseRouter := buildSocialWiring(t, testApp)
	return baseRouter, app
}

// buildSocialWiring 装配 social 路由、合并路由与通用 API 中间件,触发 OnServe 并构建 mux。
func buildSocialWiring(
	t *testing.T,
	testApp *tests.TestApp,
) (http.Handler, *application, *router.Router[*core.RequestEvent]) {
	t.Helper()

	app := socialTestApplication(testApp)
	app.setupSocialRoutes()
	app.setupPimMergeRoutes()
	app.setupAPIMiddleware()
	app.setupHelp()

	baseRouter, err := apis.NewRouter(testApp)
	if err != nil {
		t.Fatalf("创建 API router 失败: %v", err)
	}
	serveEvent := &core.ServeEvent{App: testApp, Router: baseRouter}
	if err := testApp.OnServe().Trigger(serveEvent); err != nil {
		t.Fatalf("触发 OnServe 失败: %v", err)
	}
	mux, err := baseRouter.BuildMux()
	if err != nil {
		t.Fatalf("构建路由失败: %v", err)
	}
	return mux, app, baseRouter
}

// socialWiringGet 用给定的 Authorization 头 GET path,返回状态码与响应体。
func socialWiringGet(t *testing.T, mux http.Handler, path, token string) (int, string) {
	t.Helper()

	request := httptest.NewRequest(http.MethodGet, path, nil)
	if token != "" {
		request.Header.Set("Authorization", token)
	}
	recorder := httptest.NewRecorder()
	mux.ServeHTTP(recorder, request)
	return recorder.Code, recorder.Body.String()
}

// socialWiringAuthToken 生成测试用户的 auth token,用作 Authorization 头。
func socialWiringAuthToken(t *testing.T, user *core.Record) string {
	t.Helper()

	token, err := user.NewAuthToken()
	if err != nil {
		t.Fatalf("生成测试用户 %s 的 token 失败: %v", user.Id, err)
	}
	return token
}

// TestSocialRequiresLogin 覆盖 /api/social 下三类资源列表:未登录一律 401。
// 「注册了路由且挂了 RequirePermission」才会是 401;若总装漏掉某个 setup*Routes,
// 该路径会是 404,因此这里同时验证三条路由确实被 setupSocialRoutes 装配。
func TestSocialRequiresLogin(t *testing.T) {
	testApp := newSocialTestApp(t)
	mux := buildSocialWiringMux(t, testApp)

	for _, path := range []string{
		"/api/social/persons",
		"/api/social/organizations",
		"/api/social/events",
	} {
		t.Run(path, func(t *testing.T) {
			status, body := socialWiringGet(t, mux, path, "")
			if status != http.StatusUnauthorized {
				t.Fatalf("匿名请求 %s 应返回 401(需要登录),得到 %d: %s", path, status, body)
			}
		})
	}
}

// TestSocialRequiresMemberRole 覆盖 member 角色的读写权限:
//   - role_codes=["member"] 的用户 GET 三类资源列表均 200;
//   - 用原始 SQL 把 role_codes 清空(绕过模型钩子的 member 兜底)后,
//     同一个用户再请求应为 403(已登录但无 social.read 权限)。
func TestSocialRequiresMemberRole(t *testing.T) {
	testApp := newSocialTestApp(t)
	mux := buildSocialWiringMux(t, testApp)

	member := saveSocialTestUser(t, testApp, "member@example.com", "成员", "member")
	token := socialWiringAuthToken(t, member)

	paths := []string{
		"/api/social/persons",
		"/api/social/organizations",
		"/api/social/events",
	}
	for _, path := range paths {
		status, body := socialWiringGet(t, mux, path, token)
		if status != http.StatusOK {
			t.Fatalf("member 角色请求 %s 应返回 200,得到 %d: %s", path, status, body)
		}
	}

	// 直接写库清空角色,不走模型保存路径:生产装配里 setupAuthz 的 OnModelUpdate
	// 会把 member 兜底加回来,原始 SQL 才能构造出「已登录但没有 social 权限」的用户。
	if _, err := testApp.DB().
		NewQuery("UPDATE users SET role_codes='[]' WHERE id={:id}").
		Bind(dbx.Params{"id": member.Id}).
		Execute(); err != nil {
		t.Fatalf("清空用户 role_codes 失败: %v", err)
	}

	token = socialWiringAuthToken(t, member)
	for _, path := range paths {
		status, body := socialWiringGet(t, mux, path, token)
		if status != http.StatusForbidden {
			t.Fatalf("无 social.read 权限的用户请求 %s 应返回 403,得到 %d: %s", path, status, body)
		}
	}
}
