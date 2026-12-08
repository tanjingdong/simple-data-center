package main

import (
	"encoding/json"
	"errors"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"

	"github.com/pocketbase/pocketbase/core"
	"github.com/pocketbase/pocketbase/tests"
	"github.com/pocketbase/pocketbase/tools/router"

	"github.com/s-petr/longhabit/authz"
)

// ---- 测试脚手架 ----
//
// 与 social_persons_test.go 同一模式:每个场景独占一个测试应用,
// 因为 ApiScenario 每次都会调用 apis.NewRouter(app) 重复绑定 mux 路由,
// 复用同一个 app 会让第二个场景 panic;数据在 BeforeTestFunc 里造
// (此时才拿得到本次的 app),造完再把 URL/Header/请求体/期望值写回 scenario。
// 清理交给 newSocialTestApp 的 t.Cleanup,故关掉 ApiScenario 的内建清理。

// registerSocialOrgTestPermissions 把 social 读写权限注册给内建 member 角色。
// authz 的注册表是进程级全局状态,RegisterRolePermissions 对同一权限幂等,
// 因此可以在每个用例里直接调用,不需要 TestMain 或 init。
func registerSocialOrgTestPermissions() {
	authz.RegisterRolePermissions("member", "social.read", "social.write")
}

// newSocialOrgTestApp 复用 Task 3 的 social 测试应用
// (users/persons/organizations/events),并补上 member 的 social 权限。
func newSocialOrgTestApp(t *testing.T) *tests.TestApp {
	t.Helper()

	testApp := newSocialTestApp(t)
	registerSocialOrgTestPermissions()
	return testApp
}

// socialOrgTestAuthToken 生成测试用户的 auth token,用作 Authorization 头。
func socialOrgTestAuthToken(t *testing.T, user *core.Record) string {
	t.Helper()

	token, err := user.NewAuthToken()
	if err != nil {
		t.Fatalf("生成测试用户 %s 的 token 失败: %v", user.Id, err)
	}
	return token
}

// saveSocialOrgTestSuperuser 创建并保存一个 superuser,用于验证超管创建语义。
func saveSocialOrgTestSuperuser(t *testing.T, testApp *tests.TestApp) *core.Record {
	t.Helper()

	collection, err := testApp.FindCollectionByNameOrId(core.CollectionNameSuperusers)
	if err != nil {
		t.Fatalf("查找 _superusers 集合失败: %v", err)
	}
	superuser := core.NewRecord(collection)
	superuser.Set("email", "root@example.com")
	superuser.Set("password", "password123") // 满足 password 字段 min 8
	if err := testApp.Save(superuser); err != nil {
		t.Fatalf("保存 superuser 失败: %v", err)
	}
	return superuser
}

// socialOrgRequestSpec 是单个场景的请求参数:URL 里的记录 id、Authorization 头、
// 请求体与期望值都要等数据落库、拿到 id 之后才能确定,所以由 setup 返回。
type socialOrgRequestSpec struct {
	url        string
	token      string
	body       string
	status     int
	content    []string
	notContent []string
}

// runSocialOrgRequest 在全新的测试应用上执行一个 organizations 路由场景。
func runSocialOrgRequest(
	t *testing.T,
	name, method string,
	setup func(t *testing.T, testApp *tests.TestApp) socialOrgRequestSpec,
	after func(t *testing.T, testApp *tests.TestApp, res *http.Response),
) {
	t.Helper()

	scenario := &tests.ApiScenario{
		Name:                  name,
		Method:                method,
		DisableTestAppCleanup: true,
		TestAppFactory: func(tb testing.TB) *tests.TestApp {
			return newSocialOrgTestApp(tb.(*testing.T))
		},
		AfterTestFunc: func(tb testing.TB, app *tests.TestApp, res *http.Response) {
			if after != nil {
				after(tb.(*testing.T), app, res)
			}
		},
	}

	scenario.BeforeTestFunc = func(tb testing.TB, app *tests.TestApp, se *core.ServeEvent) {
		t := tb.(*testing.T)

		spec := setup(t, app)
		scenario.URL = spec.url
		scenario.ExpectedStatus = spec.status
		scenario.ExpectedContent = spec.content
		scenario.NotExpectedContent = spec.notContent
		if spec.body != "" {
			scenario.Body = strings.NewReader(spec.body)
		}
		if spec.token != "" {
			scenario.Headers = map[string]string{"Authorization": spec.token}
		}

		socialTestApplication(app).setupSocialOrgRoutes(se)
	}

	scenario.Test(t)
}

