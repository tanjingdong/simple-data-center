package main

import (
	"io"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"

	"github.com/pocketbase/pocketbase/core"
	"github.com/pocketbase/pocketbase/tests"
	"github.com/s-petr/longhabit/usertoken"
)

func enableSocialAPIToken(t *testing.T, testApp *tests.TestApp) {
	t.Helper()

	settings, err := testApp.FindCollectionByNameOrId("tools_settings")
	if err != nil {
		settings = core.NewBaseCollection("tools_settings")
		settings.Fields.Add(
			&core.TextField{Name: "option", Required: true},
			&core.TextField{Name: "value"},
		)
		if err := testApp.Save(settings); err != nil {
			t.Fatalf("创建 tools_settings 集合失败: %v", err)
		}
	}
	setUsertokenEnabled(t, testApp, true)

	users, err := testApp.FindCollectionByNameOrId("users")
	if err != nil {
		t.Fatalf("查找 users 集合失败: %v", err)
	}
	if users.Fields.GetByName("api_token_hash") == nil {
		users.Fields.Add(
			&core.TextField{Name: "api_token_hash"},
			&core.DateField{Name: "api_token_created_at"},
			&core.DateField{Name: "api_token_last_used_at"},
			&core.BoolField{Name: "api_token_disabled"},
		)
		if err := testApp.Save(users); err != nil {
			t.Fatalf("为 users 添加令牌字段失败: %v", err)
		}
	}
}

func setUsertokenEnabled(t *testing.T, testApp *tests.TestApp, enabled bool) {
	t.Helper()

	settings, err := testApp.FindCollectionByNameOrId("tools_settings")
	if err != nil {
		t.Fatalf("查找 tools_settings 失败: %v", err)
	}
	value := "false"
	if enabled {
		value = "true"
	}

	existing, err := testApp.FindRecordsByFilter(
		"tools_settings", "option='usertoken_enabled'", "", 1, 0,
	)
	if err != nil {
		t.Fatalf("查询 usertoken_enabled 失败: %v", err)
	}
	record := core.NewRecord(settings)
	if len(existing) > 0 {
		record = existing[0]
	} else {
		record.Set("option", "usertoken_enabled")
	}
	record.Set("value", value)
	if err := testApp.Save(record); err != nil {
		t.Fatalf("保存 usertoken_enabled 失败: %v", err)
	}
}

func generateSocialAPIToken(t *testing.T, testApp *tests.TestApp, userID string) string {
	t.Helper()

	plain, _, err := usertoken.NewService(socialTestApplication(testApp).pb).Generate(userID)
	if err != nil {
		t.Fatalf("生成 API 令牌失败: %v", err)
	}
	return plain
}

func socialAPIRequest(
	t *testing.T,
	mux http.Handler,
	method, path, auth, body string,
) (int, string, http.Header) {
	t.Helper()

	var reader io.Reader
	if body != "" {
		reader = strings.NewReader(body)
	}
	request := httptest.NewRequest(method, path, reader)
	if body != "" {
		request.Header.Set("Content-Type", "application/json")
	}
	if auth != "" {
		request.Header.Set("Authorization", auth)
	}
	recorder := httptest.NewRecorder()
	mux.ServeHTTP(recorder, request)
	return recorder.Code, recorder.Body.String(), recorder.Header()
}

func TestAPIMiddlewareRequiresIdentity(t *testing.T) {
	testApp := newSocialTestApp(t)
	mux := buildSocialWiringMux(t, testApp)

	status, body, _ := socialAPIRequest(t, mux, http.MethodGet, "/api/social/events", "", "")
	if status != http.StatusUnauthorized {
		t.Fatalf("未登录应 401,得到 %d(%s)", status, body)
	}
	if !strings.Contains(body, "需要登录") {
		t.Errorf("401 文案应含「需要登录」,得到 %s", body)
	}
	if strings.Contains(body, `"contract"`) {
		t.Errorf("401 不应带契约,得到 %s", body)
	}
}

