package modules

import (
	"os"
	"reflect"
	"testing"

	"github.com/pocketbase/dbx"
	"github.com/pocketbase/pocketbase"
	"github.com/pocketbase/pocketbase/core"
)

var testModules = []Module{
	{Key: "files", Title: "我的文件"},
	{Key: "contacts", Title: "联系人"},
	{Key: "user-setting", Title: "用户设置", DefaultVisible: true},
}

func TestVisibleModulesUnionAndOrder(t *testing.T) {
	got := visibleModules(testModules, map[string]bool{"contacts": true})
	want := []Module{testModules[1], testModules[2]}
	if !reflect.DeepEqual(got, want) {
		t.Fatalf("visibleModules = %#v, want %#v", got, want)
	}
}

func TestVisibleModulesDefaultVisibleOnlyWhenNoGrant(t *testing.T) {
	got := visibleModules(testModules, map[string]bool{})
	want := []Module{testModules[2]}
	if !reflect.DeepEqual(got, want) {
		t.Fatalf("visibleModules = %#v, want %#v", got, want)
	}
}

func TestVisibleModulesIgnoresUnregisteredGrant(t *testing.T) {
	got := visibleModules(testModules, map[string]bool{"ghost": true, "files": true})
	want := []Module{testModules[0], testModules[2]}
	if !reflect.DeepEqual(got, want) {
		t.Fatalf("visibleModules = %#v, want %#v", got, want)
	}
}

func TestVisibleModulesDefaultVisibleWinsWithOrWithoutGrant(t *testing.T) {
	// 默认开放模块：无论是否被授予都可见（从宽并集）
	got := visibleModules(testModules, map[string]bool{"user-setting": true})
	want := []Module{testModules[2]}
	if !reflect.DeepEqual(got, want) {
		t.Fatalf("visibleModules = %#v, want %#v", got, want)
	}
}

// newAccessTestApp 构造最小 app：roles 集合（含 module_keys）+ member 角色 + 一个自定义角色。
func newAccessTestApp(t *testing.T) core.App {
	t.Helper()

	dir, err := os.MkdirTemp("", "pb-access-test-*")
	if err != nil {
		t.Fatalf("temp dir: %v", err)
	}
	t.Cleanup(func() { _ = os.RemoveAll(dir) })

	app := pocketbase.NewWithConfig(pocketbase.Config{DefaultDataDir: dir})
	if err := app.Bootstrap(); err != nil {
		t.Fatalf("bootstrap: %v", err)
	}

	roles := core.NewBaseCollection("roles")
	roles.Fields.Add(&core.TextField{Name: "name"})
	roles.Fields.Add(&core.TextField{Name: "code"})
	roles.Fields.Add(&core.JSONField{Name: "module_keys", MaxSize: 2000})
	if err := app.Save(roles); err != nil {
		t.Fatalf("save roles: %v", err)
	}

	// PB 自带 users 认证集合：只补一个 role_codes 字段。
	users, err := app.FindCollectionByNameOrId("users")
	if err != nil {
		t.Fatalf("find users collection: %v", err)
	}
	users.Fields.Add(&core.JSONField{Name: "role_codes", MaxSize: 2000})
	if err := app.Save(users); err != nil {
		t.Fatalf("save users: %v", err)
	}

	for _, code := range []string{"member", "worker"} {
		rec := core.NewRecord(roles)
		rec.Set("name", code)
		rec.Set("code", code)
		if err := app.Save(rec); err != nil {
			t.Fatalf("save role %s: %v", code, err)
		}
	}

	return app
}

func newUserWithRoles(t *testing.T, app core.App, roles ...string) *core.Record {
	t.Helper()
	users, err := app.FindCollectionByNameOrId("users")
	if err != nil {
		t.Fatalf("users collection: %v", err)
	}
	rec := core.NewRecord(users)
	rec.Set("email", "u@example.com")
	rec.Set("password", "pass12345678")
	rec.Set("role_codes", roles)
	if err := app.Save(rec); err != nil {
		t.Fatalf("save user: %v", err)
	}
	return rec
}

func grantRole(t *testing.T, app core.App, code string, keys ...string) {
	t.Helper()
	rec, err := app.FindFirstRecordByFilter("roles", "code = {:code}", dbx.Params{"code": code})
	if err != nil {
		t.Fatalf("find role %s: %v", code, err)
	}
	rec.Set("module_keys", keys)
	if err := app.Save(rec); err != nil {
		t.Fatalf("grant %s: %v", code, err)
	}
}

func TestVisibleForUsesDefaultsAndUnion(t *testing.T) {
	resetRegistry()
	Register(Module{Key: "files", Title: "我的文件", DefaultVisible: true})
	Register(Module{Key: "contacts", Title: "联系人"})
	t.Cleanup(resetRegistry)

	app := newAccessTestApp(t)
	user := newUserWithRoles(t, app, "member")

	// 无任何授予：只看到默认开放模块
	got := VisibleFor(app, user)
	if len(got) != 1 || got[0].Key != "files" {
		t.Fatalf("无授予时应只见 files，实际 %#v", got)
	}

	// 任一角色授予 contacts → 并集可见
	grantRole(t, app, "member", "contacts")
	got = VisibleFor(app, user)
	if len(got) != 2 || got[0].Key != "files" || got[1].Key != "contacts" {
		t.Fatalf("授予后应见 files+contacts，实际 %#v", got)
	}
}

func TestVisibleForIgnoresGrantsOfRolesUserDoesNotHold(t *testing.T) {
	resetRegistry()
	Register(Module{Key: "contacts", Title: "联系人"})
	t.Cleanup(resetRegistry)

	app := newAccessTestApp(t)
	grantRole(t, app, "worker", "contacts")
	user := newUserWithRoles(t, app, "member")

	if got := VisibleFor(app, user); len(got) != 0 {
		t.Fatalf("未持有 worker 角色不应看到 contacts，实际 %#v", got)
	}
}