// decodeSocialOrgBody 把响应体解析成 map;解析失败即 Fatal。
func decodeSocialOrgBody(t *testing.T, res *http.Response) map[string]any {
	t.Helper()

	defer res.Body.Close()

	var body map[string]any
	if err := json.NewDecoder(res.Body).Decode(&body); err != nil {
		t.Fatalf("解析响应体失败: %v", err)
	}
	return body
}

// socialOrgBodyID 取响应体里的记录 id。
func socialOrgBodyID(t *testing.T, body map[string]any) string {
	t.Helper()

	id, ok := body["id"].(string)
	if !ok || id == "" {
		t.Fatalf("响应体缺少记录 id: %v", body)
	}
	return id
}

// findSavedSocialOrg 重查 organizations 记录,失败即 Fatal。
func findSavedSocialOrg(t *testing.T, testApp *tests.TestApp, id string) *core.Record {
	t.Helper()

	saved, err := testApp.FindRecordById("organizations", id)
	if err != nil {
		t.Fatalf("重查组织记录 %s 失败: %v", id, err)
	}
	return saved
}

// callSocialOrgListDirect 直接调用列表 handler,绕过 RequirePermission 中间件,
// 用于验证 handler 自身的登录兜底(不能让"空 uid"退化成超管的全量列表)。
func callSocialOrgListDirect(testApp *tests.TestApp) error {
	request := httptest.NewRequest(http.MethodGet, "/api/social/organizations", nil)
	re := &core.RequestEvent{
		App: testApp,
		Event: router.Event{
			Request:  request,
			Response: httptest.NewRecorder(),
		},
	}

	return socialTestApplication(testApp).socialOrgList(re)
}

// ---- 用例 ----

// TestOrganizationsListScope 锁定列表可见范围:
//   - 非 owner 只看到 share 与 public 记录;
//   - owner 看到自己的全部记录(private/share/public);
//   - ownerName 由批量解析填充(两条记录分属不同 owner 时都应非空)。
func TestOrganizationsListScope(t *testing.T) {
	runSocialOrgRequest(t, "非 owner 列表只见 share 与 public", http.MethodGet,
		func(t *testing.T, testApp *tests.TestApp) socialOrgRequestSpec {
			owner := saveSocialTestUser(t, testApp, "owner@example.com", "甲", "member")
			publicOwner := saveSocialTestUser(t, testApp, "public-owner@example.com", "丙", "member")
			viewer := saveSocialTestUser(t, testApp, "viewer@example.com", "乙", "member")

			privateOrg := saveSocialTestRecord(t, testApp, "organizations", map[string]any{
				"name":       "私密公司",
				"owner":      owner.Id,
				"visibility": visibilityPrivate,
			})
			shareOrg := saveSocialTestRecord(t, testApp, "organizations", map[string]any{
				"name":       "共享公司",
				"owner":      owner.Id,
				"visibility": visibilityShare,
			})
			publicOrg := saveSocialTestRecord(t, testApp, "organizations", map[string]any{
				"name":       "公开公司",
				"owner":      publicOwner.Id,
				"visibility": visibilityPublic,
			})

			return socialOrgRequestSpec{
				url:    "/api/social/organizations",
				token:  socialOrgTestAuthToken(t, viewer),
				status: http.StatusOK,
				content: []string{
					`"items":[`,
					`"id":"` + shareOrg.Id + `"`,
					`"id":"` + publicOrg.Id + `"`,
					`"access":"share"`,
					`"access":"public"`,
					// ownerNames 批量解析的结果必须真正写回列表项,
					// 两个不同 owner 的显示名都要在响应里出现。
					`"ownerName":"甲"`,
					`"ownerName":"丙"`,
				},
				notContent: []string{`"id":"` + privateOrg.Id + `"`},
			}
		}, nil)

	runSocialOrgRequest(t, "owner 列表见全部三条", http.MethodGet,
		func(t *testing.T, testApp *tests.TestApp) socialOrgRequestSpec {
			owner := saveSocialTestUser(t, testApp, "owner2@example.com", "甲", "member")

			privateOrg := saveSocialTestRecord(t, testApp, "organizations", map[string]any{
				"name":       "私密公司",
				"owner":      owner.Id,
				"visibility": visibilityPrivate,
			})
			shareOrg := saveSocialTestRecord(t, testApp, "organizations", map[string]any{
				"name":       "共享公司",
				"owner":      owner.Id,
				"visibility": visibilityShare,
			})
			publicOrg := saveSocialTestRecord(t, testApp, "organizations", map[string]any{
				"name":       "公开公司",
				"owner":      owner.Id,
				"visibility": visibilityPublic,
			})

			return socialOrgRequestSpec{
				url:    "/api/social/organizations",
				token:  socialOrgTestAuthToken(t, owner),
				status: http.StatusOK,
				content: []string{
					`"items":[`,
					`"id":"` + privateOrg.Id + `"`,
					`"id":"` + shareOrg.Id + `"`,
					`"id":"` + publicOrg.Id + `"`,
					`"access":"own"`,
				},
			}
		}, nil)
}