func TestAPIMiddlewareBearerTokenMatrix(t *testing.T) {
	t.Run("非法令牌 401", func(t *testing.T) {
		testApp := newSocialTestApp(t)
		enableSocialAPIToken(t, testApp)
		mux := buildSocialWiringMux(t, testApp)

		status, body, _ := socialAPIRequest(t, mux, http.MethodGet, "/api/social/events", "Bearer sdc_bad", "")
		if status != http.StatusUnauthorized || !strings.Contains(body, "API 令牌无效") {
			t.Fatalf("非法 Bearer 应 401「API 令牌无效」,得到 %d(%s)", status, body)
		}
	})

	t.Run("合法令牌 200", func(t *testing.T) {
		testApp := newSocialTestApp(t)
		enableSocialAPIToken(t, testApp)
		user := saveSocialTestUser(t, testApp, "token@example.com", "甲", "member")
		token := generateSocialAPIToken(t, testApp, user.Id)
		mux := buildSocialWiringMux(t, testApp)

		status, body, _ := socialAPIRequest(t, mux, http.MethodGet, "/api/social/events", "Bearer "+token, "")
		if status != http.StatusOK {
			t.Fatalf("合法 Bearer 应 200,得到 %d(%s)", status, body)
		}
	})

	t.Run("令牌被禁用 403", func(t *testing.T) {
		testApp := newSocialTestApp(t)
		enableSocialAPIToken(t, testApp)
		user := saveSocialTestUser(t, testApp, "disabled@example.com", "甲", "member")
		token := generateSocialAPIToken(t, testApp, user.Id)
		if err := usertoken.NewService(socialTestApplication(testApp).pb).AdminSetDisabled(user.Id, true); err != nil {
			t.Fatalf("禁用令牌失败: %v", err)
		}
		mux := buildSocialWiringMux(t, testApp)

		status, body, _ := socialAPIRequest(t, mux, http.MethodGet, "/api/social/events", "Bearer "+token, "")
		if status != http.StatusForbidden || !strings.Contains(body, "禁用") {
			t.Fatalf("禁用令牌应 403,得到 %d(%s)", status, body)
		}
		if strings.Contains(body, `"contract"`) {
			t.Errorf("403 不应带契约,得到 %s", body)
		}
	})

	t.Run("功能关闭 403", func(t *testing.T) {
		testApp := newSocialTestApp(t)
		enableSocialAPIToken(t, testApp)
		user := saveSocialTestUser(t, testApp, "off@example.com", "甲", "member")
		token := generateSocialAPIToken(t, testApp, user.Id)
		setUsertokenEnabled(t, testApp, false)
		mux := buildSocialWiringMux(t, testApp)

		status, body, _ := socialAPIRequest(t, mux, http.MethodGet, "/api/social/events", "Bearer "+token, "")
		if status != http.StatusForbidden || !strings.Contains(body, "未启用") {
			t.Fatalf("功能关闭应 403,得到 %d(%s)", status, body)
		}
	})
}

func TestAPIMiddlewareSessionBeatsBearer(t *testing.T) {
	testApp := newSocialTestApp(t)
	enableSocialAPIToken(t, testApp)
	user := saveSocialTestUser(t, testApp, "session@example.com", "甲", "member")
	session, err := user.NewAuthToken()
	if err != nil {
		t.Fatalf("生成会话 token 失败: %v", err)
	}
	mux := buildSocialWiringMux(t, testApp)

	status, body, _ := socialAPIRequest(t, mux, http.MethodGet, "/api/social/events", session, "")
	if status != http.StatusOK {
		t.Fatalf("会话应优先于无效 Bearer,得到 %d(%s)", status, body)
	}
}

