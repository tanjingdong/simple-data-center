package main

import (
	"log"
	"slices"
	"strings"

	"github.com/pocketbase/dbx"
	"github.com/pocketbase/pocketbase/core"
	"github.com/s-petr/longhabit/modules"
)

const (
	builtinRoleCode = "member"
	builtinRoleName = "登录用户"
)

// normalizeRoleCodes 保证 builtinRoleCode 存在且排首位，去重、去空。
func normalizeRoleCodes(codes []string) []string {
	out := []string{builtinRoleCode}
	seen := map[string]bool{builtinRoleCode: true}

	for _, code := range codes {
		code = strings.TrimSpace(code)
		if code == "" || seen[code] {
			continue
		}
		seen[code] = true
		out = append(out, code)
	}

	return out
}

// roleCodeSet 把 role_codes 转成去空白、去空的集合，用于判断“用户提交的角色集合”是否变化。
func roleCodeSet(codes []string) map[string]bool {
	set := map[string]bool{}
	for _, code := range codes {
		if code = strings.TrimSpace(code); code != "" {
			set[code] = true
		}
	}
	return set
}

// sameRoleSet 比较两个角色列表的集合语义是否一致（顺序、重复、空白不影响）。
func sameRoleSet(a, b []string) bool {
	sa, sb := roleCodeSet(a), roleCodeSet(b)
	if len(sa) != len(sb) {
		return false
	}
	for code := range sa {
		if !sb[code] {
			return false
		}
	}
	return true
}

// setupAuthz 注册角色种子、存量回填与角色防护 hooks。
func (app *application) setupAuthz() {
	app.pb.OnServe().BindFunc(func(e *core.ServeEvent) error {
		ensureBuiltinRole(e.App)
		backfillUserRoles(e.App)
		return e.Next()
	})

	// 兜底：任何创建路径落库前都把 role_codes 规范化（含 member）。
	app.pb.OnModelCreate("users").BindFunc(func(e *core.ModelEvent) error {
		rec := e.Model.(*core.Record)
		rec.Set("role_codes", normalizeRoleCodes(rec.GetStringSlice("role_codes")))
		return e.Next()
	})

	// superuser 创建用户：自动置已验证，并规范化角色。
	app.pb.OnRecordCreateRequest("users").BindFunc(func(e *core.RecordRequestEvent) error {
		if e.HasSuperuserAuth() {
			e.Record.Set("verified", true)
		}
		e.Record.Set("role_codes", normalizeRoleCodes(e.Record.GetStringSlice("role_codes")))
		return e.Next()
	})

	// 非 superuser 不得修改自己的角色；superuser 也强制规范化，保证 member 不被移除。
	app.pb.OnRecordUpdateRequest("users").BindFunc(func(e *core.RecordRequestEvent) error {
		raw := e.Record.GetStringSlice("role_codes")
		if !e.HasSuperuserAuth() {
			before := e.Record.Original().GetStringSlice("role_codes")
			if !sameRoleSet(raw, before) {
				return e.ForbiddenError("不能修改自己的角色", nil)
			}
		}
		e.Record.Set("role_codes", normalizeRoleCodes(raw))
		return e.Next()
	})

	// 兜底：任何 users 保存路径（含 PB 后台、app.Save、回填）都保证 member 存在。
	app.pb.OnModelUpdate("users").BindFunc(func(e *core.ModelEvent) error {
		rec := e.Model.(*core.Record)
		rec.Set("role_codes", normalizeRoleCodes(rec.GetStringSlice("role_codes")))
		return e.Next()
	})

	// 角色 code/builtin 不可修改；内建角色不可改名。
	app.pb.OnRecordUpdateRequest("roles").BindFunc(func(e *core.RecordRequestEvent) error {
		orig := e.Record.Original()
		if orig.GetString("code") != e.Record.GetString("code") ||
			orig.GetBool("builtin") != e.Record.GetBool("builtin") {
			return e.BadRequestError("角色的 code 与 builtin 不可修改", nil)
		}
		if orig.GetBool("builtin") && orig.GetString("name") != e.Record.GetString("name") {
			return e.BadRequestError("内建角色不可改名", nil)
		}
		// 模块入口授予：去空、去重、只保留已注册 key（未知 key 不落库）。
		e.Record.Set("module_keys", modules.SanitizeKeys(e.Record.GetStringSlice("module_keys")))
		return e.Next()
	})

	// 新建角色时同样净化 module_keys，防止带入未知 key。
	app.pb.OnRecordCreateRequest("roles").BindFunc(func(e *core.RecordRequestEvent) error {
		e.Record.Set("module_keys", modules.SanitizeKeys(e.Record.GetStringSlice("module_keys")))
		return e.Next()
	})

	// 内建角色不可删；仍被用户持有的角色不可删。
	app.pb.OnRecordDeleteRequest("roles").BindFunc(func(e *core.RecordRequestEvent) error {
		if e.Record.GetBool("builtin") {
			return e.BadRequestError("内建角色不可删除", nil)
		}
		code := e.Record.GetString("code")
		users, err := e.App.FindAllRecords("users")
		if err != nil {
			return e.InternalServerError("检查角色引用失败", err)
		}
		for _, u := range users {
			if slices.Contains(u.GetStringSlice("role_codes"), code) {
				return e.BadRequestError("该角色仍有用户持有，请先解绑", nil)
			}
		}
		return e.Next()
	})
}

// ensureBuiltinRole 幂等补插内建角色；集合未导入时只告警，不阻塞启动。
func ensureBuiltinRole(app core.App) {
	if _, err := app.FindCollectionByNameOrId("roles"); err != nil {
		log.Printf("警告:roles 集合不存在,跳过角色种子(请先导入 pb_schema.json)")
		return
	}

	_, err := app.FindFirstRecordByFilter("roles", "code = {:code}", dbx.Params{"code": builtinRoleCode})
	if err == nil {
		return
	}

	col, err := app.FindCollectionByNameOrId("roles")
	if err != nil {
		return
	}
	rec := core.NewRecord(col)
	rec.Set("name", builtinRoleName)
	rec.Set("code", builtinRoleCode)
	rec.Set("builtin", true)
	if err := app.Save(rec); err != nil {
		log.Printf("警告:补插内建角色失败: %v", err)
	}
}

// backfillUserRoles 保证所有存量用户都持有内建角色（幂等）。
// schema 未导入（缺 role_codes 字段）时直接跳过，避免每次启动空写 users、刷新 updated。
func backfillUserRoles(app core.App) {
	col, err := app.FindCollectionByNameOrId("users")
	if err != nil {
		log.Printf("警告:users 集合不存在,跳过角色回填")
		return
	}
	hasRoleField := false
	for _, f := range col.Fields {
		if f.GetName() == "role_codes" {
			hasRoleField = true
			break
		}
	}
	if !hasRoleField {
		log.Printf("警告:users.role_codes 不存在,跳过角色回填(请先导入 pb_schema.json)")
		return
	}

	users, err := app.FindAllRecords("users")
	if err != nil {
		log.Printf("警告:回填用户角色失败: %v", err)
		return
	}
	for _, u := range users {
		before := u.GetStringSlice("role_codes")
		after := normalizeRoleCodes(before)
		if slices.Equal(before, after) {
			continue
		}
		u.Set("role_codes", after)
		if err := app.Save(u); err != nil {
			log.Printf("警告:回填用户 %s 角色失败: %v", u.Id, err)
		}
	}
}