// TestOrganizationCreateDefaults 锁定创建语义:
//   - owner 取当前登录用户(忽略请求体里的 owner);
//   - visibility 必须显式提交(private/share/public),缺失、空串或非法一律 400;
//   - superuser 创建的记录 owner 为空。
func TestOrganizationCreateDefaults(t *testing.T) {
	var creatorID string

	runSocialOrgRequest(t, "创建时必须显式提交 visibility", http.MethodPost,
		func(t *testing.T, testApp *tests.TestApp) socialOrgRequestSpec {
			creator := saveSocialTestUser(t, testApp, "creator@example.com", "甲", "member")

			return socialOrgRequestSpec{
				url:     "/api/social/organizations",
				token:   socialOrgTestAuthToken(t, creator),
				body:    `{"name":"新建公司"}`,
				status:  http.StatusBadRequest,
				content: []string{`"message"`, `必须显式声明可见性(private/share/public)`},
			}
		}, nil)

	runSocialOrgRequest(t, "创建时 owner 取当前用户、visibility 按提交值",
		http.MethodPost,
		func(t *testing.T, testApp *tests.TestApp) socialOrgRequestSpec {
			creator := saveSocialTestUser(t, testApp, "creator2@example.com", "甲", "member")
			other := saveSocialTestUser(t, testApp, "other@example.com", "乙", "member")
			creatorID = creator.Id

			return socialOrgRequestSpec{
				url:   "/api/social/organizations",
				token: socialOrgTestAuthToken(t, creator),
				// 显式 private,并故意带别人的 owner 验证被忽略。
				body:   `{"name":"新建公司","visibility":"private","owner":"` + other.Id + `"}`,
				status: http.StatusOK,
				content: []string{
					`"name":"新建公司"`,
					`"owner":"` + creator.Id + `"`,
					`"visibility":"private"`,
				},
				notContent: []string{`"owner":"` + other.Id + `"`},
			}
		},
		func(t *testing.T, testApp *tests.TestApp, res *http.Response) {
			id := socialOrgBodyID(t, decodeSocialOrgBody(t, res))
			saved := findSavedSocialOrg(t, testApp, id)

			if got := saved.GetString("owner"); got != creatorID {
				t.Errorf("落库 owner 应为当前用户 %q,得到 %q", creatorID, got)
			}
			if got := saved.GetString("visibility"); got != visibilityPrivate {
				t.Errorf("落库 visibility 应为 %q,得到 %q", visibilityPrivate, got)
			}
		})

	runSocialOrgRequest(t, "创建时提交空 visibility 返回 400", http.MethodPost,
		func(t *testing.T, testApp *tests.TestApp) socialOrgRequestSpec {
			creator := saveSocialTestUser(t, testApp, "creator3@example.com", "甲", "member")

			return socialOrgRequestSpec{
				url:     "/api/social/organizations",
				token:   socialOrgTestAuthToken(t, creator),
				body:    `{"name":"空可见性公司","visibility":""}`,
				status:  http.StatusBadRequest,
				content: []string{`"message"`, `必须显式声明可见性(private/share/public)`},
			}
		}, nil)

	runSocialOrgRequest(t, "visibility 非法取值返回 400", http.MethodPost,
		func(t *testing.T, testApp *tests.TestApp) socialOrgRequestSpec {
			creator := saveSocialTestUser(t, testApp, "creator4@example.com", "甲", "member")

			return socialOrgRequestSpec{
				url:     "/api/social/organizations",
				token:   socialOrgTestAuthToken(t, creator),
				body:    `{"name":"非法可见性公司","visibility":"bogus"}`,
				status:  http.StatusBadRequest,
				content: []string{`"message"`, `可见性取值必须是 private/share/public`},
			}
		}, nil)

	runSocialOrgRequest(t, "超管创建:owner 为空且保存成功", http.MethodPost,
		func(t *testing.T, testApp *tests.TestApp) socialOrgRequestSpec {
			superuser := saveSocialOrgTestSuperuser(t, testApp)

			return socialOrgRequestSpec{
				url:     "/api/social/organizations",
				token:   socialOrgTestAuthToken(t, superuser),
				body:    `{"name":"超管公司","visibility":"private"}`,
				status:  http.StatusOK,
				content: []string{`"name":"超管公司"`, `"visibility":"private"`},
			}
		},
		func(t *testing.T, testApp *tests.TestApp, res *http.Response) {
			body := decodeSocialOrgBody(t, res)
			id := socialOrgBodyID(t, body)

			if owner, ok := body["owner"]; ok && owner != nil && owner != "" {
				t.Errorf("超管创建的组织 owner 应为空,得到 %v", owner)
			}
			if got := findSavedSocialOrg(t, testApp, id).GetString("owner"); got != "" {
				t.Errorf("超管创建的组织落库 owner 应为空,得到 %q", got)
			}
		})
}