func TestAPIMiddlewareEnriches400WithContract(t *testing.T) {
	testApp := newSocialTestApp(t)
	user := saveSocialTestUser(t, testApp, "contract@example.com", "甲", "member")
	session, _ := user.NewAuthToken()
	mux := buildSocialWiringMux(t, testApp)

	// events 创建缺 visibility → 400,应内联 events 契约。
	status, body, _ := socialAPIRequest(
		t, mux, http.MethodPost, "/api/social/events", session,
		`{"happen_at":"2026-05-01","summary":"缺可见性","importance":3}`,
	)
	if status != http.StatusBadRequest {
		t.Fatalf("缺 visibility 应 400,得到 %d(%s)", status, body)
	}
	for _, marker := range []string{`"contract"`, `### POST /api/social/events`, `"contract_version"`, `"/api/social/contract"`} {
		if !strings.Contains(body, marker) {
			t.Errorf("400 响应应含 %q,得到 %s", marker, body)
		}
	}

	// 合并接口没有契约条目,400 不应带 contract。
	status, body, _ = socialAPIRequest(t, mux, http.MethodPost, "/api/social/merge", session, `{}`)
	if status != http.StatusBadRequest {
		t.Fatalf("空合并请求应 400,得到 %d(%s)", status, body)
	}
	if strings.Contains(body, `"contract"`) {
		t.Errorf("合并接口 400 不应带契约,得到 %s", body)
	}
}

func TestAPIMiddlewareRateLimitsWrites(t *testing.T) {
	testApp := newSocialTestApp(t)
	user := saveSocialTestUser(t, testApp, "limit@example.com", "甲", "member")
	session, _ := user.NewAuthToken()
	mux, app := buildSocialWiringMuxWithApp(t, testApp)
	// 注入固定时钟:固定分钟窗在真实时间跨分钟时会重置,测试必须可重复。
	frozen := time.Date(2026, 12, 9, 10, 0, 0, 0, time.UTC)
	app.rateLimiter = newAPIRateLimiter(func() time.Time { return frozen })

	payload := `{"happen_at":"2026-05-01","summary":"批量","importance":2,"visibility":"private"}`
	for i := 0; i < apiWritePerMinute; i++ {
		status, body, _ := socialAPIRequest(t, mux, http.MethodPost, "/api/social/events", session, payload)
		if status != http.StatusOK {
			t.Fatalf("第 %d 次写应 200,得到 %d(%s)", i+1, status, body)
		}
	}

	status, body, header := socialAPIRequest(t, mux, http.MethodPost, "/api/social/events", session, payload)
	if status != http.StatusTooManyRequests {
		t.Fatalf("第 %d 次写应 429,得到 %d(%s)", apiWritePerMinute+1, status, body)
	}
	if header.Get("Retry-After") == "" {
		t.Error("429 应带 Retry-After")
	}
	if strings.Contains(body, `"contract"`) {
		t.Errorf("429 不应带契约,得到 %s", body)
	}
}

func TestAPIMiddlewarePreviewIsNotCounted(t *testing.T) {
	testApp := newSocialTestApp(t)
	user := saveSocialTestUser(t, testApp, "preview@example.com", "甲", "member")
	session, _ := user.NewAuthToken()
	mux := buildSocialWiringMux(t, testApp)

	for i := 0; i < apiWritePerMinute+1; i++ {
		status, body, _ := socialAPIRequest(t, mux, http.MethodPost, "/api/social/merge/preview", session, `{}`)
		if status == http.StatusTooManyRequests {
			t.Fatalf("preview 不应计入写限流,第 %d 次被 429(%s)", i+1, body)
		}
	}
}

func TestAPIMiddlewareContractEndpoint(t *testing.T) {
	testApp := newSocialTestApp(t)
	user := saveSocialTestUser(t, testApp, "doc@example.com", "甲", "member")
	session, _ := user.NewAuthToken()
	mux := buildSocialWiringMux(t, testApp)

	status, body, _ := socialAPIRequest(t, mux, http.MethodGet, "/api/social/contract", session, "")
	if status != http.StatusOK {
		t.Fatalf("契约端点应 200,得到 %d(%s)", status, body)
	}
	for _, marker := range []string{`"version"`, `"text"`, `### POST /api/social/events`} {
		if !strings.Contains(body, marker) {
			t.Errorf("契约响应应含 %q", marker)
		}
	}
}
func TestAPIMiddlewareInitializesLimiter(t *testing.T) {
	testApp := newSocialTestApp(t)
	_, app := buildSocialWiringMuxWithApp(t, testApp)
	if app.rateLimiter == nil {
		t.Fatal("限流器应在装配时初始化,避免并发惰性初始化的数据竞态")
	}
}

