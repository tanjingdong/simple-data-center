package main

import (
	"log"
	"strings"

	"github.com/pocketbase/pocketbase/core"
)

// socialUsersCollection 是 owner 关系指向的鉴权集合名。
const socialUsersCollection = "users"

// socialRecordJSON 把一条记录序列化为 /api/social 的响应体:
//   - 以 rec.FieldsData() 为基础(含 id 与各业务字段),不直接返回记录本身,
//     避免调用方后续 Set 到记录上;
//   - access 为 accessOfRecord 的结果(own/share/public;private 且非 owner 为空串,
//     调用方不应把这种记录返回给用户,应按 404 处理);
//   - ownerName 为 owner 用户的显示名(name 优先,空则回退 email;无 owner/用户不存在为空串);
//   - persons 的 id_card:仅 includeSensitive=true(详情/编辑)时解密下发,
//     includeSensitive=false(列表)时移除该键,降低批量缓存中的敏感数据暴露面。
func (app *application) socialRecordJSON(rec *core.Record, uid string, superuser bool, includeSensitive bool) map[string]any {
	fields := rec.FieldsData()
	out := make(map[string]any, len(fields)+2)
	for key, value := range fields {
		out[key] = value
	}

	out["access"] = string(accessOfRecord(rec, uid, superuser))
	out["ownerName"] = app.ownerName(rec.GetString("owner"))
	out["updatedByName"] = app.ownerName(rec.GetString("updated_by"))

	if rec.Collection().Name == "persons" {
		if _, hasIdCard := out["id_card"]; hasIdCard {
			if includeSensitive {
				out["id_card"] = decryptIdCard(rec.GetString("id_card"))
			} else {
				delete(out, "id_card")
			}
		}
	}

	return out
}

// ownerName 返回单个 owner 的显示名:优先 users.name,空则回退 users.email。
// ownerID 为空、用户已被删除或查询失败时返回空串(ownerName 不是关键路径,不报错)。
func (app *application) ownerName(ownerID string) string {
	ownerID = strings.TrimSpace(ownerID)
	if ownerID == "" {
		return ""
	}

	user, err := app.pb.FindRecordById(socialUsersCollection, ownerID)
	if err != nil || user == nil {
		return ""
	}
	return socialUserName(user)
}

// ownerNames 批量解析 records 的 owner / updated_by 显示名(id → name/email):
// 只查询一次 users 建索引,再按 records 中出现的 id 取值,避免逐条查询的 N+1。
// 空 id、已删除用户或未被任何记录引用的用户不会出现在返回 map 中
// (调用方按 map 取值天然得到空串);同一 id 只保留一个条目。
func (app *application) ownerNames(records []*core.Record) map[string]string {
	names := make(map[string]string)
	if len(records) == 0 {
		return names
	}

	users, err := app.pb.FindAllRecords(socialUsersCollection)
	if err != nil {
		log.Printf("警告:查询 users 失败,ownerName 留空:%v", err)
		return names
	}
	byID := make(map[string]*core.Record, len(users))
	for _, user := range users {
		byID[user.Id] = user
	}

	for _, rec := range records {
		if rec == nil {
			continue
		}
		for _, id := range []string{
			strings.TrimSpace(rec.GetString("owner")),
			strings.TrimSpace(rec.GetString("updated_by")),
		} {
			if id == "" {
				continue
			}
			if _, resolved := names[id]; resolved {
				continue
			}
			user, found := byID[id]
			if !found {
				continue
			}
			names[id] = socialUserName(user)
		}
	}

	return names
}

// socialUserName 返回用户记录用于展示的名称:优先 name,trim 后为空则回退 email。
func socialUserName(rec *core.Record) string {
	if rec == nil {
		return ""
	}
	if name := strings.TrimSpace(rec.GetString("name")); name != "" {
		return name
	}
	return strings.TrimSpace(rec.GetString("email"))
}