// TestOrganizationUpdateRules 锁定更新语义:
//   - 非 owner 可改 public 记录的业务字段,提交与原值相同的 visibility 不算越权,
//     请求体里的 owner 一律被忽略(保持原 owner);
//   - 非 owner 把 visibility 改成不同值 → 403,记录不变;
//   - 提交空字符串 visibility 视为"未提交",不改动可见性、不写入空值;
//   - owner 可以修改自己记录的 visibility。
func TestOrganizationUpdateRules(t *testing.T) {
	var ownerID, publicOrgID string

	runSocialOrgRequest(t, "非 owner 可改 public 记录且 owner 保持不变",
		http.MethodPatch,
		func(t *testing.T, testApp *tests.TestApp) socialOrgRequestSpec {
			owner := saveSocialTestUser(t, testApp, "owner@example.com", "甲", "member")
			editor := saveSocialTestUser(t, testApp, "editor@example.com", "乙", "member")
			publicOrg := saveSocialTestRecord(t, testApp, "organizations", map[string]any{
				"name":       "公开公司",
				"owner":      owner.Id,
				"visibility": visibilityPublic,
			})
			ownerID, publicOrgID = owner.Id, publicOrg.Id

			return socialOrgRequestSpec{
				url:   "/api/social/organizations/" + publicOrg.Id,
				token: socialOrgTestAuthToken(t, editor),
				// 提交原 visibility(public)并试图改 owner:两者都不应改变可见性/归属。
				body:   `{"name":"改后公司","visibility":"public","owner":"` + editor.Id + `"}`,
				status: http.StatusOK,
				content: []string{
					`"name":"改后公司"`,
					`"visibility":"public"`,
					`"owner":"` + owner.Id + `"`,
				},
				notContent: []string{`"owner":"` + editor.Id + `"`},
			}
		},
		func(t *testing.T, testApp *tests.TestApp, res *http.Response) {
			saved := findSavedSocialOrg(t, testApp, publicOrgID)

			if got := saved.GetString("name"); got != "改后公司" {
				t.Errorf("name 应已更新为 %q,得到 %q", "改后公司", got)
			}
			if got := saved.GetString("owner"); got != ownerID {
				t.Errorf("owner 必须保持原值 %q,得到 %q", ownerID, got)
			}
			if got := saved.GetString("visibility"); got != visibilityPublic {
				t.Errorf("提交原 visibility 时不应改动可见性,得到 %q", got)
			}
		})

	runSocialOrgRequest(t, "非 owner 修改 visibility → 403", http.MethodPatch,
		func(t *testing.T, testApp *tests.TestApp) socialOrgRequestSpec {
			owner := saveSocialTestUser(t, testApp, "owner2@example.com", "甲", "member")
			editor := saveSocialTestUser(t, testApp, "editor2@example.com", "乙", "member")
			publicOrg := saveSocialTestRecord(t, testApp, "organizations", map[string]any{
				"name":       "公开公司",
				"owner":      owner.Id,
				"visibility": visibilityPublic,
			})
			publicOrgID = publicOrg.Id

			return socialOrgRequestSpec{
				url:     "/api/social/organizations/" + publicOrg.Id,
				token:   socialOrgTestAuthToken(t, editor),
				body:    `{"visibility":"private"}`,
				status:  http.StatusForbidden,
				content: []string{`"message"`},
			}
		},
		func(t *testing.T, testApp *tests.TestApp, res *http.Response) {
			if got := findSavedSocialOrg(t, testApp, publicOrgID).GetString("visibility"); got != visibilityPublic {
				t.Errorf("403 后 visibility 应保持 %q,得到 %q", visibilityPublic, got)
			}
		})

	runSocialOrgRequest(t, "非 owner 提交空 visibility 视为未提交", http.MethodPatch,
		func(t *testing.T, testApp *tests.TestApp) socialOrgRequestSpec {
			owner := saveSocialTestUser(t, testApp, "owner3@example.com", "甲", "member")
			editor := saveSocialTestUser(t, testApp, "editor3@example.com", "乙", "member")
			publicOrg := saveSocialTestRecord(t, testApp, "organizations", map[string]any{
				"name":       "公开公司",
				"owner":      owner.Id,
				"visibility": visibilityPublic,
			})
			publicOrgID = publicOrg.Id

			return socialOrgRequestSpec{
				url:     "/api/social/organizations/" + publicOrg.Id,
				token:   socialOrgTestAuthToken(t, editor),
				body:    `{"name":"空值不改可见性","visibility":""}`,
				status:  http.StatusOK,
				content: []string{`"name":"空值不改可见性"`, `"visibility":"public"`},
			}
		},
		func(t *testing.T, testApp *tests.TestApp, res *http.Response) {
			saved := findSavedSocialOrg(t, testApp, publicOrgID)

			if got := saved.GetString("name"); got != "空值不改可见性" {
				t.Errorf("name 应已更新为 %q,得到 %q", "空值不改可见性", got)
			}
			if got := saved.GetString("visibility"); got != visibilityPublic {
				t.Errorf("空 visibility 不应落库,visibility 应保持 %q,得到 %q", visibilityPublic, got)
			}
		})

	runSocialOrgRequest(t, "owner 可以修改自己记录的 visibility", http.MethodPatch,
		func(t *testing.T, testApp *tests.TestApp) socialOrgRequestSpec {
			owner := saveSocialTestUser(t, testApp, "owner4@example.com", "甲", "member")
			privateOrg := saveSocialTestRecord(t, testApp, "organizations", map[string]any{
				"name":       "私密公司",
				"owner":      owner.Id,
				"visibility": visibilityPrivate,
			})
			publicOrgID = privateOrg.Id

			return socialOrgRequestSpec{
				url:     "/api/social/organizations/" + privateOrg.Id,
				token:   socialOrgTestAuthToken(t, owner),
				body:    `{"visibility":"public"}`,
				status:  http.StatusOK,
				content: []string{`"visibility":"public"`, `"access":"own"`},
			}
		},
		func(t *testing.T, testApp *tests.TestApp, res *http.Response) {
			if got := findSavedSocialOrg(t, testApp, publicOrgID).GetString("visibility"); got != visibilityPublic {
				t.Errorf("owner 修改后 visibility 应为 %q,得到 %q", visibilityPublic, got)
			}
		})
}