func TestAPIMiddlewareReadsDoNotConsumeWriteQuota(t *testing.T) {
	testApp := newSocialTestApp(t)
	user := saveSocialTestUser(t, testApp, "reads@example.com", "甲", "member")
	session, _ := user.NewAuthToken()
	mux, app := buildSocialWiringMuxWithApp(t, testApp)
	frozen := time.Date(2026, 12, 9, 10, 0, 0, 0, time.UTC)
	app.rateLimiter = newAPIRateLimiter(func() time.Time { return frozen })

	for i := 0; i < apiWritePerMinute+1; i++ {
		status, body, _ := socialAPIRequest(t, mux, http.MethodGet, "/api/social/events", session, "")
		if status != http.StatusOK {
			t.Fatalf("第 %d 次读应 200,得到 %d(%s)", i+1, status, body)
		}
	}

	status, body, _ := socialAPIRequest(
		t, mux, http.MethodPost, "/api/social/events", session,
		`{"happen_at":"2026-05-01","summary":"读后写","importance":2,"visibility":"private"}`,
	)
	if status != http.StatusOK {
		t.Fatalf("读请求不应消耗写额度,写却被拒: %d(%s)", status, body)
	}
}

func TestAPIMiddlewareSuperuserSkipsWriteLimit(t *testing.T) {
	testApp := newSocialTestApp(t)
	superuser := saveSocialPersonTestSuperuser(t, testApp)
	session, _ := superuser.NewAuthToken()
	mux := buildSocialWiringMux(t, testApp)

	payload := `{"happen_at":"2026-05-01","summary":"超管批量","importance":2,"visibility":"private"}`
	for i := 0; i < apiWritePerMinute+1; i++ {
		status, body, _ := socialAPIRequest(t, mux, http.MethodPost, "/api/social/events", session, payload)
		if status != http.StatusOK {
			t.Fatalf("超管第 %d 次写应 200,得到 %d(%s)", i+1, status, body)
		}
	}
}

func TestAPIMiddlewareBearerDoesNotAuthenticatePocketBaseRoutes(t *testing.T) {
	testApp := newSocialTestApp(t)
	app := socialTestApplication(testApp)

	request := httptest.NewRequest(
		http.MethodGet, "/api/collections/users/records", nil,
	)
	request.Header.Set("Authorization", "Bearer sdc_bad")
	event := &core.RequestEvent{App: app.pb}
	event.Request = request

	if err := app.apiLoadAuth()(event); err != nil {
		t.Fatalf("原生集合路由不在 apiScopes 内,不应触发令牌校验: %v", err)
	}
	if event.Auth != nil {
		t.Error("原生集合路由不应被注入 Bearer 身份")
	}
}
func TestLoadAuthSessionWinsOverBearer(t *testing.T) {
	testApp := newSocialTestApp(t)
	app := socialTestApplication(testApp)
	user := saveSocialTestUser(t, testApp, "priority@example.com", "甲", "member")

	request := httptest.NewRequest(http.MethodGet, "/api/social/events", nil)
	request.Header.Set("Authorization", "Bearer sdc_bad")
	event := &core.RequestEvent{App: app.pb}
	event.Request = request
	event.Auth = user

	if err := usertoken.LoadAuthFunc(app.pb)(event); err != nil {
		t.Fatalf("已有会话时应直接放行,得到 %v", err)
	}
	if event.Auth == nil || event.Auth.Id != user.Id {
		t.Errorf("会话身份不应被改写")
	}
}
