package main

import (
	"strings"

	"github.com/pocketbase/pocketbase/core"
)

// socialAccess 是单条记录的访问级别,供序列化后的 access 字段与前端色标使用。
type socialAccess string

const (
	// accessOwn 记录属于当前用户(owner),可读可改,可改 visibility。
	accessOwn socialAccess = "own"
	// accessShare 记录被 owner 共享,登录用户可读不可改。
	accessShare socialAccess = "share"
	// accessPublic 记录公开,所有人可读可改。
	accessPublic socialAccess = "public"
)

// visibility 取值需与 pb_schema.json 中 persons/organizations/events 的 select 值一致。
const (
	visibilityPrivate = "private"
	visibilityShare   = "share"
	visibilityPublic  = "public"
)

// effectiveVisibility 返回记录的有效可见性。
// 空值(存量记录或未设置)按 private 处理;未知取值同样按 private 处理(失败即关闭)。
func effectiveVisibility(rec *core.Record) string {
	switch strings.TrimSpace(rec.GetString("visibility")) {
	case visibilityShare:
		return visibilityShare
	case visibilityPublic:
		return visibilityPublic
	default:
		return visibilityPrivate
	}
}

// isRecordOwner 判断 uid 是否为记录的 owner。
// uid 为空(未登录)时一律不认作本人,避免空 uid 命中超管创建的 owner 为空的记录。
func isRecordOwner(rec *core.Record, uid string) bool {
	uid = strings.TrimSpace(uid)
	if uid == "" {
		return false
	}
	return strings.TrimSpace(rec.GetString("owner")) == uid
}

// canViewRecord 报告 uid 是否可查看记录(uid 为已登录用户 id,未登录由 API 层统一 401):
// superuser 与 owner 恒可读;share/public 可读;private 仅 owner。
func canViewRecord(rec *core.Record, uid string, superuser bool) bool {
	if superuser || isRecordOwner(rec, uid) {
		return true
	}

	switch effectiveVisibility(rec) {
	case visibilityPublic, visibilityShare:
		return true
	default:
		return false
	}
}

// canEditRecord 报告 uid 是否可修改(含删除)记录:
// superuser 与 owner 恒可改;public 所有人可改;share/private 非 owner 不可改。
func canEditRecord(rec *core.Record, uid string, superuser bool) bool {
	if superuser || isRecordOwner(rec, uid) {
		return true
	}
	return effectiveVisibility(rec) == visibilityPublic
}

// accessOfRecord 返回 uid 对记录的访问级别:own(owner 或 superuser)/ public / share。
// private 且非 owner 时返回空串:调用方不应把该记录返回给用户(API 层按 404 处理)。
func accessOfRecord(rec *core.Record, uid string, superuser bool) socialAccess {
	if superuser || isRecordOwner(rec, uid) {
		return accessOwn
	}

	switch effectiveVisibility(rec) {
	case visibilityPublic:
		return accessPublic
	case visibilityShare:
		return accessShare
	default:
		return ""
	}
}

// socialVisibilityFilter 返回 PB 列表查询的可见性过滤条件,配合 dbx.Params{"uid": uid} 使用。
// uid 为空(superuser)时返回空串,表示不加权限条件。
// 注意:调用方若把本返回值与其它条件用 && 组合,必须自行加括号包裹,
// 否则 || 的优先级会让权限条件失效(例如 "A && public || owner = {:uid} || share" 会全量泄漏)。
func socialVisibilityFilter(uid string) string {
	if strings.TrimSpace(uid) == "" {
		return ""
	}
	return "visibility = 'public' || owner = {:uid} || visibility = 'share'"
}