// TestOrgShareNotEditable 锁定 share 记录的写权限:
// 非 owner 对 share 记录 PATCH 业务字段 → 403,记录不变;
// DELETE → 403,记录仍在(Task 4 评审指出的覆盖缺口)。
func TestOrgShareNotEditable(t *testing.T) {
	var shareOrgID string

	runSocialOrgRequest(t, "非 owner 修改 share 记录 → 403", http.MethodPatch,
		func(t *testing.T, testApp *tests.TestApp) socialOrgRequestSpec {
			owner := saveSocialTestUser(t, testApp, "owner@example.com", "甲", "member")
			editor := saveSocialTestUser(t, testApp, "editor@example.com", "乙", "member")
			shareOrg := saveSocialTestRecord(t, testApp, "organizations", map[string]any{
				"name":       "共享公司",
				"owner":      owner.Id,
				"visibility": visibilityShare,
			})
			shareOrgID = shareOrg.Id

			return socialOrgRequestSpec{
				url:     "/api/social/organizations/" + shareOrg.Id,
				token:   socialOrgTestAuthToken(t, editor),
				body:    `{"name":"越权改"}`,
				status:  http.StatusForbidden,
				content: []string{`"message"`},
			}
		},
		func(t *testing.T, testApp *tests.TestApp, res *http.Response) {
			if got := findSavedSocialOrg(t, testApp, shareOrgID).GetString("name"); got != "共享公司" {
				t.Errorf("403 后 name 应保持 %q,得到 %q", "共享公司", got)
			}
		})

	runSocialOrgRequest(t, "非 owner 删除 share 记录 → 403", http.MethodDelete,
		func(t *testing.T, testApp *tests.TestApp) socialOrgRequestSpec {
			owner := saveSocialTestUser(t, testApp, "owner2@example.com", "甲", "member")
			deleter := saveSocialTestUser(t, testApp, "deleter2@example.com", "乙", "member")
			shareOrg := saveSocialTestRecord(t, testApp, "organizations", map[string]any{
				"name":       "共享公司",
				"owner":      owner.Id,
				"visibility": visibilityShare,
			})
			shareOrgID = shareOrg.Id

			return socialOrgRequestSpec{
				url:     "/api/social/organizations/" + shareOrg.Id,
				token:   socialOrgTestAuthToken(t, deleter),
				status:  http.StatusForbidden,
				content: []string{`"message"`},
			}
		},
		func(t *testing.T, testApp *tests.TestApp, res *http.Response) {
			if _, err := testApp.FindRecordById("organizations", shareOrgID); err != nil {
				t.Errorf("403 后 share 记录不应被删除: %v", err)
			}
		})
}

