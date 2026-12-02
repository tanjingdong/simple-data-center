package main

import (
	"strings"
	"testing"

	"github.com/pocketbase/pocketbase/core"
)

// newSocialAuthzTestRecord 构造一条带 owner/visibility 的 persons 记录,
// 字段定义与 pb_schema.json 一致(owner:relation maxSelect 1;visibility:select private/share/public)。
func newSocialAuthzTestRecord(owner, visibility string) *core.Record {
	col := core.NewBaseCollection("persons")
	col.Fields.Add(
		&core.TextField{Name: "name"},
		&core.SelectField{
			Name:      "visibility",
			MaxSelect: 1,
			Values:    []string{"private", "share", "public"},
		},
		&core.RelationField{
			Name:         "owner",
			MaxSelect:    1,
			CollectionId: "_pb_users_auth_",
		},
	)

	rec := core.NewRecord(col)
	rec.Set("owner", owner)
	rec.Set("visibility", visibility)
	return rec
}

// TestSocialVisibilityMatrix 逐行覆盖 §4 权限矩阵:
// own 恒可读写;share 只读;public 全可读写;private 非 owner 不可见;
// 存量空 visibility 按 private、空 owner 只有超管可见。
func TestSocialVisibilityMatrix(t *testing.T) {
	const me = "user_me"
	const other = "user_other"

	cases := []struct {
		name       string
		owner      string
		visibility string
		wantVis    string
		wantView   bool
		wantEdit   bool
		wantAccess socialAccess
	}{
		{"own/private", me, "private", "private", true, true, accessOwn},
		{"other/private", other, "private", "private", false, false, ""},
		{"own/share", me, "share", "share", true, true, accessOwn},
		{"other/share", other, "share", "share", true, false, accessShare},
		{"any/public", other, "public", "public", true, true, accessPublic},
		{"empty visibility + empty owner(存量记录)", "", "", "private", false, false, ""},
	}

	for _, c := range cases {
		t.Run(c.name, func(t *testing.T) {
			rec := newSocialAuthzTestRecord(c.owner, c.visibility)

			if got := effectiveVisibility(rec); got != c.wantVis {
				t.Fatalf("effectiveVisibility() = %q, want %q", got, c.wantVis)
			}
			if got := canViewRecord(rec, me, false); got != c.wantView {
				t.Errorf("canViewRecord() = %v, want %v", got, c.wantView)
			}
			if got := canEditRecord(rec, me, false); got != c.wantEdit {
				t.Errorf("canEditRecord() = %v, want %v", got, c.wantEdit)
			}
			if got := accessOfRecord(rec, me, false); got != c.wantAccess {
				t.Errorf("accessOfRecord() = %q, want %q", got, c.wantAccess)
			}
		})
	}

	// 防误判:未登录(uid 为空)不得因 owner 为空而把存量记录当成"自己的记录"。
	stale := newSocialAuthzTestRecord("", "")
	if canViewRecord(stale, "", false) || canEditRecord(stale, "", false) {
		t.Error("uid 为空时不得把空 owner 的存量记录当作本人记录")
	}
	if got := accessOfRecord(stale, "", false); got != "" {
		t.Errorf("accessOfRecord(空 uid) = %q, want 空串", got)
	}
}

// TestSocialVisibilityFilter 断言列表查询的权限过滤条件:
// 非空 uid 返回三路 || 条件(superuser 传空串,调用方不加权限条件)。
func TestSocialVisibilityFilter(t *testing.T) {
	const want = "visibility = 'public' || owner = {:uid} || visibility = 'share'"

	got := socialVisibilityFilter("user_me")
	if got != want {
		t.Errorf("socialVisibilityFilter(非空 uid) = %q, want %q", got, want)
	}

	for _, branch := range []string{
		"visibility = 'public'",
		"owner = {:uid}",
		"visibility = 'share'",
	} {
		if !strings.Contains(got, branch) {
			t.Errorf("socialVisibilityFilter() 缺少分支 %q,得到 %q", branch, got)
		}
	}
	if n := strings.Count(got, "||"); n != 2 {
		t.Errorf("socialVisibilityFilter() 应恰有 2 个 ||(三路分支),得到 %d: %q", n, got)
	}
	if n := strings.Count(got, "{:uid}"); n != 1 {
		t.Errorf("socialVisibilityFilter() 应恰有 1 处 {:uid},得到 %d: %q", n, got)
	}

	for _, uid := range []string{"", "   "} {
		if got := socialVisibilityFilter(uid); got != "" {
			t.Errorf("socialVisibilityFilter(%q) = %q, want 空串(superuser 不加权限条件)", uid, got)
		}
	}
}

// TestSuperuserBypass 断言 superuser 绕过记录级权限:private 也可读写,access 恒为 own。
func TestSuperuserBypass(t *testing.T) {
	cases := []struct {
		name       string
		owner      string
		visibility string
	}{
		{"private 非本人记录", "user_other", "private"},
		{"share 非本人记录", "user_other", "share"},
		{"public 非本人记录", "user_other", "public"},
		{"存量空 visibility + 空 owner", "", ""},
	}

	for _, c := range cases {
		t.Run(c.name, func(t *testing.T) {
			rec := newSocialAuthzTestRecord(c.owner, c.visibility)

			if !canViewRecord(rec, "", true) {
				t.Error("superuser 应可查看该记录")
			}
			if !canEditRecord(rec, "", true) {
				t.Error("superuser 应可编辑该记录")
			}
			if got := accessOfRecord(rec, "", true); got != accessOwn {
				t.Errorf("accessOfRecord(superuser) = %q, want %q", got, accessOwn)
			}
		})
	}
}
