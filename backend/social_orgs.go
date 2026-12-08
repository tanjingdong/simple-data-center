package main

import (
	"database/sql"
	"errors"
	"fmt"
	"net/http"
	"strings"

	"github.com/pocketbase/dbx"
	"github.com/pocketbase/pocketbase/core"

	"github.com/s-petr/longhabit/authz"
)

// socialOrganizationsCollection 是 organizations API 操作的集合名。
const socialOrganizationsCollection = "organizations"

// socialOrganizationProtectedFields 是不能通过 organizations API 直接写入的键:
//   - owner:任何请求都不可改(创建时由服务端按当前用户设置,更新时保持原值);
//   - visibility:由调用方单独判定权限,不走通用的字段写入路径;
//   - 其余是系统列,写入会被静默忽略或伪造 created/updated。
//
// 业务字段(name/search_text/importance_level)不在表里,但 applySocialOrgBody
// 仍会按集合真实字段二次校验,等价于对集合字段做白名单。
var socialOrganizationProtectedFields = map[string]bool{
	"id":             true,
	"owner":          true,
	"visibility":     true,
	"collectionId":   true,
	"collectionName": true,
	"created":        true,
	"updated":        true,
	"expand":         true,
}

// socialOrgViewer 取当前请求的访问主体:superuser 时 uid 为空(表示不加记录权限
// 条件),否则为已登录用户 id。未登录由 authz.RequirePermission 与
// visibleSocialOrg 各自兜底拒绝,这里的空 uid 不代表任何身份的放行。
func socialOrgViewer(re *core.RequestEvent) (uid string, superuser bool) {
	if re.HasSuperuserAuth() {
		return "", true
	}
	if re.Auth != nil {
		return re.Auth.Id, false
	}
	return "", false
}

// socialOrgTrimmedString 把任意 JSON 值转成去首尾空白的字符串;
// null/缺失转空串,避免 fmt.Sprint(nil) 得到 "<nil>"。
func socialOrgTrimmedString(value any) string {
	switch v := value.(type) {
	case nil:
		return ""
	case string:
		return strings.TrimSpace(v)
	default:
		return strings.TrimSpace(fmt.Sprint(v))
	}
}

// applySocialOrgBody 把请求体里允许的字段写到记录上:
// 只接受集合真实存在的字段,并跳过 owner/visibility/系统列
// (见 socialOrganizationProtectedFields),避免客户端借通用字段写入越权。
func applySocialOrgBody(record *core.Record, body map[string]any) {
	for key, value := range body {
		if socialOrganizationProtectedFields[key] {
			continue
		}
		if record.Collection().Fields.GetByName(key) == nil {
			continue
		}
		record.Set(key, value)
	}
}

// bindSocialOrgBody 解析请求体为字段 map。
// 空请求体(BindBody 视为无操作)返回空 map,便于 PATCH 只改单个字段。
func bindSocialOrgBody(re *core.RequestEvent) (map[string]any, error) {
	body := map[string]any{}
	if err := re.BindBody(&body); err != nil {
		return nil, re.BadRequestError("请求体解析失败", err)
	}
	return body, nil
}

// visibleSocialOrg 按 {id} 路径参数加载组织并校验可见性:
// 记录不存在与不可见一律 404,避免用 403/404 的差异探测记录是否存在。
//
// R6:本 helper 自己拒绝未登录请求(401),不依赖路由中间件先挡一层。
// 注意 superuser 的 uid 同样是空串,所以判断必须同时看 superuser 标记,
// 不能把空 uid 直接当成超管。
func (app *application) visibleSocialOrg(
	re *core.RequestEvent,
	uid string,
	superuser bool,
) (*core.Record, error) {
	if uid == "" && !superuser {
		return nil, re.UnauthorizedError("需要登录", nil)
	}

	id := re.Request.PathValue("id")
	if id == "" {
		return nil, re.NotFoundError("组织不存在", nil)
	}

	record, err := re.App.FindRecordById(socialOrganizationsCollection, id)
	if err != nil {
		if errors.Is(err, sql.ErrNoRows) {
			return nil, re.NotFoundError("组织不存在", nil)
		}
		re.App.Logger().Error("加载组织失败", "id", id, "error", err.Error())
		return nil, re.InternalServerError("加载组织失败", nil)
	}
	if !canViewRecord(record, uid, superuser) {
		return nil, re.NotFoundError("组织不存在", nil)
	}

	return record, nil
}