// TestOrgsListRequiresIdentity 锁定列表 handler 自身的登录兜底:
// 路由级 401 已由 TestOrganizationRequiresLogin 覆盖,这里绕过中间件直接调用
// handler,证明 guard 不依赖中间件;否则空 uid 会让 socialVisibilityFilter
// 返回空串,列表退化成全量(失败即开放)。
func TestOrgsListRequiresIdentity(t *testing.T) {
	testApp := newSocialOrgTestApp(t)
	owner := saveSocialTestUser(t, testApp, "helper-owner@example.com", "甲", "member")
	// 铺一条 private 记录:若 guard 缺失,直接调用会拿到 200 + 全量列表。
	saveSocialTestRecord(t, testApp, "organizations", map[string]any{
		"name":       "私密公司",
		"owner":      owner.Id,
		"visibility": visibilityPrivate,
	})

	requireSocialApiErrorStatus(t, callSocialOrgListDirect(testApp), http.StatusUnauthorized)
}

// TestOrganizationDeleteRules 锁定删除语义:
//   - 不可见(private 且非 owner)→ 404,记录仍在;
//   - public 记录可被非 owner 删除 → 204。
func TestOrganizationDeleteRules(t *testing.T) {
	var privateOrgID, publicOrgID string

	runSocialOrgRequest(t, "非 owner 删除不可见的 private 记录 → 404",
		http.MethodDelete,
		func(t *testing.T, testApp *tests.TestApp) socialOrgRequestSpec {
			owner := saveSocialTestUser(t, testApp, "owner@example.com", "甲", "member")
			deleter := saveSocialTestUser(t, testApp, "deleter@example.com", "乙", "member")
			privateOrg := saveSocialTestRecord(t, testApp, "organizations", map[string]any{
				"name":       "私密公司",
				"owner":      owner.Id,
				"visibility": visibilityPrivate,
			})
			privateOrgID = privateOrg.Id

			return socialOrgRequestSpec{
				url:     "/api/social/organizations/" + privateOrg.Id,
				token:   socialOrgTestAuthToken(t, deleter),
				status:  http.StatusNotFound,
				content: []string{`"message"`},
			}
		},
		func(t *testing.T, testApp *tests.TestApp, res *http.Response) {
			if _, err := testApp.FindRecordById("organizations", privateOrgID); err != nil {
				t.Errorf("404 后记录不应被删除: %v", err)
			}
		})

	runSocialOrgRequest(t, "非 owner 删除 public 记录 → 204", http.MethodDelete,
		func(t *testing.T, testApp *tests.TestApp) socialOrgRequestSpec {
			owner := saveSocialTestUser(t, testApp, "owner2@example.com", "甲", "member")
			deleter := saveSocialTestUser(t, testApp, "deleter2@example.com", "乙", "member")
			publicOrg := saveSocialTestRecord(t, testApp, "organizations", map[string]any{
				"name":       "公开公司",
				"owner":      owner.Id,
				"visibility": visibilityPublic,
			})
			publicOrgID = publicOrg.Id

			return socialOrgRequestSpec{
				url:    "/api/social/organizations/" + publicOrg.Id,
				token:  socialOrgTestAuthToken(t, deleter),
				status: http.StatusNoContent,
			}
		},
		func(t *testing.T, testApp *tests.TestApp, res *http.Response) {
			if _, err := testApp.FindRecordById("organizations", publicOrgID); err == nil {
				t.Errorf("204 后记录应已被删除,但仍能查到 %s", publicOrgID)
			}
		})
}

