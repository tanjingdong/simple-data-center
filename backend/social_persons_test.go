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

// registerSocialPersonTestPermissions 把 social 读写权限注册给内建 member 角色。
// authz 的注册表是进程级全局状态,RegisterRolePermissions 对同一权限幂等,
// 因此可以在每个用例里直接调用,不需要 TestMain 或 init。
func registerSocialPersonTestPermissions() {
	authz.RegisterRolePermissions("member", "social.read", "social.write")
}

// newSocialPersonTestApp 复用 Task 3 的 social 测试应用
// (users/persons/organizations/events),并补上 member 的 social 权限。
// 数据库连接与临时目录由 newSocialTestApp 里的 t.Cleanup 负责释放。
func newSocialPersonTestApp(t *testing.T) *tests.TestApp {
	t.Helper()

	testApp := newSocialTestApp(t)
	registerSocialPersonTestPermissions()
	return testApp
}

// socialPersonTestAuthToken 生成测试用户的 auth token,用作 Authorization 头。
func socialPersonTestAuthToken(t *testing.T, user *core.Record) string {
	t.Helper()

	token, err := user.NewAuthToken()
	if err != nil {
		t.Fatalf("生成测试用户 %s 的 token 失败: %v", user.Id, err)
	}
	return token
}

// saveSocialPersonTestSuperuser 创建并保存一个 superuser,用于验证超管绕过记录权限。
func saveSocialPersonTestSuperuser(t *testing.T, testApp *tests.TestApp) *core.Record {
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

// socialPersonRequestSpec 是单个场景的请求参数:URL 里的记录 id、Authorization 头、
// 请求体与期望值都要等数据落库、拿到 id 之后才能确定,所以由 setup 返回。
type socialPersonRequestSpec struct {
	url        string
	token      string
	body       string
	status     int
	content    []string
	notContent []string
}

// runSocialPersonRequest 在全新的测试应用上执行一个 persons 路由场景。
//
// 每个场景独占一个 app:ApiScenario 每次都会调用 apis.NewRouter(app),而后者会把
// 静态资源/UI 扩展路由再次绑定到 app.OnServe 上;复用同一个 app 会让第二个场景
// 因重复注册 mux 路由而 panic。数据在 BeforeTestFunc 里造(此时才拿得到本次的 app),
// 造完再把 URL/Header/请求体/期望值写回 scenario。
// 清理交给 newSocialTestApp 的 t.Cleanup,故关掉 ApiScenario 的内建清理。
func runSocialPersonRequest(
	t *testing.T,
	name, method string,
	setup func(t *testing.T, testApp *tests.TestApp) socialPersonRequestSpec,
	after func(t *testing.T, testApp *tests.TestApp, res *http.Response),
) {
	t.Helper()

	scenario := &tests.ApiScenario{
		Name:                  name,
		Method:                method,
		DisableTestAppCleanup: true,
		TestAppFactory: func(tb testing.TB) *tests.TestApp {
			return newSocialPersonTestApp(tb.(*testing.T))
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

		socialTestApplication(app).setupSocialPersonRoutes(se)
	}

	scenario.Test(t)
}

// decodeSocialPersonBody 把响应体解析成 map;解析失败即 Fatal。
func decodeSocialPersonBody(t *testing.T, res *http.Response) map[string]any {
	t.Helper()

	defer res.Body.Close()

	var body map[string]any
	if err := json.NewDecoder(res.Body).Decode(&body); err != nil {
		t.Fatalf("解析响应体失败: %v", err)
	}
	return body
}

// socialPersonBodyID 取响应体里的记录 id。
func socialPersonBodyID(t *testing.T, body map[string]any) string {
	t.Helper()

	id, ok := body["id"].(string)
	if !ok || id == "" {
		t.Fatalf("响应体缺少记录 id: %v", body)
	}
	return id
}

// socialPersonsListScope 是列表用例的数据:同一 owner 下的三条不同可见性记录。
type socialPersonsListScope struct {
	owner   *core.Record
	viewer  *core.Record
	private *core.Record
	share   *core.Record
	public  *core.Record
}

// seedSocialPersonsListScope 造 owner/viewer 两个用户与 private/share/public 各一条记录。
func seedSocialPersonsListScope(t *testing.T, testApp *tests.TestApp) socialPersonsListScope {
	t.Helper()

	owner := saveSocialTestUser(t, testApp, "owner@example.com", "甲", "member")
	viewer := saveSocialTestUser(t, testApp, "viewer@example.com", "乙", "member")

	return socialPersonsListScope{
		owner:  owner,
		viewer: viewer,
		private: saveSocialTestRecord(t, testApp, "persons", map[string]any{
			"last_name":  "私",
			"first_name": "密",
			"id_card":    "110101199001011234",
			"owner":      owner.Id,
			"visibility": visibilityPrivate,
		}),
		share: saveSocialTestRecord(t, testApp, "persons", map[string]any{
			"last_name":  "共",
			"first_name": "享",
			"id_card":    "110101199001015678",
			"owner":      owner.Id,
			"visibility": visibilityShare,
		}),
		public: saveSocialTestRecord(t, testApp, "persons", map[string]any{
			"last_name":  "公",
			"first_name": "开",
			"id_card":    "110101199001019012",
			"owner":      owner.Id,
			"visibility": visibilityPublic,
		}),
	}
}

// requireSocialApiErrorStatus 断言 err 是 *router.ApiError 且状态码为 want。
// 直接调用 handler 时错误不经过 HTTP 层,只能从 *router.ApiError 上取状态码;
// persons/organizations 两边的 handler 级断言共用本 helper。
func requireSocialApiErrorStatus(t *testing.T, err error, want int) {
	t.Helper()

	if err == nil {
		t.Fatalf("应返回状态码 %d 的错误,得到 nil", want)
	}

	var apiErr *router.ApiError
	if !errors.As(err, &apiErr) {
		t.Fatalf("错误应为 *router.ApiError,得到 %T: %v", err, err)
	}
	if apiErr.Status != want {
		t.Errorf("状态码应为 %d,得到 %d(%s)", want, apiErr.Status, apiErr.Message)
	}
}

// callSocialPersonListDirect 直接调用列表 handler,绕过 RequirePermission 中间件,
// 用于验证 handler 自身的登录兜底(不能让"空 uid"退化成超管的全量列表)。
func callSocialPersonListDirect(testApp *tests.TestApp) error {
	request := httptest.NewRequest(http.MethodGet, "/api/social/persons", nil)
	re := &core.RequestEvent{
		App: testApp,
		Event: router.Event{
			Request:  request,
			Response: httptest.NewRecorder(),
		},
	}

	return socialTestApplication(testApp).socialPersonList(re)
}

// callSocialPersonHandlerDirect 直接调用详情/更新/删除 handler,绕过
// RequirePermission 中间件,用于验证这些入口自身也拒绝未登录请求
// (与 organizations 的 4b 写法一致:不能把空 uid 当成超管放行)。
func callSocialPersonHandlerDirect(
	testApp *tests.TestApp,
	handler func(*application, *core.RequestEvent) error,
	method, id string,
) error {
	request := httptest.NewRequest(method, "/api/social/persons/"+id, nil)
	request.SetPathValue("id", id)
	re := &core.RequestEvent{
		App: testApp,
		Event: router.Event{
			Request:  request,
			Response: httptest.NewRecorder(),
		},
	}

	return handler(socialTestApplication(testApp), re)
}

// ---- 用例 ----

// TestPersonsListScope 锁定列表可见范围:
//   - 非 owner 只看到 share 与 public 记录;
//   - owner 看到自己的全部记录(private/share/public);
//   - 列表不下发 id_card(includeSensitive=false)。
func TestPersonsListScope(t *testing.T) {
	runSocialPersonRequest(t, "非 owner 列表只见 share 与 public", http.MethodGet,
		func(t *testing.T, testApp *tests.TestApp) socialPersonRequestSpec {
			scope := seedSocialPersonsListScope(t, testApp)
			return socialPersonRequestSpec{
				url:    "/api/social/persons",
				token:  socialPersonTestAuthToken(t, scope.viewer),
				status: http.StatusOK,
				content: []string{
					`"items":[`,
					`"id":"` + scope.share.Id + `"`,
					`"id":"` + scope.public.Id + `"`,
					`"access":"share"`,
					`"access":"public"`,
					// ownerNames 批量解析的结果必须真正写回列表项,
					// 否则批量优化会退化成"ownerName 全为空串"。
					`"ownerName":"甲"`,
				},
				notContent: []string{
					`"id":"` + scope.private.Id + `"`,
					`"id_card"`,
				},
			}
		}, nil)

	runSocialPersonRequest(t, "owner 列表见全部三条", http.MethodGet,
		func(t *testing.T, testApp *tests.TestApp) socialPersonRequestSpec {
			scope := seedSocialPersonsListScope(t, testApp)
			return socialPersonRequestSpec{
				url:    "/api/social/persons",
				token:  socialPersonTestAuthToken(t, scope.owner),
				status: http.StatusOK,
				content: []string{
					`"items":[`,
					`"id":"` + scope.private.Id + `"`,
					`"id":"` + scope.share.Id + `"`,
					`"id":"` + scope.public.Id + `"`,
					`"access":"own"`,
				},
				notContent: []string{`"id_card"`},
			}
		}, nil)
}

// TestPersonCreateDefaults 锁定创建语义:owner 取当前登录用户(忽略请求体里的
// owner);visibility 必须显式提交,不再默认 private。
func TestPersonCreateDefaults(t *testing.T) {
	var creatorID string

	runSocialPersonRequest(t, "创建时必须显式提交 visibility",
		http.MethodPost,
		func(t *testing.T, testApp *tests.TestApp) socialPersonRequestSpec {
			creator := saveSocialTestUser(t, testApp, "creator@example.com", "甲", "member")

			return socialPersonRequestSpec{
				url:    "/api/social/persons",
				token:  socialPersonTestAuthToken(t, creator),
				body:   `{"last_name":"新","first_name":"建"}`,
				status: http.StatusBadRequest,
				content: []string{
					`"message"`,
					`必须显式声明可见性(private/share/public)`,
				},
			}
		},
		nil)

	runSocialPersonRequest(t, "创建时 owner 取当前用户、visibility 按提交值",
		http.MethodPost,
		func(t *testing.T, testApp *tests.TestApp) socialPersonRequestSpec {
			creator := saveSocialTestUser(t, testApp, "creator2@example.com", "甲", "member")
			other := saveSocialTestUser(t, testApp, "other@example.com", "乙", "member")
			creatorID = creator.Id

			return socialPersonRequestSpec{
				url:   "/api/social/persons",
				token: socialPersonTestAuthToken(t, creator),
				// 显式 private,并故意带别人的 owner 验证被忽略。
				body:   `{"last_name":"新","first_name":"建","visibility":"private","owner":"` + other.Id + `"}`,
				status: http.StatusOK,
				content: []string{
					`"last_name":"新"`,
					`"owner":"` + creator.Id + `"`,
					`"visibility":"private"`,
				},
				notContent: []string{`"owner":"` + other.Id + `"`},
			}
		},
		func(t *testing.T, testApp *tests.TestApp, res *http.Response) {
			id := socialPersonBodyID(t, decodeSocialPersonBody(t, res))

			saved, err := testApp.FindRecordById("persons", id)
			if err != nil {
				t.Fatalf("重查新建联系人失败: %v", err)
			}
			if got := saved.GetString("owner"); got != creatorID {
				t.Errorf("落库 owner 应为当前用户 %q,得到 %q", creatorID, got)
			}
			if got := saved.GetString("visibility"); got != visibilityPrivate {
				t.Errorf("落库 visibility 应为 %q,得到 %q", visibilityPrivate, got)
			}
		})

	runSocialPersonRequest(t, "visibility 非法取值返回 400",
		http.MethodPost,
		func(t *testing.T, testApp *tests.TestApp) socialPersonRequestSpec {
			creator := saveSocialTestUser(t, testApp, "creator3@example.com", "甲", "member")

			return socialPersonRequestSpec{
				url:    "/api/social/persons",
				token:  socialPersonTestAuthToken(t, creator),
				body:   `{"last_name":"新","first_name":"建","visibility":"bogus"}`,
				status: http.StatusBadRequest,
				content: []string{
					`"message"`,
					`可见性取值必须是 private/share/public`,
				},
			}
		},
		nil)
}

// TestPersonUpdateRules 锁定更新语义:
//   - 非 owner 可改 public 记录的业务字段,提交与原值相同的 visibility 不算越权;
//   - 请求体里的 owner 一律被忽略(保持原 owner);
//   - 非 owner 把 visibility 改成不同值 → 403,记录不变。
func TestPersonUpdateRules(t *testing.T) {
	var ownerID, publicPersonID string

	runSocialPersonRequest(t, "非 owner 可改 public 记录且 owner 保持不变",
		http.MethodPatch,
		func(t *testing.T, testApp *tests.TestApp) socialPersonRequestSpec {
			owner := saveSocialTestUser(t, testApp, "owner@example.com", "甲", "member")
			editor := saveSocialTestUser(t, testApp, "editor@example.com", "乙", "member")
			publicPerson := saveSocialTestRecord(t, testApp, "persons", map[string]any{
				"last_name":  "公",
				"first_name": "开",
				"owner":      owner.Id,
				"visibility": visibilityPublic,
			})
			ownerID, publicPersonID = owner.Id, publicPerson.Id

			return socialPersonRequestSpec{
				url:   "/api/social/persons/" + publicPerson.Id,
				token: socialPersonTestAuthToken(t, editor),
				// 提交原 visibility(public)并试图改 owner:两者都不应改变可见性/归属。
				body:   `{"last_name":"改后","visibility":"public","owner":"` + editor.Id + `"}`,
				status: http.StatusOK,
				content: []string{
					`"last_name":"改后"`,
					`"visibility":"public"`,
					`"owner":"` + owner.Id + `"`,
				},
				notContent: []string{`"owner":"` + editor.Id + `"`},
			}
		},
		func(t *testing.T, testApp *tests.TestApp, res *http.Response) {
			saved, err := testApp.FindRecordById("persons", publicPersonID)
			if err != nil {
				t.Fatalf("重查联系人失败: %v", err)
			}
			if got := saved.GetString("last_name"); got != "改后" {
				t.Errorf("last_name 应已更新为 %q,得到 %q", "改后", got)
			}
			if got := saved.GetString("owner"); got != ownerID {
				t.Errorf("owner 必须保持原值 %q,得到 %q", ownerID, got)
			}
			if got := saved.GetString("visibility"); got != visibilityPublic {
				t.Errorf("提交原 visibility 时不应改动可见性,得到 %q", got)
			}
		})

	runSocialPersonRequest(t, "非 owner 修改 visibility → 403", http.MethodPatch,
		func(t *testing.T, testApp *tests.TestApp) socialPersonRequestSpec {
			owner := saveSocialTestUser(t, testApp, "owner2@example.com", "甲", "member")
			editor := saveSocialTestUser(t, testApp, "editor2@example.com", "乙", "member")
			publicPerson := saveSocialTestRecord(t, testApp, "persons", map[string]any{
				"last_name":  "公",
				"first_name": "开",
				"owner":      owner.Id,
				"visibility": visibilityPublic,
			})
			publicPersonID = publicPerson.Id

			return socialPersonRequestSpec{
				url:     "/api/social/persons/" + publicPerson.Id,
				token:   socialPersonTestAuthToken(t, editor),
				body:    `{"visibility":"private"}`,
				status:  http.StatusForbidden,
				content: []string{`"message"`},
			}
		},
		func(t *testing.T, testApp *tests.TestApp, res *http.Response) {
			saved, err := testApp.FindRecordById("persons", publicPersonID)
			if err != nil {
				t.Fatalf("重查联系人失败: %v", err)
			}
			if got := saved.GetString("visibility"); got != visibilityPublic {
				t.Errorf("403 后 visibility 应保持 %q,得到 %q", visibilityPublic, got)
			}
		})

	// R7 同口径:空字符串 visibility 视为「未提交」,不写入、不触发越权判断。
	// 此前非 owner 提交 visibility:"" 会因 "" != public 得到 403;owner 提交则被静默降级为 private。
	runSocialPersonRequest(t, "非 owner 提交空 visibility 视为未提交",
		http.MethodPatch,
		func(t *testing.T, testApp *tests.TestApp) socialPersonRequestSpec {
			owner := saveSocialTestUser(t, testApp, "owner3@example.com", "甲", "member")
			editor := saveSocialTestUser(t, testApp, "editor3@example.com", "乙", "member")
			publicPerson := saveSocialTestRecord(t, testApp, "persons", map[string]any{
				"last_name":  "公",
				"first_name": "开",
				"owner":      owner.Id,
				"visibility": visibilityPublic,
			})
			publicPersonID = publicPerson.Id

			return socialPersonRequestSpec{
				url:    "/api/social/persons/" + publicPerson.Id,
				token:  socialPersonTestAuthToken(t, editor),
				body:   `{"last_name":"空值不改可见性","visibility":""}`,
				status: http.StatusOK,
				content: []string{
					`"last_name":"空值不改可见性"`,
					`"visibility":"public"`,
				},
			}
		},
		func(t *testing.T, testApp *tests.TestApp, res *http.Response) {
			saved, err := testApp.FindRecordById("persons", publicPersonID)
			if err != nil {
				t.Fatalf("重查联系人失败: %v", err)
			}
			if got := saved.GetString("last_name"); got != "空值不改可见性" {
				t.Errorf("last_name 应已更新为 %q,得到 %q", "空值不改可见性", got)
			}
			if got := saved.GetString("visibility"); got != visibilityPublic {
				t.Errorf("空 visibility 不应落库,visibility 应保持 %q,得到 %q", visibilityPublic, got)
			}
		})

	runSocialPersonRequest(t, "owner 提交空 visibility 不会被降级", http.MethodPatch,
		func(t *testing.T, testApp *tests.TestApp) socialPersonRequestSpec {
			owner := saveSocialTestUser(t, testApp, "owner4@example.com", "甲", "member")
			privatePerson := saveSocialTestRecord(t, testApp, "persons", map[string]any{
				"last_name":  "私",
				"first_name": "密",
				"owner":      owner.Id,
				"visibility": visibilityPrivate,
			})
			publicPersonID = privatePerson.Id

			return socialPersonRequestSpec{
				url:     "/api/social/persons/" + privatePerson.Id,
				token:   socialPersonTestAuthToken(t, owner),
				body:    `{"visibility":""}`,
				status:  http.StatusOK,
				content: []string{`"visibility":"private"`},
			}
		},
		func(t *testing.T, testApp *tests.TestApp, res *http.Response) {
			saved, err := testApp.FindRecordById("persons", publicPersonID)
			if err != nil {
				t.Fatalf("重查联系人失败: %v", err)
			}
			if got := saved.GetString("visibility"); got != visibilityPrivate {
				t.Errorf("空 visibility 不应把可见性写成空串,应保持 %q,得到 %q", visibilityPrivate, got)
			}
		})
}

// TestPersonDeleteRules 锁定删除语义:
//   - 不可见(private 且非 owner)→ 404,记录仍在;
//   - public 记录可被非 owner 删除 → 204。
func TestPersonDeleteRules(t *testing.T) {
	var privatePersonID, publicPersonID string

	runSocialPersonRequest(t, "非 owner 删除不可见的 private 记录 → 404",
		http.MethodDelete,
		func(t *testing.T, testApp *tests.TestApp) socialPersonRequestSpec {
			owner := saveSocialTestUser(t, testApp, "owner@example.com", "甲", "member")
			deleter := saveSocialTestUser(t, testApp, "deleter@example.com", "乙", "member")
			privatePerson := saveSocialTestRecord(t, testApp, "persons", map[string]any{
				"last_name":  "私",
				"first_name": "密",
				"owner":      owner.Id,
				"visibility": visibilityPrivate,
			})
			privatePersonID = privatePerson.Id

			return socialPersonRequestSpec{
				url:     "/api/social/persons/" + privatePerson.Id,
				token:   socialPersonTestAuthToken(t, deleter),
				status:  http.StatusNotFound,
				content: []string{`"message"`},
			}
		},
		func(t *testing.T, testApp *tests.TestApp, res *http.Response) {
			if _, err := testApp.FindRecordById("persons", privatePersonID); err != nil {
				t.Errorf("404 后记录不应被删除: %v", err)
			}
		})

	runSocialPersonRequest(t, "非 owner 删除 public 记录 → 204", http.MethodDelete,
		func(t *testing.T, testApp *tests.TestApp) socialPersonRequestSpec {
			owner := saveSocialTestUser(t, testApp, "owner2@example.com", "甲", "member")
			deleter := saveSocialTestUser(t, testApp, "deleter2@example.com", "乙", "member")
			publicPerson := saveSocialTestRecord(t, testApp, "persons", map[string]any{
				"last_name":  "公",
				"first_name": "开",
				"owner":      owner.Id,
				"visibility": visibilityPublic,
			})
			publicPersonID = publicPerson.Id

			return socialPersonRequestSpec{
				url:    "/api/social/persons/" + publicPerson.Id,
				token:  socialPersonTestAuthToken(t, deleter),
				status: http.StatusNoContent,
			}
		},
		func(t *testing.T, testApp *tests.TestApp, res *http.Response) {
			if _, err := testApp.FindRecordById("persons", publicPersonID); err == nil {
				t.Errorf("204 后记录应已被删除,但仍能查到 %s", publicPersonID)
			}
		})
}

// TestPersonViewRules 锁定详情接口语义:可见记录的详情带 id_card
// (includeSensitive=true);不可见的 private 记录 → 404(与不存在不可区分)。
func TestPersonViewRules(t *testing.T) {
	runSocialPersonRequest(t, "owner 详情带 id_card", http.MethodGet,
		func(t *testing.T, testApp *tests.TestApp) socialPersonRequestSpec {
			owner := saveSocialTestUser(t, testApp, "owner@example.com", "甲", "member")
			person := saveSocialTestRecord(t, testApp, "persons", map[string]any{
				"last_name":  "私",
				"first_name": "密",
				"id_card":    "110101199001011234",
				"owner":      owner.Id,
				"visibility": visibilityPrivate,
			})

			return socialPersonRequestSpec{
				url:    "/api/social/persons/" + person.Id,
				token:  socialPersonTestAuthToken(t, owner),
				status: http.StatusOK,
				content: []string{
					`"id_card":"110101199001011234"`,
					`"access":"own"`,
				},
			}
		}, nil)

	runSocialPersonRequest(t, "非 owner 查看 private 记录 → 404", http.MethodGet,
		func(t *testing.T, testApp *tests.TestApp) socialPersonRequestSpec {
			owner := saveSocialTestUser(t, testApp, "owner2@example.com", "甲", "member")
			other := saveSocialTestUser(t, testApp, "other2@example.com", "乙", "member")
			person := saveSocialTestRecord(t, testApp, "persons", map[string]any{
				"last_name":  "私",
				"first_name": "密",
				"owner":      owner.Id,
				"visibility": visibilityPrivate,
			})

			return socialPersonRequestSpec{
				url:     "/api/social/persons/" + person.Id,
				token:   socialPersonTestAuthToken(t, other),
				status:  http.StatusNotFound,
				content: []string{`"message"`},
			}
		}, nil)
}

// TestSuperuserCreatePerson 锁定超管创建语义:owner 留空,且空 owner 不触发
// owner 关系字段的校验错误(保存成功返回 200)。
func TestSuperuserCreatePerson(t *testing.T) {
	runSocialPersonRequest(t, "超管创建联系人:owner 为空且保存成功", http.MethodPost,
		func(t *testing.T, testApp *tests.TestApp) socialPersonRequestSpec {
			superuser := saveSocialPersonTestSuperuser(t, testApp)

			return socialPersonRequestSpec{
				url:     "/api/social/persons",
				token:   socialPersonTestAuthToken(t, superuser),
				body:    `{"last_name":"超","first_name":"管","visibility":"private"}`,
				status:  http.StatusOK,
				content: []string{`"last_name":"超"`, `"visibility":"private"`},
			}
		},
		func(t *testing.T, testApp *tests.TestApp, res *http.Response) {
			body := decodeSocialPersonBody(t, res)
			id := socialPersonBodyID(t, body)

			if owner, ok := body["owner"]; ok && owner != nil && owner != "" {
				t.Errorf("超管创建的联系人 owner 应为空,得到 %v", owner)
			}

			saved, err := testApp.FindRecordById("persons", id)
			if err != nil {
				t.Fatalf("重查超管新建联系人失败: %v", err)
			}
			if got := saved.GetString("owner"); got != "" {
				t.Errorf("超管创建的联系人落库 owner 应为空,得到 %q", got)
			}
		})
}

// TestPersonsListRequiresIdentity 锁定列表的登录前置:
//   - 未登录走路由 → 401(RequirePermission 挡一层);
//   - 即使路由中间件将来被漏挂,列表 handler 自己也必须 401,
//     不能把空 uid 当成超管而返回全量列表(失败即开放的隐患)。
func TestPersonsListRequiresIdentity(t *testing.T) {
	runSocialPersonRequest(t, "未登录访问列表 → 401", http.MethodGet,
		func(t *testing.T, testApp *tests.TestApp) socialPersonRequestSpec {
			owner := saveSocialTestUser(t, testApp, "owner@example.com", "甲", "member")
			saveSocialTestRecord(t, testApp, "persons", map[string]any{
				"last_name":  "公",
				"first_name": "开",
				"owner":      owner.Id,
				"visibility": visibilityPublic,
			})

			return socialPersonRequestSpec{
				url:     "/api/social/persons",
				status:  http.StatusUnauthorized,
				content: []string{`"message"`},
			}
		}, nil)

	// handler 级断言:列表里铺一条 private 记录,若 guard 缺失,直接调用会拿到 200 + 全量列表。
	t.Run("未登录直接调用列表 handler → 401", func(t *testing.T) {
		testApp := newSocialPersonTestApp(t)
		owner := saveSocialTestUser(t, testApp, "helper-owner@example.com", "甲", "member")
		saveSocialTestRecord(t, testApp, "persons", map[string]any{
			"last_name":  "私",
			"first_name": "密",
			"owner":      owner.Id,
			"visibility": visibilityPrivate,
		})

		requireSocialApiErrorStatus(t, callSocialPersonListDirect(testApp), http.StatusUnauthorized)
	})
}

// TestPersonDetailRequiresIdentity 锁定详情/更新/删除的登录前置(4b 同口径):
//   - 路由级:未登录访问详情 → 401(RequirePermission 挡一层);
//   - handler 级:即使中间件漏挂,三个入口也必须 401,
//     不能把空 uid 当成超管、用 private 记录探测记录是否存在。
func TestPersonDetailRequiresIdentity(t *testing.T) {
	runSocialPersonRequest(t, "未登录访问详情 → 401", http.MethodGet,
		func(t *testing.T, testApp *tests.TestApp) socialPersonRequestSpec {
			owner := saveSocialTestUser(t, testApp, "owner@example.com", "甲", "member")
			publicPerson := saveSocialTestRecord(t, testApp, "persons", map[string]any{
				"last_name":  "公",
				"first_name": "开",
				"owner":      owner.Id,
				"visibility": visibilityPublic,
			})

			return socialPersonRequestSpec{
				url:     "/api/social/persons/" + publicPerson.Id,
				status:  http.StatusUnauthorized,
				content: []string{`"message"`},
			}
		}, nil)

	t.Run("未登录直接调用详情/更新/删除 handler → 401", func(t *testing.T) {
		testApp := newSocialPersonTestApp(t)
		owner := saveSocialTestUser(t, testApp, "helper-owner@example.com", "甲", "member")
		person := saveSocialTestRecord(t, testApp, "persons", map[string]any{
			"last_name":  "私",
			"first_name": "密",
			"owner":      owner.Id,
			"visibility": visibilityPrivate,
		})

		cases := []struct {
			name    string
			method  string
			handler func(*application, *core.RequestEvent) error
		}{
			{"详情", http.MethodGet, (*application).socialPersonView},
			{"更新", http.MethodPatch, (*application).socialPersonUpdate},
			{"删除", http.MethodDelete, (*application).socialPersonDelete},
		}
		for _, tc := range cases {
			t.Run(tc.name, func(t *testing.T) {
				requireSocialApiErrorStatus(
					t,
					callSocialPersonHandlerDirect(testApp, tc.handler, tc.method, person.Id),
					http.StatusUnauthorized,
				)
			})
		}

		// 401 只应发生在权限判断阶段,不能产生任何写入/删除副作用。
		if _, err := testApp.FindRecordById("persons", person.Id); err != nil {
			t.Errorf("未登录调用后记录不应被删除: %v", err)
		}
	})
}

// TestPersonShareNotEditable 锁定 share 记录的写权限:
// 非 owner 对 share 记录 PATCH 业务字段 → 403,DELETE → 403,且记录保持不变。
func TestPersonShareNotEditable(t *testing.T) {
	var shareID string

	runSocialPersonRequest(t, "非 owner 修改 share 记录 → 403", http.MethodPatch,
		func(t *testing.T, testApp *tests.TestApp) socialPersonRequestSpec {
			owner := saveSocialTestUser(t, testApp, "owner@example.com", "甲", "member")
			editor := saveSocialTestUser(t, testApp, "editor@example.com", "乙", "member")
			sharePerson := saveSocialTestRecord(t, testApp, "persons", map[string]any{
				"last_name":  "共",
				"first_name": "享",
				"owner":      owner.Id,
				"visibility": visibilityShare,
			})
			shareID = sharePerson.Id

			return socialPersonRequestSpec{
				url:     "/api/social/persons/" + sharePerson.Id,
				token:   socialPersonTestAuthToken(t, editor),
				body:    `{"last_name":"越权改"}`,
				status:  http.StatusForbidden,
				content: []string{`"message"`},
			}
		},
		func(t *testing.T, testApp *tests.TestApp, res *http.Response) {
			saved, err := testApp.FindRecordById("persons", shareID)
			if err != nil {
				t.Fatalf("重查联系人失败: %v", err)
			}
			if got := saved.GetString("last_name"); got != "共" {
				t.Errorf("403 后 last_name 应保持 %q,得到 %q", "共", got)
			}
		})

	runSocialPersonRequest(t, "非 owner 删除 share 记录 → 403", http.MethodDelete,
		func(t *testing.T, testApp *tests.TestApp) socialPersonRequestSpec {
			owner := saveSocialTestUser(t, testApp, "owner2@example.com", "甲", "member")
			deleter := saveSocialTestUser(t, testApp, "deleter2@example.com", "乙", "member")
			sharePerson := saveSocialTestRecord(t, testApp, "persons", map[string]any{
				"last_name":  "共",
				"first_name": "享",
				"owner":      owner.Id,
				"visibility": visibilityShare,
			})
			shareID = sharePerson.Id

			return socialPersonRequestSpec{
				url:     "/api/social/persons/" + sharePerson.Id,
				token:   socialPersonTestAuthToken(t, deleter),
				status:  http.StatusForbidden,
				content: []string{`"message"`},
			}
		},
		func(t *testing.T, testApp *tests.TestApp, res *http.Response) {
			if _, err := testApp.FindRecordById("persons", shareID); err != nil {
				t.Errorf("403 后 share 记录不应被删除: %v", err)
			}
		})
}

// TestSuperuserListsAll 锁定超管列表语义:不加记录权限条件,能看到他人的 private 记录
// (persons 列表同时不得下发 id_card)。persons 与 organizations 两个列表一起断言。
func TestSuperuserListsAll(t *testing.T) {
	runSocialPersonRequest(t, "超管列表可见 private 联系人且不含 id_card", http.MethodGet,
		func(t *testing.T, testApp *tests.TestApp) socialPersonRequestSpec {
			superuser := saveSocialPersonTestSuperuser(t, testApp)
			owner := saveSocialTestUser(t, testApp, "owner@example.com", "甲", "member")
			privatePerson := saveSocialTestRecord(t, testApp, "persons", map[string]any{
				"last_name":  "私",
				"first_name": "密",
				"id_card":    "110101199001011234",
				"owner":      owner.Id,
				"visibility": visibilityPrivate,
			})

			return socialPersonRequestSpec{
				url:    "/api/social/persons",
				token:  socialPersonTestAuthToken(t, superuser),
				status: http.StatusOK,
				content: []string{
					`"items":[`,
					`"id":"` + privatePerson.Id + `"`,
					`"access":"own"`,
				},
				notContent: []string{`"id_card"`},
			}
		}, nil)

	runSocialOrgRequest(t, "超管列表可见 private 组织", http.MethodGet,
		func(t *testing.T, testApp *tests.TestApp) socialOrgRequestSpec {
			superuser := saveSocialOrgTestSuperuser(t, testApp)
			owner := saveSocialTestUser(t, testApp, "org-owner@example.com", "甲", "member")
			privateOrg := saveSocialTestRecord(t, testApp, "organizations", map[string]any{
				"name":       "私密公司",
				"owner":      owner.Id,
				"visibility": visibilityPrivate,
			})

			return socialOrgRequestSpec{
				url:     "/api/social/organizations",
				token:   socialOrgTestAuthToken(t, superuser),
				status:  http.StatusOK,
				content: []string{`"items":[`, `"id":"` + privateOrg.Id + `"`, `"access":"own"`},
			}
		}, nil)
}

// TestPublicDetailVisibleToOthers 锁定 public 记录的详情可读性:
// 非 owner 查看他人 public 联系人详情 → 200,access=public 且下发解密后的 id_card
// (详情用 includeSensitive=true)。
func TestPublicDetailVisibleToOthers(t *testing.T) {
	runSocialPersonRequest(t, "非 owner 查看 public 详情 → 200", http.MethodGet,
		func(t *testing.T, testApp *tests.TestApp) socialPersonRequestSpec {
			owner := saveSocialTestUser(t, testApp, "owner@example.com", "甲", "member")
			viewer := saveSocialTestUser(t, testApp, "viewer@example.com", "乙", "member")
			publicPerson := saveSocialTestRecord(t, testApp, "persons", map[string]any{
				"last_name":  "公",
				"first_name": "开",
				"id_card":    "110101199001011234",
				"owner":      owner.Id,
				"visibility": visibilityPublic,
			})

			return socialPersonRequestSpec{
				url:    "/api/social/persons/" + publicPerson.Id,
				token:  socialPersonTestAuthToken(t, viewer),
				status: http.StatusOK,
				content: []string{
					`"id_card":"110101199001011234"`,
					`"access":"public"`,
				},
			}
		}, nil)
}
