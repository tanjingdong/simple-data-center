package modules

import (
	"strings"

	"github.com/pocketbase/pocketbase/core"
)

// visibleModules 返回对该用户可见的模块：默认可见的，或任一角色已授予的。
// 从宽并集：默认可见是一票"对所有人允许"，无需授予；未注册的 key 直接忽略。
func visibleModules(registered []Module, granted map[string]bool) []Module {
	out := make([]Module, 0, len(registered))

	for _, m := range registered {
		if m.DefaultVisible || granted[m.Key] {
			out = append(out, m)
		}
	}

	return out
}

// VisibleFor 返回该用户可见的模块。
// 未登录（user == nil）或角色读不出来（schema 未导入）时，退化为仅默认可见模块。
func VisibleFor(app core.App, user *core.Record) []Module {
	registered := All()

	if user == nil {
		return visibleModules(registered, nil)
	}

	records, err := app.FindAllRecords("roles")
	if err != nil {
		app.Logger().Warn(
			"读取角色失败,模块可见性退化为仅恒可见模块",
			"error", err.Error(),
			"提示", "请先导入 pb_schema.json 中的 roles 集合",
		)
		return visibleModules(registered, nil)
	}

	grants := make(map[string][]string, len(records))
	for _, rec := range records {
		grants[rec.GetString("code")] = rec.GetStringSlice("module_keys")
	}

	granted := map[string]bool{}
	for _, code := range user.GetStringSlice("role_codes") {
		for _, key := range grants[strings.TrimSpace(code)] {
			granted[strings.TrimSpace(key)] = true
		}
	}

	return visibleModules(registered, granted)
}
