package authz

import (
	"errors"
	"net/http/httptest"
	"testing"

	"github.com/pocketbase/pocketbase/core"
	"github.com/pocketbase/pocketbase/tools/router"
)

func newUser(codes ...string) *core.Record {
	col := core.NewBaseCollection("users")
	rec := core.NewRecord(col)
	rec.Set("role_codes", codes)
	return rec
}

func newEvent(auth *core.Record) *core.RequestEvent {
	return &core.RequestEvent{
		Auth: auth,
		Event: router.Event{
			Request:  httptest.NewRequest("GET", "/", nil),
			Response: httptest.NewRecorder(),
		},
	}
}

func TestAuthorize_NilUserDenied(t *testing.T) {
	resetRegistry()
	if err := Authorize(nil, "contacts.read"); err == nil {
		t.Fatal("匿名用户必须被拒绝")
	}
}

func TestAuthorize_RegisteredPermission(t *testing.T) {
	resetRegistry()
	RegisterRolePermissions("member", "contacts.read")
	if err := Authorize(newUser("member"), "contacts.read"); err != nil {
		t.Fatalf("member 应被允许, 得到 %v", err)
	}
}

func TestAuthorize_UnregisteredPermissionDenied(t *testing.T) {
	resetRegistry()
	RegisterRolePermissions("member", "contacts.read")
	if err := Authorize(newUser("member"), "contacts.write"); err == nil {
		t.Fatal("未注册的权限必须被拒绝")
	}
}

func TestAuthorize_MultiRoleUnion(t *testing.T) {
	resetRegistry()
	RegisterRolePermissions("member", "contacts.read")
	RegisterRolePermissions("finance", "reports.read")
	if err := Authorize(newUser("member", "finance"), "reports.read"); err != nil {
		t.Fatalf("多角色权限应取并集, 得到 %v", err)
	}
}

func TestAuthorize_UnknownRoleIgnored(t *testing.T) {
	resetRegistry()
	RegisterRolePermissions("member", "contacts.read")
	if err := Authorize(newUser("member", "not_configured"), "contacts.read"); err != nil {
		t.Fatalf("未知角色不应导致失败, 得到 %v", err)
	}
}

func TestRequirePermission_AnonymousUnauthorized(t *testing.T) {
	resetRegistry()
	h := RequirePermission("contacts.read")
	err := h.Func(newEvent(nil))
	var apiErr *router.ApiError
	if !errors.As(err, &apiErr) || apiErr.Status != 401 {
		t.Fatalf("期望 401, 得到 %v", err)
	}
}

func TestRequirePermission_DeniedForbidden(t *testing.T) {
	resetRegistry()
	RegisterRolePermissions("member", "contacts.read")
	h := RequirePermission("contacts.write")
	err := h.Func(newEvent(newUser("member")))
	var apiErr *router.ApiError
	if !errors.As(err, &apiErr) || apiErr.Status != 403 {
		t.Fatalf("期望 403, 得到 %v", err)
	}
}

func TestRequirePermission_Allowed(t *testing.T) {
	resetRegistry()
	RegisterRolePermissions("member", "contacts.read")
	h := RequirePermission("contacts.read")
	if err := h.Func(newEvent(newUser("member"))); err != nil {
		t.Fatalf("member 应放行, 得到 %v", err)
	}
}