// TestOrganizationViewRules 锁定详情接口语义:
//   - owner 详情 access=own;share 记录非 owner 也可查看(access=share);
//   - 不可见的 private 记录 → 404(与不存在不可区分)。
func TestOrganizationViewRules(t *testing.T) {
	runSocialOrgRequest(t, "owner 查看 private 详情 → 200", http.MethodGet,
		func(t *testing.T, testApp *tests.TestApp) socialOrgRequestSpec {
			owner := saveSocialTestUser(t, testApp, "owner@example.com", "甲", "member")
			privateOrg := saveSocialTestRecord(t, testApp, "organizations", map[string]any{
				"name":       "私密公司",
				"owner":      owner.Id,
				"visibility": visibilityPrivate,
			})

			return socialOrgRequestSpec{
				url:     "/api/social/organizations/" + privateOrg.Id,
				token:   socialOrgTestAuthToken(t, owner),
				status:  http.StatusOK,
				content: []string{`"name":"私密公司"`, `"access":"own"`},
			}
		}, nil)

	runSocialOrgRequest(t, "非 owner 查看 private 详情 → 404", http.MethodGet,
		func(t *testing.T, testApp *tests.TestApp) socialOrgRequestSpec {
			owner := saveSocialTestUser(t, testApp, "owner2@example.com", "甲", "member")
			other := saveSocialTestUser(t, testApp, "other2@example.com", "乙", "member")
			privateOrg := saveSocialTestRecord(t, testApp, "organizations", map[string]any{
				"name":       "私密公司",
				"owner":      owner.Id,
				"visibility": visibilityPrivate,
			})

			return socialOrgRequestSpec{
				url:     "/api/social/organizations/" + privateOrg.Id,
				token:   socialOrgTestAuthToken(t, other),
				status:  http.StatusNotFound,
				content: []string{`"message"`},
			}
		}, nil)

	runSocialOrgRequest(t, "非 owner 查看 share 详情 → 200", http.MethodGet,
		func(t *testing.T, testApp *tests.TestApp) socialOrgRequestSpec {
			owner := saveSocialTestUser(t, testApp, "owner3@example.com", "甲", "member")
			other := saveSocialTestUser(t, testApp, "other3@example.com", "乙", "member")
			shareOrg := saveSocialTestRecord(t, testApp, "organizations", map[string]any{
				"name":       "共享公司",
				"owner":      owner.Id,
				"visibility": visibilityShare,
			})

			return socialOrgRequestSpec{
				url:     "/api/social/organizations/" + shareOrg.Id,
				token:   socialOrgTestAuthToken(t, other),
				status:  http.StatusOK,
				content: []string{`"name":"共享公司"`, `"access":"share"`},
			}
		}, nil)
}

