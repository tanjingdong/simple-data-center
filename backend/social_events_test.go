package main

import (
	"encoding/json"
	"errors"
	"net/http"
	"net/http/httptest"
	"net/url"
	"strings"
	"testing"

	"github.com/pocketbase/pocketbase/core"
	"github.com/pocketbase/pocketbase/tests"
	"github.com/pocketbase/pocketbase/tools/router"

	"github.com/s-petr/longhabit/authz"
)

// ---- 测试脚手架 ----
//
// 与 social_persons_test.go / social_orgs_test.go 同一模式:每个场景独占一个测试应用,
// 因为 ApiScenario 每次都会调用 apis.NewRouter(app) 重复绑定 mux 路由,
// 复用同一个 app 会让第二个场景 panic;数据在 BeforeTestFunc 里造
// (此时才拿得到本次的 app),造完再把 URL/Header/请求体/期望值写回 scenario。
// 清理交给 newSocialTestApp 的 t.Cleanup,故关掉 ApiScenario 的内建清理。

// registerSocialEventTestPermissions 把 social 读写权限注册给内建 member 角色。
// authz 的注册表是进程级全局状态,RegisterRolePermissions 对同一权限幂等,
// 因此可以在每个用例里直接调用,不需要 TestMain 或 init。
func registerSocialEventTestPermissions() {
	authz.RegisterRolePermissions("member", "social.read", "social.write")
}

// newSocialEventTestApp 复用 Task 3 的 social 测试应用
// (users/persons/organizations/events),并补上 member 的 social 权限。
func newSocialEventTestApp(t *testing.T) *tests.TestApp {
	t.Helper()

	testApp := newSocialTestApp(t)
	registerSocialEventTestPermissions()
	return testApp
}

// socialEventTestAuthToken 生成测试用户的 auth token,用作 Authorization 头。
func socialEventTestAuthToken(t *testing.T, user *core.Record) string {
	t.Helper()

	token, err := user.NewAuthToken()
	if err != nil {
		t.Fatalf("生成测试用户 %s 的 token 失败: %v", user.Id, err)
	}
	return token
}