// socialOrgListItem 把一条组织记录序列化为列表项,但不解析 ownerName:
// 列表里逐条解析 owner 会形成 N+1 查询,调用方(socialOrgList)统一用
// app.ownerNames 批量解析后回填 ownerName(R5)。
func socialOrgListItem(record *core.Record, uid string, superuser bool) map[string]any {
	fields := record.FieldsData()
	out := make(map[string]any, len(fields)+2)
	for key, value := range fields {
		out[key] = value
	}
	out["access"] = string(accessOfRecord(record, uid, superuser))
	out["ownerName"] = ""
	return out
}

// socialOrgList 处理 GET /api/social/organizations:返回当前用户可见的全部组织。
// superuser 不拼权限条件;ownerName 只查询一次 users 批量回填(R5)。
func (app *application) socialOrgList(re *core.RequestEvent) error {
	uid, superuser := socialOrgViewer(re)

	// R6:列表 handler 自己拒绝未登录请求(401),不依赖路由中间件先挡一层。
	// 否则 socialVisibilityFilter 收到空 uid 会返回空串,列表退化成全量(失败即开放)。
	// 注意 superuser 的 uid 同样是空串,所以判断必须同时看 superuser 标记。
	if uid == "" && !superuser {
		return re.UnauthorizedError("需要登录", nil)
	}

	// socialVisibilityFilter 在 uid 为空时返回空串;显式区分 superuser 是为了
	// 不依赖"uid 为空即超管"的隐含约定。
	filter := ""
	params := dbx.Params{}
	if !superuser {
		filter = socialVisibilityFilter(uid)
		params["uid"] = uid
	}

	records, err := re.App.FindRecordsByFilter(socialOrganizationsCollection, filter, "", 0, 0, params)
	if err != nil {
		re.App.Logger().Error("查询组织列表失败", "error", err.Error())
		return re.InternalServerError("加载组织列表失败", nil)
	}

	ownerNames := app.ownerNames(records)

	items := make([]map[string]any, 0, len(records))
	for _, record := range records {
		item := socialOrgListItem(record, uid, superuser)
		item["ownerName"] = ownerNames[strings.TrimSpace(record.GetString("owner"))]
		items = append(items, item)
	}

	return re.JSON(http.StatusOK, map[string]any{"items": items})
}

// socialOrgView 处理 GET /api/social/organizations/{id}:不可见 404。
func (app *application) socialOrgView(re *core.RequestEvent) error {
	uid, superuser := socialOrgViewer(re)

	record, err := app.visibleSocialOrg(re, uid, superuser)
	if err != nil {
		return err
	}

	return re.JSON(http.StatusOK, app.socialRecordJSON(record, uid, superuser, true))
}

// socialOrgCreate 处理 POST /api/social/organizations:
//   - owner 取当前登录用户,superuser 留空,请求体里的 owner 一律忽略;
//   - visibility 必须显式提交(private/share/public),缺失、空串或非法一律 400;
//   - 返回 200 与序列化后的记录。
func (app *application) socialOrgCreate(re *core.RequestEvent) error {
	uid, superuser := socialOrgViewer(re)

	collection, err := re.App.FindCollectionByNameOrId(socialOrganizationsCollection)
	if err != nil {
		re.App.Logger().Error("查找 organizations 集合失败", "error", err.Error())
		return re.InternalServerError("创建组织失败", nil)
	}

	body, err := bindSocialOrgBody(re)
	if err != nil {
		return err
	}

	record := core.NewRecord(collection)
	applySocialOrgBody(record, body)

	// 显式写入空串而不是跳过 Set,避免响应里出现 owner=null 这种不确定形态。
	record.Set("owner", uid)

	submitted := ""
	if raw, ok := body["visibility"]; ok {
		submitted = socialOrgTrimmedString(raw)
	}
	if submitted == "" {
		return re.BadRequestError("必须显式声明可见性(private/share/public)", nil)
	}
	if !isValidVisibility(submitted) {
		return re.BadRequestError("可见性取值必须是 private/share/public", nil)
	}
	record.Set("visibility", submitted)

	if err := re.App.Save(record); err != nil {
		return re.BadRequestError("创建组织失败", err)
	}

	return re.JSON(http.StatusOK, app.socialRecordJSON(record, uid, superuser, true))
}