// TestOrganizationRequiresLogin 锁定未登录语义:
//   - 三个入口(列表/详情/创建)未携带 token 一律 401;
//   - "加载可见组织或 404" 的共享 helper 自身也拒绝未登录调用(R6),
//     不依赖路由中间件先挡一层。
func TestOrganizationRequiresLogin(t *testing.T) {
	runSocialOrgRequest(t, "未登录访问列表 → 401", http.MethodGet,
		func(t *testing.T, testApp *tests.TestApp) socialOrgRequestSpec {
			return socialOrgRequestSpec{
				url:     "/api/social/organizations",
				status:  http.StatusUnauthorized,
				content: []string{`"message"`},
			}
		}, nil)

	runSocialOrgRequest(t, "未登录访问详情 → 401", http.MethodGet,
		func(t *testing.T, testApp *tests.TestApp) socialOrgRequestSpec {
			owner := saveSocialTestUser(t, testApp, "owner@example.com", "甲", "member")
			publicOrg := saveSocialTestRecord(t, testApp, "organizations", map[string]any{
				"name":       "公开公司",
				"owner":      owner.Id,
				"visibility": visibilityPublic,
			})

			return socialOrgRequestSpec{
				url:     "/api/social/organizations/" + publicOrg.Id,
				status:  http.StatusUnauthorized,
				content: []string{`"message"`},
			}
		}, nil)

	runSocialOrgRequest(t, "未登录创建 → 401", http.MethodPost,
		func(t *testing.T, testApp *tests.TestApp) socialOrgRequestSpec {
			return socialOrgRequestSpec{
				url:     "/api/social/organizations",
				body:    `{"name":"匿名公司"}`,
				status:  http.StatusUnauthorized,
				content: []string{`"message"`},
			}
		}, nil)

	// R6:即使没有 RequirePermission 中间件,helper 自身也要返回 401,
	// 避免将来路由改造时把未登录请求当成"uid 为空即超管"放行。
	t.Run("未登录调用可见性加载 helper → 401", func(t *testing.T) {
		testApp := newSocialOrgTestApp(t)
		owner := saveSocialTestUser(t, testApp, "helper-owner@example.com", "甲", "member")
		publicOrg := saveSocialTestRecord(t, testApp, "organizations", map[string]any{
			"name":       "公开公司",
			"owner":      owner.Id,
			"visibility": visibilityPublic,
		})

		request := httptest.NewRequest(http.MethodGet, "/api/social/organizations/"+publicOrg.Id, nil)
		request.SetPathValue("id", publicOrg.Id)
		re := &core.RequestEvent{
			App: testApp,
			Event: router.Event{
				Request:  request,
				Response: httptest.NewRecorder(),
			},
		}

		_, err := socialTestApplication(testApp).visibleSocialOrg(re, "", false)
		if err == nil {
			t.Fatal("未登录调用可见性加载 helper 应返回 401,得到 nil")
		}

		var apiErr *router.ApiError
		if !errors.As(err, &apiErr) {
			t.Fatalf("错误应为 *router.ApiError,得到 %T: %v", err, err)
		}
		if apiErr.Status != http.StatusUnauthorized {
			t.Errorf("未登录调用应返回 401,得到 %d(%s)", apiErr.Status, apiErr.Message)
		}
	})
}