// saveSocialEventTestSuperuser 创建并保存一个 superuser,用于验证超管绕过记录权限。
func saveSocialEventTestSuperuser(t *testing.T, testApp *tests.TestApp) *core.Record {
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

// socialEventRequestSpec 是单个场景的请求参数:URL 里的记录 id、Authorization 头、
// 请求体与期望值都要等数据落库、拿到 id 之后才能确定,所以由 setup 返回。
type socialEventRequestSpec struct {
	url        string
	token      string
	body       string
	status     int
	content    []string
	notContent []string
}

// runSocialEventRequest 在全新的测试应用上执行一个 events 路由场景。
func runSocialEventRequest(
	t *testing.T,
	name, method string,
	setup func(t *testing.T, testApp *tests.TestApp) socialEventRequestSpec,
	after func(t *testing.T, testApp *tests.TestApp, res *http.Response),
) {
	t.Helper()

	scenario := &tests.ApiScenario{
		Name:                  name,
		Method:                method,
		DisableTestAppCleanup: true,
		TestAppFactory: func(tb testing.TB) *tests.TestApp {
			return newSocialEventTestApp(tb.(*testing.T))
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

		socialTestApplication(app).setupSocialEventRoutes(se)
	}

	scenario.Test(t)
}

// decodeSocialEventBody 把响应体解析成 map;解析失败即 Fatal。
func decodeSocialEventBody(t *testing.T, res *http.Response) map[string]any {
	t.Helper()

	defer res.Body.Close()

	var body map[string]any
	if err := json.NewDecoder(res.Body).Decode(&body); err != nil {
		t.Fatalf("解析响应体失败: %v", err)
	}
	return body
}

// socialEventBodyID 取响应体里的记录 id(单条详情/创建响应)。
func socialEventBodyID(t *testing.T, body map[string]any) string {
	t.Helper()

	id, ok := body["id"].(string)
	if !ok || id == "" {
		t.Fatalf("响应体缺少记录 id: %v", body)
	}
	return id
}

// socialEventListIDs 取分页响应 items 里各记录的 id,保持响应顺序。
func socialEventListIDs(t *testing.T, body map[string]any) []string {
	t.Helper()

	rawItems, ok := body["items"].([]any)
	if !ok {
		t.Fatalf("响应体缺少 items 数组: %v", body)
	}
	ids := make([]string, 0, len(rawItems))
	for _, raw := range rawItems {
		item, ok := raw.(map[string]any)
		if !ok {
			t.Fatalf("items 项不是对象: %v", raw)
		}
		id, _ := item["id"].(string)
		ids = append(ids, id)
	}
	return ids
}

// socialEventBodyNumber 取响应体里的数字字段(JSON 解码为 float64)。
func socialEventBodyNumber(t *testing.T, body map[string]any, key string) float64 {
	t.Helper()

	value, ok := body[key].(float64)
	if !ok {
		t.Fatalf("响应体缺少数字字段 %q: %v", key, body)
	}
	return value
}

// socialEventMention 返回事件 summary 里对 person/org 的提及标记,
// 与前端写入格式一致:[[p:<id>|显示名]] / [[o:<id>|名称]]。
func socialEventMention(kind, id, label string) string {
	return "[[" + kind + ":" + id + "|" + label + "]]"
}

// saveSocialEvent 保存一条事件测试记录,并为未指定的字段补默认值:
// happen_at(必填日期)、type(默认 meeting)。
func saveSocialEvent(t *testing.T, app *tests.TestApp, data map[string]any) *core.Record {
	t.Helper()

	if _, ok := data["happen_at"]; !ok {
		data["happen_at"] = "2026-01-15 10:00:00.000Z"
	}
	if _, ok := data["type"]; !ok {
		data["type"] = "meeting"
	}
	if _, ok := data["importance"]; !ok {
		data["importance"] = 2
	}
	return saveSocialTestRecord(t, app, "events", data)
}

// findSavedSocialEvent 重查 events 记录,失败即 Fatal。
func findSavedSocialEvent(t *testing.T, testApp *tests.TestApp, id string) *core.Record {
	t.Helper()

	saved, err := testApp.FindRecordById("events", id)
	if err != nil {
		t.Fatalf("重查事件记录 %s 失败: %v", id, err)
	}
	return saved
}

// newSocialEventDirectRequest 构造一个带 URL 的 RequestEvent,但不带任何鉴权信息,
// 用于绕过 RequirePermission 中间件直接调用 handler,验证 handler 自身的登录兜底。
func newSocialEventDirectRequest(testApp *tests.TestApp, target string) *core.RequestEvent {
	request := httptest.NewRequest(http.MethodGet, target, nil)

	return &core.RequestEvent{
		App: testApp,
		Event: router.Event{
			Request:  request,
			Response: httptest.NewRecorder(),
		},
	}
}

// callSocialEventListDirect 直接调用事件列表 handler(跳过路由中间件)。
func callSocialEventListDirect(testApp *tests.TestApp) error {
	re := newSocialEventDirectRequest(testApp, "/api/social/events")
	return socialTestApplication(testApp).socialEventList(re)
}

// callSocialEventSearchDirect 直接调用事件搜索 handler(跳过路由中间件)。
func callSocialEventSearchDirect(testApp *tests.TestApp) error {
	re := newSocialEventDirectRequest(
		testApp,
		"/api/social/events/search?q="+url.QueryEscape("会议"),
	)
	return socialTestApplication(testApp).socialEventSearch(re)
}

// ---- 用例 ----

// TestEventsPersonFilterScope 锁定 person 过滤的可见范围:
//   - 非 owner 按 person 过滤只看到 public 事件(private 不可见);
//   - 不提及该 person 的 share 事件不能因为可见性条件而"穿透"过滤条件
//     (visibility 条件必须整体加括号与 summary 条件用 && 连接);
//   - owner 自己可见 private + public 两条;
//   - 列表响应带分页字段,并批量回填 ownerName(R5)。
func TestEventsPersonFilterScope(t *testing.T) {
	var publicID string
	runSocialEventRequest(t, "非 owner 按 person 过滤只见 public 事件", http.MethodGet,
		func(t *testing.T, testApp *tests.TestApp) socialEventRequestSpec {
			owner := saveSocialTestUser(t, testApp, "owner@example.com", "甲", "member")
			viewer := saveSocialTestUser(t, testApp, "viewer@example.com", "乙", "member")
			person := saveSocialTestRecord(t, testApp, "persons", map[string]any{
				"last_name":  "张",
				"first_name": "三",
				"owner":      owner.Id,
				"visibility": visibilityPrivate,
			})
			mention := socialEventMention("p", person.Id, "张三")

			privateEvent := saveSocialEvent(t, testApp, map[string]any{
				"summary":    mention + " 私密会面",
				"owner":      owner.Id,
				"visibility": visibilityPrivate,
			})
			publicEvent := saveSocialEvent(t, testApp, map[string]any{
				"summary":    mention + " 公开发布",
				"owner":      owner.Id,
				"visibility": visibilityPublic,
			})
			// 不提及 person 的 share 事件:用于锁定括号优先级。
			// 若 visibility 条件没加括号,|| visibility='share' 会让它在 person 过滤下泄漏。
			unrelatedShare := saveSocialEvent(t, testApp, map[string]any{
				"summary":    "与本次过滤无关的分享事件",
				"owner":      owner.Id,
				"visibility": visibilityShare,
			})
			publicID = publicEvent.Id

			return socialEventRequestSpec{
				url:    "/api/social/events?person=" + person.Id,
				token:  socialEventTestAuthToken(t, viewer),
				status: http.StatusOK,
				content: []string{
					`"items":[`,
					`"id":"` + publicEvent.Id + `"`,
					`"access":"public"`,
					// R5:ownerName 必须由 ownerNames 批量解析后回填。
					`"ownerName":"甲"`,
					// 分页字段:默认 page=1、perPage=50。
					`"page":1`,
					`"perPage":50`,
					`"totalItems":1`,
					`"totalPages":1`,
				},
				notContent: []string{
					`"id":"` + privateEvent.Id + `"`,
					`"id":"` + unrelatedShare.Id + `"`,
				},
			}
		},
		func(t *testing.T, testApp *tests.TestApp, res *http.Response) {
			body := decodeSocialEventBody(t, res)
			ids := socialEventListIDs(t, body)
			if len(ids) != 1 || ids[0] != publicID {
				t.Errorf("person 过滤应只返回公开事件 %s,得到 %v", publicID, ids)
			}
			if got := socialEventBodyNumber(t, body, "totalItems"); got != 1 {
				t.Errorf("totalItems 应为 1,得到 %v", got)
			}
			if got := socialEventBodyNumber(t, body, "totalPages"); got != 1 {
				t.Errorf("totalPages 应为 1,得到 %v", got)
			}
		})

	runSocialEventRequest(t, "owner 按 person 过滤可见 private 与 public 事件", http.MethodGet,
		func(t *testing.T, testApp *tests.TestApp) socialEventRequestSpec {
			owner := saveSocialTestUser(t, testApp, "owner2@example.com", "甲", "member")
			person := saveSocialTestRecord(t, testApp, "persons", map[string]any{
				"last_name":  "李",
				"first_name": "四",
				"owner":      owner.Id,
				"visibility": visibilityPrivate,
			})
			mention := socialEventMention("p", person.Id, "李四")

			privateEvent := saveSocialEvent(t, testApp, map[string]any{
				"summary":    mention + " 私密会面",
				"owner":      owner.Id,
				"visibility": visibilityPrivate,
			})
			publicEvent := saveSocialEvent(t, testApp, map[string]any{
				"summary":    mention + " 公开发布",
				"owner":      owner.Id,
				"visibility": visibilityPublic,
			})
			unrelatedShare := saveSocialEvent(t, testApp, map[string]any{
				"summary":    "与本次过滤无关的分享事件",
				"owner":      owner.Id,
				"visibility": visibilityShare,
			})

			return socialEventRequestSpec{
				url:    "/api/social/events?person=" + person.Id,
				token:  socialEventTestAuthToken(t, owner),
				status: http.StatusOK,
				content: []string{
					`"id":"` + privateEvent.Id + `"`,
					`"id":"` + publicEvent.Id + `"`,
					`"access":"own"`,
					`"totalItems":2`,
				},
				notContent: []string{`"id":"` + unrelatedShare.Id + `"`},
			}
		}, nil)

	runSocialEventRequest(t, "superuser 按 person 过滤不受 visibility 限制", http.MethodGet,
		func(t *testing.T, testApp *tests.TestApp) socialEventRequestSpec {
			superuser := saveSocialEventTestSuperuser(t, testApp)
			person := saveSocialTestRecord(t, testApp, "persons", map[string]any{
				"last_name":  "王",
				"first_name": "五",
				"visibility": visibilityPrivate,
			})
			mention := socialEventMention("p", person.Id, "王五")

			privateEvent := saveSocialEvent(t, testApp, map[string]any{
				"summary":    mention + " 私密会面",
				"visibility": visibilityPrivate,
			})
			shareEvent := saveSocialEvent(t, testApp, map[string]any{
				"summary":    mention + " 共享纪要",
				"visibility": visibilityShare,
			})
			publicEvent := saveSocialEvent(t, testApp, map[string]any{
				"summary":    mention + " 公开发布",
				"visibility": visibilityPublic,
			})

			return socialEventRequestSpec{
				url:    "/api/social/events?person=" + person.Id,
				token:  socialEventTestAuthToken(t, superuser),
				status: http.StatusOK,
				content: []string{
					`"id":"` + privateEvent.Id + `"`,
					`"id":"` + shareEvent.Id + `"`,
					`"id":"` + publicEvent.Id + `"`,
					`"totalItems":3`,
				},
			}
		}, nil)

	runSocialEventRequest(t, "person 与 type 同时使用 → 400", http.MethodGet,
		func(t *testing.T, testApp *tests.TestApp) socialEventRequestSpec {
			viewer := saveSocialTestUser(t, testApp, "viewer2@example.com", "乙", "member")

			return socialEventRequestSpec{
				url:     "/api/social/events?person=personid123456&type=employment",
				token:   socialEventTestAuthToken(t, viewer),
				status:  http.StatusBadRequest,
				content: []string{`"message"`},
			}
		}, nil)
}

// TestEventsSearchScope 锁定搜索可见范围:非 owner 搜索命中 private 事件时不返回它,
// 但可见的 public/share 命中事件要返回。
func TestEventsSearchScope(t *testing.T) {
	var publicID, shareID string
	runSocialEventRequest(t, "非 owner 搜索不返回 private 事件", http.MethodGet,
		func(t *testing.T, testApp *tests.TestApp) socialEventRequestSpec {
			owner := saveSocialTestUser(t, testApp, "owner@example.com", "甲", "member")
			viewer := saveSocialTestUser(t, testApp, "viewer@example.com", "乙", "member")

			privateEvent := saveSocialEvent(t, testApp, map[string]any{
				"summary":    "机密项目 私密会议",
				"owner":      owner.Id,
				"visibility": visibilityPrivate,
			})
			publicEvent := saveSocialEvent(t, testApp, map[string]any{
				"summary":    "机密项目 公开发布",
				"owner":      owner.Id,
				"visibility": visibilityPublic,
			})
			shareEvent := saveSocialEvent(t, testApp, map[string]any{
				"summary":    "机密项目 分享纪要",
				"owner":      owner.Id,
				"visibility": visibilityShare,
			})
			// 不命中的公开事件,验证 q 条件真的生效。
			otherEvent := saveSocialEvent(t, testApp, map[string]any{
				"summary":    "无关的公开活动",
				"owner":      owner.Id,
				"visibility": visibilityPublic,
			})
			publicID, shareID = publicEvent.Id, shareEvent.Id

			return socialEventRequestSpec{
				url:    "/api/social/events/search?q=" + url.QueryEscape("机密项目"),
				token:  socialEventTestAuthToken(t, viewer),
				status: http.StatusOK,
				content: []string{
					`"id":"` + publicEvent.Id + `"`,
					`"id":"` + shareEvent.Id + `"`,
					`"totalItems":2`,
					`"totalPages":1`,
				},
				notContent: []string{
					`"id":"` + privateEvent.Id + `"`,
					`"id":"` + otherEvent.Id + `"`,
				},
			}
		},
		func(t *testing.T, testApp *tests.TestApp, res *http.Response) {
			body := decodeSocialEventBody(t, res)
			ids := socialEventListIDs(t, body)
			if len(ids) != 2 {
				t.Fatalf("搜索应返回 2 条可见事件,得到 %v", ids)
			}
			want := map[string]bool{publicID: true, shareID: true}
			for _, id := range ids {
				if !want[id] {
					t.Errorf("搜索返回了非预期事件 %s,应只有 %v", id, want)
				}
			}
		})
}

// TestEmploymentEventsScope 锁定 type=employment 过滤(R9):
//   - 库里 events.type 的真实值是「任职」(socialEmploymentType),不是 "employment";
//     ?type=employment 只是查询别名,必须映射后过滤,否则真实数据会查空;
//   - 结果只含当前用户可见的任职事件;
//   - 其它 type 取值仍按字面过滤。
func TestEmploymentEventsScope(t *testing.T) {
	var publicID, shareID string
	runSocialEventRequest(t, "type=employment 映射到「任职」且只返回可见事件", http.MethodGet,
		func(t *testing.T, testApp *tests.TestApp) socialEventRequestSpec {
			owner := saveSocialTestUser(t, testApp, "owner@example.com", "甲", "member")
			viewer := saveSocialTestUser(t, testApp, "viewer@example.com", "乙", "member")

			privateEmployment := saveSocialEvent(t, testApp, map[string]any{
				"summary":    "张三 入职 私密公司",
				"type":       socialEmploymentType,
				"owner":      owner.Id,
				"visibility": visibilityPrivate,
			})
			publicEmployment := saveSocialEvent(t, testApp, map[string]any{
				"summary":    "张三 入职 公开公司",
				"type":       socialEmploymentType,
				"owner":      owner.Id,
				"visibility": visibilityPublic,
			})
			shareEmployment := saveSocialEvent(t, testApp, map[string]any{
				"summary":    "张三 入职 共享公司",
				"type":       socialEmploymentType,
				"owner":      owner.Id,
				"visibility": visibilityShare,
			})
			publicMeeting := saveSocialEvent(t, testApp, map[string]any{
				"summary":    "公开会议",
				"type":       "meeting",
				"owner":      owner.Id,
				"visibility": visibilityPublic,
			})
			publicID, shareID = publicEmployment.Id, shareEmployment.Id

			return socialEventRequestSpec{
				url:    "/api/social/events?type=employment",
				token:  socialEventTestAuthToken(t, viewer),
				status: http.StatusOK,
				content: []string{
					`"id":"` + publicEmployment.Id + `"`,
					`"id":"` + shareEmployment.Id + `"`,
					// 返回的 type 字段是库里真实值「任职」。
					`"type":"` + socialEmploymentType + `"`,
					`"totalItems":2`,
				},
				notContent: []string{
					`"id":"` + privateEmployment.Id + `"`,
					`"id":"` + publicMeeting.Id + `"`,
				},
			}
		},
		func(t *testing.T, testApp *tests.TestApp, res *http.Response) {
			body := decodeSocialEventBody(t, res)
			ids := socialEventListIDs(t, body)
			if len(ids) != 2 {
				t.Fatalf("type=employment 应返回 2 条可见任职事件,得到 %v", ids)
			}
			want := map[string]bool{publicID: true, shareID: true}
			for _, id := range ids {
				if !want[id] {
					t.Errorf("type=employment 返回了非预期事件 %s,应只有 %v", id, want)
				}
			}
		})

	runSocialEventRequest(t, "非 employment 的 type 仍按字面过滤", http.MethodGet,
		func(t *testing.T, testApp *tests.TestApp) socialEventRequestSpec {
			owner := saveSocialTestUser(t, testApp, "owner2@example.com", "甲", "member")
			viewer := saveSocialTestUser(t, testApp, "viewer2@example.com", "乙", "member")

			employment := saveSocialEvent(t, testApp, map[string]any{
				"summary":    "张三 入职 公开公司",
				"type":       socialEmploymentType,
				"owner":      owner.Id,
				"visibility": visibilityPublic,
			})
			meeting := saveSocialEvent(t, testApp, map[string]any{
				"summary":    "公开会议",
				"type":       "meeting",
				"owner":      owner.Id,
				"visibility": visibilityPublic,
			})

			return socialEventRequestSpec{
				url:    "/api/social/events?type=meeting",
				token:  socialEventTestAuthToken(t, viewer),
				status: http.StatusOK,
				content: []string{
					`"id":"` + meeting.Id + `"`,
					`"type":"meeting"`,
					`"totalItems":1`,
				},
				notContent: []string{`"id":"` + employment.Id + `"`},
			}
		}, nil)
}

// TestEventCRUDPermissions 锁定事件写操作权限:
//   - 不可见(private 且非 owner)→ 404,记录不变;
//   - 可见但不可编辑(share)→ 403,记录不变;
//   - public 记录可被非 owner 修改/删除,owner 保持不变;
//   - 更新时提交空 visibility 视为未提交(R7),不触发越权判断、也不落库空值。
func TestEventCRUDPermissions(t *testing.T) {
	var privateID string
	runSocialEventRequest(t, "非 owner 修改 private 事件 → 404", http.MethodPatch,
		func(t *testing.T, testApp *tests.TestApp) socialEventRequestSpec {
			owner := saveSocialTestUser(t, testApp, "owner@example.com", "甲", "member")
			editor := saveSocialTestUser(t, testApp, "editor@example.com", "乙", "member")
			privateEvent := saveSocialEvent(t, testApp, map[string]any{
				"summary":    "私密事件",
				"owner":      owner.Id,
				"visibility": visibilityPrivate,
			})
			privateID = privateEvent.Id

			return socialEventRequestSpec{
				url:     "/api/social/events/" + privateEvent.Id,
				token:   socialEventTestAuthToken(t, editor),
				body:    `{"summary":"越权修改"}`,
				status:  http.StatusNotFound,
				content: []string{`"message"`},
			}
		},
		func(t *testing.T, testApp *tests.TestApp, res *http.Response) {
			if got := findSavedSocialEvent(t, testApp, privateID).GetString("summary"); got != "私密事件" {
				t.Errorf("404 后 summary 不应改变,得到 %q", got)
			}
		})

	var privateDeleteID string
	runSocialEventRequest(t, "非 owner 删除 private 事件 → 404", http.MethodDelete,
		func(t *testing.T, testApp *tests.TestApp) socialEventRequestSpec {
			owner := saveSocialTestUser(t, testApp, "owner2@example.com", "甲", "member")
			deleter := saveSocialTestUser(t, testApp, "deleter@example.com", "乙", "member")
			privateEvent := saveSocialEvent(t, testApp, map[string]any{
				"summary":    "私密事件",
				"owner":      owner.Id,
				"visibility": visibilityPrivate,
			})
			privateDeleteID = privateEvent.Id

			return socialEventRequestSpec{
				url:     "/api/social/events/" + privateEvent.Id,
				token:   socialEventTestAuthToken(t, deleter),
				status:  http.StatusNotFound,
				content: []string{`"message"`},
			}
		},
		func(t *testing.T, testApp *tests.TestApp, res *http.Response) {
			if _, err := testApp.FindRecordById("events", privateDeleteID); err != nil {
				t.Errorf("404 后记录不应被删除: %v", err)
			}
		})

	var shareID string
	runSocialEventRequest(t, "非 owner 修改 share 事件 → 403", http.MethodPatch,
		func(t *testing.T, testApp *tests.TestApp) socialEventRequestSpec {
			owner := saveSocialTestUser(t, testApp, "owner3@example.com", "甲", "member")
			editor := saveSocialTestUser(t, testApp, "editor2@example.com", "乙", "member")
			shareEvent := saveSocialEvent(t, testApp, map[string]any{
				"summary":    "共享事件",
				"owner":      owner.Id,
				"visibility": visibilityShare,
			})
			shareID = shareEvent.Id

			return socialEventRequestSpec{
				url:     "/api/social/events/" + shareEvent.Id,
				token:   socialEventTestAuthToken(t, editor),
				body:    `{"summary":"越权修改"}`,
				status:  http.StatusForbidden,
				content: []string{`"message"`},
			}
		},
		func(t *testing.T, testApp *tests.TestApp, res *http.Response) {
			if got := findSavedSocialEvent(t, testApp, shareID).GetString("summary"); got != "共享事件" {
				t.Errorf("403 后 summary 不应改变,得到 %q", got)
			}
		})

	var publicID, publicOwnerID string
	runSocialEventRequest(t, "非 owner 可修改 public 事件且 owner 保持不变", http.MethodPatch,
		func(t *testing.T, testApp *tests.TestApp) socialEventRequestSpec {
			owner := saveSocialTestUser(t, testApp, "owner4@example.com", "甲", "member")
			editor := saveSocialTestUser(t, testApp, "editor3@example.com", "乙", "member")
			publicEvent := saveSocialEvent(t, testApp, map[string]any{
				"summary":    "公开事件",
				"owner":      owner.Id,
				"visibility": visibilityPublic,
			})
			publicID, publicOwnerID = publicEvent.Id, owner.Id

			return socialEventRequestSpec{
				url:   "/api/social/events/" + publicEvent.Id,
				token: socialEventTestAuthToken(t, editor),
				// 空 visibility 视为未提交(R7);owner 一律忽略。
				body:   `{"summary":"公开事件改后","visibility":"","owner":"` + editor.Id + `"}`,
				status: http.StatusOK,
				content: []string{
					`"summary":"公开事件改后"`,
					`"visibility":"public"`,
					`"owner":"` + owner.Id + `"`,
					`"access":"public"`,
				},
				notContent: []string{`"owner":"` + editor.Id + `"`},
			}
		},
		func(t *testing.T, testApp *tests.TestApp, res *http.Response) {
			saved := findSavedSocialEvent(t, testApp, publicID)
			if got := saved.GetString("summary"); got != "公开事件改后" {
				t.Errorf("summary 应已更新,得到 %q", got)
			}
			if got := saved.GetString("owner"); got != publicOwnerID {
				t.Errorf("owner 必须保持原值 %q,得到 %q", publicOwnerID, got)
			}
			if got := saved.GetString("visibility"); got != visibilityPublic {
				t.Errorf("空 visibility 不应落库,应保持 %q,得到 %q", visibilityPublic, got)
			}
		})

	var publicDeleteID string
	runSocialEventRequest(t, "非 owner 删除 public 事件 → 204", http.MethodDelete,
		func(t *testing.T, testApp *tests.TestApp) socialEventRequestSpec {
			owner := saveSocialTestUser(t, testApp, "owner5@example.com", "甲", "member")
			deleter := saveSocialTestUser(t, testApp, "deleter2@example.com", "乙", "member")
			publicEvent := saveSocialEvent(t, testApp, map[string]any{
				"summary":    "公开事件",
				"owner":      owner.Id,
				"visibility": visibilityPublic,
			})
			publicDeleteID = publicEvent.Id

			return socialEventRequestSpec{
				url:    "/api/social/events/" + publicEvent.Id,
				token:  socialEventTestAuthToken(t, deleter),
				status: http.StatusNoContent,
			}
		},
		func(t *testing.T, testApp *tests.TestApp, res *http.Response) {
			if _, err := testApp.FindRecordById("events", publicDeleteID); err == nil {
				t.Errorf("204 后记录应已被删除,但仍能查到 %s", publicDeleteID)
			}
		})
}

// TestEventCreateDefaults 锁定创建语义:
//   - owner 取当前登录用户(忽略请求体里的 owner);
//   - visibility 必须显式提交(空串/缺失由 TestEventCreateRequiresVisibility 覆盖 400);
//   - 返回序列化后的记录(access=own)。
func TestEventCreateDefaults(t *testing.T) {
	var creatorID string
	runSocialEventRequest(t, "创建事件:owner 取当前用户、显式 private 落库", http.MethodPost,
		func(t *testing.T, testApp *tests.TestApp) socialEventRequestSpec {
			creator := saveSocialTestUser(t, testApp, "creator@example.com", "甲", "member")
			other := saveSocialTestUser(t, testApp, "other@example.com", "乙", "member")
			creatorID = creator.Id

			return socialEventRequestSpec{
				url:   "/api/social/events",
				token: socialEventTestAuthToken(t, creator),
				body: `{"happen_at":"2026-03-01 09:00:00.000Z","type":"meeting","importance":2,` +
					`"summary":"创建测试","visibility":"private","owner":"` + other.Id + `"}`,
				status: http.StatusOK,
				content: []string{
					`"summary":"创建测试"`,
					`"owner":"` + creator.Id + `"`,
					`"visibility":"private"`,
					`"access":"own"`,
				},
				notContent: []string{`"owner":"` + other.Id + `"`},
			}
		},
		func(t *testing.T, testApp *tests.TestApp, res *http.Response) {
			body := decodeSocialEventBody(t, res)
			id := socialEventBodyID(t, body)
			saved := findSavedSocialEvent(t, testApp, id)

			if got := saved.GetString("owner"); got != creatorID {
				t.Errorf("落库 owner 应为当前用户 %q,得到 %q", creatorID, got)
			}
			if got := saved.GetString("visibility"); got != visibilityPrivate {
				t.Errorf("空 visibility 应默认 %q,得到 %q", visibilityPrivate, got)
			}
			if got := saved.GetString("summary"); got != "创建测试" {
				t.Errorf("summary 应为 %q,得到 %q", "创建测试", got)
			}
		})
}

// TestEventCreateRequiresVisibility 锁定「可见性必须显式声明」:
// 缺字段或空串都不再隐式补 private,一律 400,避免客户端漏传时静默写出私有数据。
func TestEventCreateRequiresVisibility(t *testing.T) {
	runSocialEventRequest(t, "创建事件:缺少 visibility → 400", http.MethodPost,
		func(t *testing.T, testApp *tests.TestApp) socialEventRequestSpec {
			user := saveSocialTestUser(t, testApp, "creator@example.com", "甲", "member")
			return socialEventRequestSpec{
				url:    "/api/social/events",
				token:  socialEventTestAuthToken(t, user),
				body:    `{"happen_at":"2026-03-01 09:00:00.000Z","importance":2,"summary":"创建测试"}`,
				status:  http.StatusBadRequest,
				content: []string{`"message"`},
			}
		}, nil)
}

// TestEventImportanceAndTagsRoundTrip 锁定新字段往返:
// importance/tags 原样落库并回显,summary 不再要求含参与方 token。
func TestEventImportanceAndTagsRoundTrip(t *testing.T) {
	runSocialEventRequest(t, "创建事件:标签与等级往返,且允许不含提及", http.MethodPost,
		func(t *testing.T, testApp *tests.TestApp) socialEventRequestSpec {
			user := saveSocialTestUser(t, testApp, "creator@example.com", "甲", "member")
			return socialEventRequestSpec{
				url:   "/api/social/events",
				token: socialEventTestAuthToken(t, user),
				body: `{"happen_at":"2026-03-01 09:00:00.000Z","importance":4,` +
					`"tags":["党建","表彰"],"summary":"部门完成年度考核","visibility":"public"}`,
				status:  http.StatusOK,
				content: []string{`"importance":4`, `"党建"`, `"表彰"`, `"visibility":"public"`},
			}
		}, func(t *testing.T, testApp *tests.TestApp, res *http.Response) {
			body := decodeSocialEventBody(t, res)
			saved := findSavedSocialEvent(t, testApp, socialEventBodyID(t, body))
			if got := saved.GetFloat("importance"); got != 4 {
				t.Errorf("importance 应为 4,得到 %v", got)
			}
			if got := saved.GetStringSlice("tags"); len(got) != 2 || got[0] != "党建" {
				t.Errorf("tags 应为 [党建 表彰],得到 %v", got)
			}
		})
}

// TestEventImportanceZeroRejected 锁定「不允许空」:number 字段 required + min 挡 0。
func TestEventImportanceZeroRejected(t *testing.T) {
	runSocialEventRequest(t, "创建事件:importance=0 → 400", http.MethodPost,
		func(t *testing.T, testApp *tests.TestApp) socialEventRequestSpec {
			user := saveSocialTestUser(t, testApp, "creator@example.com", "甲", "member")
			return socialEventRequestSpec{
				url:    "/api/social/events",
				token:  socialEventTestAuthToken(t, user),
				body:    `{"happen_at":"2026-03-01 09:00:00.000Z","importance":0,"summary":"测试","visibility":"private"}`,
				status:  http.StatusBadRequest,
				content: []string{`"message"`},
			}
		}, nil)
}

// TestEventUpdatedByAudit 锁定创建时的审计字段:updated_by 恒为当前用户,
// 请求体里的 updated_by 被忽略(与 owner 同口径)。
func TestEventUpdatedByAudit(t *testing.T) {
	runSocialEventRequest(t, "创建:updated_by 为当前用户,伪造被忽略", http.MethodPost,
		func(t *testing.T, testApp *tests.TestApp) socialEventRequestSpec {
			creator := saveSocialTestUser(t, testApp, "a@example.com", "甲", "member")
			other := saveSocialTestUser(t, testApp, "b@example.com", "乙", "member")
			return socialEventRequestSpec{
				url:   "/api/social/events",
				token: socialEventTestAuthToken(t, creator),
				body: `{"happen_at":"2026-03-01 09:00:00.000Z","importance":2,"summary":"x",` +
					`"visibility":"public","updated_by":"` + other.Id + `"}`,
				status:  http.StatusOK,
				content: []string{`"updated_by":"` + creator.Id + `"`, `"updatedByName":"甲"`},
			}
		}, nil)
}

// TestEventUpdatedByAuditOnUpdate 锁定协作编辑:非 owner 改 public 事件后,
// updated_by 切换为编辑者;owner 保持不变。
func TestEventUpdatedByAuditOnUpdate(t *testing.T) {
	var eventID string
	var editorID string
	runSocialEventRequest(t, "更新:updated_by 切换为编辑者", http.MethodPatch,
		func(t *testing.T, testApp *tests.TestApp) socialEventRequestSpec {
			creator := saveSocialTestUser(t, testApp, "a@example.com", "甲", "member")
			editor := saveSocialTestUser(t, testApp, "b@example.com", "乙", "member")
			editorID = editor.Id
			event := saveSocialEvent(t, testApp, map[string]any{
				"summary": "原始", "visibility": visibilityPublic, "owner": creator.Id,
			})
			eventID = event.Id
			return socialEventRequestSpec{
				url:     "/api/social/events/" + event.Id,
				token:   socialEventTestAuthToken(t, editor),
				body:    `{"summary":"乙改过"}`,
				status:  http.StatusOK,
				content: []string{`"updated_by":"` + editor.Id + `"`, `"updatedByName":"乙"`},
			}
		}, func(t *testing.T, testApp *tests.TestApp, res *http.Response) {
			saved := findSavedSocialEvent(t, testApp, eventID)
			if got := saved.GetString("updated_by"); got != editorID {
				t.Errorf("落库 updated_by 应为编辑者 %q,得到 %q", editorID, got)
			}
		})
}

// TestEventListCarriesUpdatedByName 锁定列表批量解析:updated_by 与 owner 共用
// 一次 users 查询,列表项同样带回 updatedByName。
func TestEventListCarriesUpdatedByName(t *testing.T) {
	runSocialEventRequest(t, "列表:回填 updatedByName", http.MethodGet,
		func(t *testing.T, testApp *tests.TestApp) socialEventRequestSpec {
			viewer := saveSocialTestUser(t, testApp, "v@example.com", "丙", "member")
			editor := saveSocialTestUser(t, testApp, "e@example.com", "乙", "member")
			saveSocialEvent(t, testApp, map[string]any{
				"summary": "事件", "visibility": visibilityPublic, "updated_by": editor.Id,
			})
			return socialEventRequestSpec{
				url:     "/api/social/events",
				token:   socialEventTestAuthToken(t, viewer),
				status:  http.StatusOK,
				content: []string{`"updatedByName":"乙"`},
			}
		}, nil)
}

// TestEventsPagination 锁定分页语义:
//   - page/perPage 生效,返回 totalItems/totalPages;
//   - 排序 -happen_at:第 2 页拿到最早的事件;
//   - perPage 上限 200。
func TestEventsPagination(t *testing.T) {
	var oldestID string
	runSocialEventRequest(t, "分页:第 2 页返回剩余条目", http.MethodGet,
		func(t *testing.T, testApp *tests.TestApp) socialEventRequestSpec {
			owner := saveSocialTestUser(t, testApp, "owner@example.com", "甲", "member")
			viewer := saveSocialTestUser(t, testApp, "viewer@example.com", "乙", "member")

			oldest := saveSocialEvent(t, testApp, map[string]any{
				"summary":    "最早的事件",
				"happen_at":  "2026-01-01 09:00:00.000Z",
				"owner":      owner.Id,
				"visibility": visibilityPublic,
			})
			saveSocialEvent(t, testApp, map[string]any{
				"summary":    "中间的事件",
				"happen_at":  "2026-01-02 09:00:00.000Z",
				"owner":      owner.Id,
				"visibility": visibilityPublic,
			})
			saveSocialEvent(t, testApp, map[string]any{
				"summary":    "最新的事件",
				"happen_at":  "2026-01-03 09:00:00.000Z",
				"owner":      owner.Id,
				"visibility": visibilityPublic,
			})
			oldestID = oldest.Id

			return socialEventRequestSpec{
				url:    "/api/social/events?page=2&perPage=2",
				token:  socialEventTestAuthToken(t, viewer),
				status: http.StatusOK,
				content: []string{
					`"page":2`,
					`"perPage":2`,
					`"totalItems":3`,
					`"totalPages":2`,
				},
			}
		},
		func(t *testing.T, testApp *tests.TestApp, res *http.Response) {
			body := decodeSocialEventBody(t, res)
			ids := socialEventListIDs(t, body)
			if len(ids) != 1 || ids[0] != oldestID {
				t.Errorf("第 2 页应只含按 happen_at 升序最早的事件 %s,得到 %v", oldestID, ids)
			}
		})

	runSocialEventRequest(t, "perPage 超过上限被截到 200", http.MethodGet,
		func(t *testing.T, testApp *tests.TestApp) socialEventRequestSpec {
			owner := saveSocialTestUser(t, testApp, "owner2@example.com", "甲", "member")
			viewer := saveSocialTestUser(t, testApp, "viewer2@example.com", "乙", "member")
			saveSocialEvent(t, testApp, map[string]any{
				"summary":    "唯一事件",
				"owner":      owner.Id,
				"visibility": visibilityPublic,
			})

			return socialEventRequestSpec{
				url:    "/api/social/events?perPage=500",
				token:  socialEventTestAuthToken(t, viewer),
				status: http.StatusOK,
				content: []string{
					`"page":1`,
					`"perPage":200`,
					`"totalItems":1`,
					`"totalPages":1`,
				},
			}
		}, nil)
}

// TestEventsRequiresLogin 锁定未登录语义:
//   - 六个入口(列表/搜索/详情/创建/更新/删除)未携带 token 一律 401;
//   - "加载可见事件或 404" 的共享 helper 自身也拒绝未登录调用(R6),
//     不依赖路由中间件先挡一层。
func TestEventsRequiresLogin(t *testing.T) {
	runSocialEventRequest(t, "未登录访问列表 → 401", http.MethodGet,
		func(t *testing.T, testApp *tests.TestApp) socialEventRequestSpec {
			return socialEventRequestSpec{
				url:     "/api/social/events",
				status:  http.StatusUnauthorized,
				content: []string{`"message"`},
			}
		}, nil)

	runSocialEventRequest(t, "未登录搜索 → 401", http.MethodGet,
		func(t *testing.T, testApp *tests.TestApp) socialEventRequestSpec {
			return socialEventRequestSpec{
				url:     "/api/social/events/search?q=" + url.QueryEscape("机密"),
				status:  http.StatusUnauthorized,
				content: []string{`"message"`},
			}
		}, nil)

	runSocialEventRequest(t, "未登录访问详情 → 401", http.MethodGet,
		func(t *testing.T, testApp *tests.TestApp) socialEventRequestSpec {
			owner := saveSocialTestUser(t, testApp, "owner@example.com", "甲", "member")
			publicEvent := saveSocialEvent(t, testApp, map[string]any{
				"summary":    "公开事件",
				"owner":      owner.Id,
				"visibility": visibilityPublic,
			})

			return socialEventRequestSpec{
				url:     "/api/social/events/" + publicEvent.Id,
				status:  http.StatusUnauthorized,
				content: []string{`"message"`},
			}
		}, nil)

	runSocialEventRequest(t, "未登录创建 → 401", http.MethodPost,
		func(t *testing.T, testApp *tests.TestApp) socialEventRequestSpec {
			return socialEventRequestSpec{
				url: "/api/social/events",
				body: `{"happen_at":"2026-03-01 09:00:00.000Z","type":"meeting",` +
					`"summary":"匿名事件"}`,
				status:  http.StatusUnauthorized,
				content: []string{`"message"`},
			}
		}, nil)

	runSocialEventRequest(t, "未登录更新 → 401", http.MethodPatch,
		func(t *testing.T, testApp *tests.TestApp) socialEventRequestSpec {
			owner := saveSocialTestUser(t, testApp, "owner2@example.com", "甲", "member")
			publicEvent := saveSocialEvent(t, testApp, map[string]any{
				"summary":    "公开事件",
				"owner":      owner.Id,
				"visibility": visibilityPublic,
			})

			return socialEventRequestSpec{
				url:     "/api/social/events/" + publicEvent.Id,
				body:    `{"summary":"匿名修改"}`,
				status:  http.StatusUnauthorized,
				content: []string{`"message"`},
			}
		}, nil)

	runSocialEventRequest(t, "未登录删除 → 401", http.MethodDelete,
		func(t *testing.T, testApp *tests.TestApp) socialEventRequestSpec {
			owner := saveSocialTestUser(t, testApp, "owner3@example.com", "甲", "member")
			publicEvent := saveSocialEvent(t, testApp, map[string]any{
				"summary":    "公开事件",
				"owner":      owner.Id,
				"visibility": visibilityPublic,
			})

			return socialEventRequestSpec{
				url:     "/api/social/events/" + publicEvent.Id,
				status:  http.StatusUnauthorized,
				content: []string{`"message"`},
			}
		}, nil)

	// R6:即使没有 RequirePermission 中间件,helper 自身也要返回 401,
	// 避免将来路由改造时把未登录请求当成"uid 为空即超管"放行。
	t.Run("未登录调用可见性加载 helper → 401", func(t *testing.T) {
		testApp := newSocialEventTestApp(t)
		owner := saveSocialTestUser(t, testApp, "helper-owner@example.com", "甲", "member")
		publicEvent := saveSocialEvent(t, testApp, map[string]any{
			"summary":    "公开事件",
			"owner":      owner.Id,
			"visibility": visibilityPublic,
		})

		request := httptest.NewRequest(http.MethodGet, "/api/social/events/"+publicEvent.Id, nil)
		request.SetPathValue("id", publicEvent.Id)
		re := &core.RequestEvent{
			App: testApp,
			Event: router.Event{
				Request:  request,
				Response: httptest.NewRecorder(),
			},
		}

		_, err := socialTestApplication(testApp).visibleSocialEvent(re, "", false)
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

// TestEventsListRequiresIdentity 锁定事件列表 handler 自身的登录兜底:
// 路由级 401 已由 TestEventsRequiresLogin 覆盖,这里绕过中间件直接调用 handler,
// 证明 guard 不依赖中间件;否则空 uid 会让 socialEventFilter 产出 "()" 条件,
// 列表退化成不受权限约束的查询(失败即开放)。
func TestEventsListRequiresIdentity(t *testing.T) {
	testApp := newSocialEventTestApp(t)
	owner := saveSocialTestUser(t, testApp, "list-owner@example.com", "甲", "member")
	// 铺一条 private 事件:若 guard 缺失,直接调用会走到无可见性约束的查询。
	saveSocialEvent(t, testApp, map[string]any{
		"summary":    "私密事件",
		"owner":      owner.Id,
		"visibility": visibilityPrivate,
	})

	requireSocialApiErrorStatus(t, callSocialEventListDirect(testApp), http.StatusUnauthorized)
}

// TestEventsSearchRequiresIdentity 锁定事件搜索 handler 自身的登录兜底:
// 与列表同一条路径(respondSocialEventPage),同样不能依赖中间件。
func TestEventsSearchRequiresIdentity(t *testing.T) {
	testApp := newSocialEventTestApp(t)
	owner := saveSocialTestUser(t, testApp, "search-owner@example.com", "甲", "member")
	saveSocialEvent(t, testApp, map[string]any{
		"summary":    "私密会议",
		"owner":      owner.Id,
		"visibility": visibilityPrivate,
	})

	requireSocialApiErrorStatus(t, callSocialEventSearchDirect(testApp), http.StatusUnauthorized)
}