// socialOrgUpdate 处理 PATCH /api/social/organizations/{id}(部分更新):
//   - 不可见 404;可见但不可编辑(share/private 非 owner)403;
//   - owner 恒保持原值,请求体里的 owner 被忽略;
//   - visibility 空字符串视为未提交(R7),不写入、也不触发越权判断;
//   - visibility 仅当提交值与记录当前有效可见性不同且调用方不是 owner/超管时 403。
func (app *application) socialOrgUpdate(re *core.RequestEvent) error {
	uid, superuser := socialOrgViewer(re)

	record, err := app.visibleSocialOrg(re, uid, superuser)
	if err != nil {
		return err
	}
	if !canEditRecord(record, uid, superuser) {
		return re.ForbiddenError("无权修改该组织", nil)
	}

	body, err := bindSocialOrgBody(re)
	if err != nil {
		return err
	}

	if raw, ok := body["visibility"]; ok {
		if submitted := socialOrgTrimmedString(raw); submitted != "" {
			if submitted != effectiveVisibility(record) && !superuser && !isRecordOwner(record, uid) {
				return re.ForbiddenError("只有记录所有者可以修改可见性", nil)
			}
			record.Set("visibility", submitted)
		}
	}

	applySocialOrgBody(record, body)

	if err := re.App.Save(record); err != nil {
		return re.BadRequestError("更新组织失败", err)
	}

	return re.JSON(http.StatusOK, app.socialRecordJSON(record, uid, superuser, true))
}

// socialOrgDelete 处理 DELETE /api/social/organizations/{id}:
// 不可见 404;可见但不可编辑 403;成功返回 204。
func (app *application) socialOrgDelete(re *core.RequestEvent) error {
	uid, superuser := socialOrgViewer(re)

	record, err := app.visibleSocialOrg(re, uid, superuser)
	if err != nil {
		return err
	}
	if !canEditRecord(record, uid, superuser) {
		return re.ForbiddenError("无权删除该组织", nil)
	}

	if err := re.App.Delete(record); err != nil {
		return re.BadRequestError("删除组织失败", err)
	}

	return re.NoContent(http.StatusNoContent)
}

// setupSocialOrgRoutes 在传入的 ServeEvent 上注册 organizations 自定义 REST 接口:
//   - GET    /api/social/organizations       列表
//   - GET    /api/social/organizations/{id}  详情
//   - POST   /api/social/organizations       创建
//   - PATCH  /api/social/organizations/{id}  部分更新
//   - DELETE /api/social/organizations/{id}  删除
//
// 读接口挂 social.read,写接口挂 social.write;superuser 由 RequirePermission 直接放行。
func (app *application) setupSocialOrgRoutes(se *core.ServeEvent) {
	se.Router.GET("/api/social/organizations", app.socialOrgList).
		Bind(authz.RequirePermission("social.read"))

	se.Router.GET("/api/social/organizations/{id}", app.socialOrgView).
		Bind(authz.RequirePermission("social.read"))

	se.Router.POST("/api/social/organizations", app.socialOrgCreate).
		Bind(authz.RequirePermission("social.write"))

	se.Router.PATCH("/api/social/organizations/{id}", app.socialOrgUpdate).
		Bind(authz.RequirePermission("social.write"))

	se.Router.DELETE("/api/social/organizations/{id}", app.socialOrgDelete).
		Bind(authz.RequirePermission("social.write"))
}
