package main

import (
	"testing"

	"github.com/pocketbase/pocketbase"
	"github.com/pocketbase/pocketbase/core"
	"github.com/pocketbase/pocketbase/tests"
	"github.com/pocketbase/pocketbase/tools/types"
)

// socialVisibilityValues 与 pb_schema.json 中三个集合的 visibility select 取值一致。
var socialVisibilityValues = []string{visibilityPrivate, visibilityShare, visibilityPublic}

// newSocialTestApp 构建 social 权限相关测试共用的 PocketBase 测试应用:
//   - users(auth;email/password/verified/name 由 PB 迁移创建,这里补 role_codes json);
//   - persons(last_name/first_name/id_card/search_text/trust_level + owner/visibility + created/updated);
//   - organizations(name/search_text/importance_level + owner/visibility + created/updated);
//   - events(happen_at/type/summary + owner/visibility + created/updated)。
//
// 只建集合与字段,不注册业务钩子或路由;后续任务的测试可在返回的 app 上追加注册。
// 数据库连接与临时目录由 t.Cleanup 负责释放。
func newSocialTestApp(t *testing.T) *tests.TestApp {
	t.Helper()

	testApp, err := tests.NewTestApp(t.TempDir())
	if err != nil {
		t.Fatalf("初始化 social 测试应用失败: %v", err)
	}
	t.Cleanup(testApp.Cleanup)

	users, err := testApp.FindCollectionByNameOrId("users")
	if err != nil {
		t.Fatalf("查找 users 集合失败: %v", err)
	}
	// PB 迁移已创建 users 的 email/password/verified/name 字段,这里只补 role_codes。
	if users.Fields.GetByName("role_codes") == nil {
		users.Fields.Add(&core.JSONField{Name: "role_codes", MaxSize: 2000})
		if err := testApp.Save(users); err != nil {
			t.Fatalf("为 users 添加 role_codes 字段失败: %v", err)
		}
	}

	persons := core.NewBaseCollection("persons")
	persons.Fields.Add(
		&core.TextField{Name: "last_name", Required: true},
		&core.TextField{Name: "first_name", Required: true},
		&core.TextField{Name: "id_card"},
		&core.TextField{Name: "search_text"},
		&core.NumberField{Name: "trust_level", Min: types.Pointer(1.0), Max: types.Pointer(5.0), OnlyInt: true},
		&core.RelationField{Name: "owner", CollectionId: users.Id, MaxSelect: 1},
		&core.SelectField{Name: "visibility", MaxSelect: 1, Values: socialVisibilityValues},
		&core.AutodateField{Name: "created", OnCreate: true},
		&core.AutodateField{Name: "updated", OnCreate: true, OnUpdate: true},
	)
	if err := testApp.Save(persons); err != nil {
		t.Fatalf("创建 persons 集合失败: %v", err)
	}

	organizations := core.NewBaseCollection("organizations")
	organizations.Fields.Add(
		&core.TextField{Name: "name", Required: true},
		&core.TextField{Name: "search_text"},
		&core.NumberField{Name: "importance_level", Min: types.Pointer(1.0), Max: types.Pointer(5.0), OnlyInt: true},
		&core.RelationField{Name: "owner", CollectionId: users.Id, MaxSelect: 1},
		&core.SelectField{Name: "visibility", MaxSelect: 1, Values: socialVisibilityValues},
		&core.AutodateField{Name: "created", OnCreate: true},
		&core.AutodateField{Name: "updated", OnCreate: true, OnUpdate: true},
	)
	if err := testApp.Save(organizations); err != nil {
		t.Fatalf("创建 organizations 集合失败: %v", err)
	}

	events := core.NewBaseCollection("events")
	events.Fields.Add(
		&core.DateField{Name: "happen_at", Required: true},
		&core.TextField{Name: "type"},
		&core.TextField{Name: "summary", Required: true},
		&core.NumberField{Name: "importance", Required: true, Min: types.Pointer(1.0), Max: types.Pointer(5.0), OnlyInt: true},
		&core.JSONField{Name: "tags", MaxSize: 20000},
		&core.RelationField{Name: "updated_by", CollectionId: users.Id, MaxSelect: 1},
		&core.RelationField{Name: "owner", CollectionId: users.Id, MaxSelect: 1},
		&core.SelectField{Name: "visibility", MaxSelect: 1, Values: socialVisibilityValues},
		&core.AutodateField{Name: "created", OnCreate: true},
		&core.AutodateField{Name: "updated", OnCreate: true, OnUpdate: true},
	)
	if err := testApp.Save(events); err != nil {
		t.Fatalf("创建 events 集合失败: %v", err)
	}

	return testApp
}

// socialTestApplication 把 tests.TestApp 桥接成业务 *application,
// 让 socialRecordJSON/ownerNames 等 *application 方法在测试里复用同一个 app
// (同一份 DB、集合与钩子)。
//
// tests.TestApp 内嵌 *core.BaseApp,而 application.pb 是 *pocketbase.PocketBase;
// PocketBase 本身通过内嵌的 core.App 持有真实实现,这里用 App 字段桥接,
// 只使用 core.App 能力(FindRecordById/Save/...),不涉及 PocketBase 的启动逻辑。
func socialTestApplication(testApp *tests.TestApp) *application {
	return &application{pb: &pocketbase.PocketBase{App: testApp}}
}

// saveSocialTestUser 创建并保存一个测试用户;roleCodes 可选(如 []string{"member"})。
func saveSocialTestUser(t *testing.T, app *tests.TestApp, email, name string, roleCodes ...string) *core.Record {
	t.Helper()

	users, err := app.FindCollectionByNameOrId("users")
	if err != nil {
		t.Fatalf("查找 users 集合失败: %v", err)
	}
	user := core.NewRecord(users)
	user.Set("email", email)
	user.Set("password", "password123") // 满足 password 字段 min 8
	user.Set("verified", true)
	user.Set("name", name)
	if len(roleCodes) > 0 {
		user.Set("role_codes", roleCodes)
	}
	if err := app.Save(user); err != nil {
		t.Fatalf("保存测试用户 %s 失败: %v", email, err)
	}
	return user
}

// saveSocialTestRecord 按字段名创建并保存一条记录,用于快速铺测试数据。
func saveSocialTestRecord(t *testing.T, app *tests.TestApp, collection string, data map[string]any) *core.Record {
	t.Helper()

	col, err := app.FindCollectionByNameOrId(collection)
	if err != nil {
		t.Fatalf("查找 %s 集合失败: %v", collection, err)
	}
	rec := core.NewRecord(col)
	for key, value := range data {
		rec.Set(key, value)
	}
	if err := app.Save(rec); err != nil {
		t.Fatalf("保存 %s 测试记录失败: %v", collection, err)
	}
	return rec
}
