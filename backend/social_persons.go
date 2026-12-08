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

// socialPersonsCollection 是 persons API 操作的集合名。
const socialPersonsCollection = "persons"

// socialPersonProtectedFields 是不能通过 persons API 直接写入的键:
//   - owner:任何请求都不可改(创建时由服务端按当前用户设置,更新时保持原值);
//   - visibility:由调用方单独判定权限,不走通用的字段写入路径;
//   - 其余是系统列,写入会被静默忽略或伪造 created/updated。
var socialPersonProtectedFields = map[string]bool{
	"id":             true,
	"owner":          true,
	"visibility":     true,
	"collectionId":   true,
	"collectionName": true,
	"created":        true,
	"updated":        true,
	"expand":         true,
}

// socialPersonViewer 取当前请求的访问主体:superuser 时 uid 为空(表示不加记录权限
// 条件),否则为已登录用户 id。未登录由 authz.RequirePermission 统一返回 401,
// 这里的空 uid 只是防御式兜底。
func socialPersonViewer(re *core.RequestEvent) (uid string, superuser bool) {
	if re.HasSuperuserAuth() {
		return "", true
	}
	if re.Auth != nil {
		return re.Auth.Id, false
	}
	return "", false
}

// socialPersonTrimmedString 把任意 JSON 值转成去首尾空白的字符串;
// null/缺失转空串,避免 fmt.Sprint(nil) 得到 "<nil>"。
func socialPersonTrimmedString(value any) string {
	switch v := value.(type) {
	case nil:
		return ""
	case string:
		return strings.TrimSpace(v)
	default:
		return strings.TrimSpace(fmt.Sprint(v))
	}
}

// applySocialPersonBody 把请求体里允许的字段写到记录上:
// 只接受集合真实存在的字段,并跳过 owner/visibility/系统列
// (见 socialPersonProtectedFields),避免客户端借通用字段写入越权。
func applySocialPersonBody(record *core.Record, body map[string]any) {
	for key, value := range body {
		if socialPersonProtectedFields[key] {
			continue
		}
		if record.Collection().Fields.GetByName(key) == nil {
			continue
		}
		record.Set(key, value)
	}
}

// bindSocialPersonBody 解析请求体为字段 map。
// 空请求体(BindBody 视为无操作)返回空 map,便于 PATCH 只改单个字段。
func bindSocialPersonBody(re *core.RequestEvent) (map[string]any, error) {
	body := map[string]any{}
	if err := re.BindBody(&body); err != nil {
		return nil, re.BadRequestError("请求体解析失败", err)
	}
	return body, nil
}

// visibleSocialPerson 按 {id} 路径参数加载联系人并校验可见性:
// 记录不存在与不可见一律 404,避免用 403/404 的差异探测记录是否存在。
//
// R6:本 helper 自己拒绝未登录请求(401),不依赖路由中间件先挡一层。
// 注意 superuser 的 uid 同样是空串,所以判断必须同时看 superuser 标记,
// 不能把空 uid 直接当成超管。
func (app *application) visibleSocialPerson(
	re *core.RequestEvent,
	uid string,
	superuser bool,
) (*core.Record, error) {
	if uid == "" && !superuser {
		return nil, re.UnauthorizedError("需要登录", nil)
	}

	id := re.Request.PathValue("id")
	if id == "" {
		return nil, re.NotFoundError("联系人不存在", nil)
	}

	record, err := re.App.FindRecordById(socialPersonsCollection, id)
	if err != nil {
		if errors.Is(err, sql.ErrNoRows) {
			return nil, re.NotFoundError("联系人不存在", nil)
		}
		re.App.Logger().Error("加载联系人失败", "id", id, "error", err.Error())
		return nil, re.InternalServerError("加载联系人失败", nil)
	}
	if !canViewRecord(record, uid, superuser) {
		return nil, re.NotFoundError("联系人不存在", nil)
	}

	return record, nil
}

// socialPersonListItem 把一条联系人记录序列化为列表项:不下发 id_card。
//
// 与 socialRecordJSON 的差别只在 ownerName:列表里逐条解析 owner 会形成 N+1 查询,
// 所以这里留空,由调用方(socialPersonList)用 app.ownerNames 批量解析后回填。
func socialPersonListItem(record *core.Record, uid string, superuser bool) map[string]any {
	fields := record.FieldsData()
	out := make(map[string]any, len(fields)+2)
	for key, value := range fields {
		out[key] = value
	}
	// 列表不返回 id_card(与 socialRecordJSON 的 includeSensitive=false 一致)。
	delete(out, "id_card")
	out["access"] = string(accessOfRecord(record, uid, superuser))
	out["ownerName"] = ""
	return out
}

// socialPersonList 处理 GET /api/social/persons:返回当前用户可见的全部联系人。
// 列表项不下发 id_card;superuser 不拼权限条件;ownerName 只查询一次 users 批量回填。
func (app *application) socialPersonList(re *core.RequestEvent) error {
	uid, superuser := socialPersonViewer(re)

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

	records, err := re.App.FindRecordsByFilter(socialPersonsCollection, filter, "", 0, 0, params)
	if err != nil {
		re.App.Logger().Error("查询联系人列表失败", "error", err.Error())
		return re.InternalServerError("加载联系人列表失败", nil)
	}

	ownerNames := app.ownerNames(records)

	items := make([]map[string]any, 0, len(records))
	for _, record := range records {
		item := socialPersonListItem(record, uid, superuser)
		item["ownerName"] = ownerNames[strings.TrimSpace(record.GetString("owner"))]
		items = append(items, item)
	}

	return re.JSON(http.StatusOK, map[string]any{"items": items})
}

// socialPersonView 处理 GET /api/social/persons/{id}:
// 详情用 includeSensitive=true 序列化(解密 id_card);不可见 404。
func (app *application) socialPersonView(re *core.RequestEvent) error {
	uid, superuser := socialPersonViewer(re)

	record, err := app.visibleSocialPerson(re, uid, superuser)
	if err != nil {
		return err
	}

	return re.JSON(http.StatusOK, app.socialRecordJSON(record, uid, superuser, true))
}

// socialPersonCreate 处理 POST /api/social/persons:
//   - owner 取当前登录用户,superuser 留空,请求体里的 owner 一律忽略;
//   - visibility 必须显式提交(private/share/public),缺失或非法一律 400;
//   - 返回 200 与序列化后的记录。
func (app *application) socialPersonCreate(re *core.RequestEvent) error {
	uid, superuser := socialPersonViewer(re)

	collection, err := re.App.FindCollectionByNameOrId(socialPersonsCollection)
	if err != nil {
		re.App.Logger().Error("查找 persons 集合失败", "error", err.Error())
		return re.InternalServerError("创建联系人失败", nil)
	}

	body, err := bindSocialPersonBody(re)
	if err != nil {
		return err
	}

	record := core.NewRecord(collection)
	applySocialPersonBody(record, body)

	// 显式写入空串而不是跳过 Set,避免响应里出现 owner=null 这种不确定形态。
	record.Set("owner", uid)
	submitted := ""
	if raw, ok := body["visibility"]; ok {
		submitted = socialPersonTrimmedString(raw)
	}
	if submitted == "" {
		return re.BadRequestError("必须显式声明可见性(private/share/public)", nil)
	}
	if !isValidVisibility(submitted) {
		return re.BadRequestError("可见性取值必须是 private/share/public", nil)
	}
	record.Set("visibility", submitted)

	if err := re.App.Save(record); err != nil {
		return re.BadRequestError("创建联系人失败", err)
	}

	return re.JSON(http.StatusOK, app.socialRecordJSON(record, uid, superuser, true))
}

// socialPersonUpdate 处理 PATCH /api/social/persons/{id}(部分更新):
//   - 不可见 404;可见但不可编辑(share/private 非 owner)403;
//   - owner 恒保持原值,请求体里的 owner 被忽略;
//   - visibility 空字符串视为未提交(R7),不写入、也不触发越权判断;
//   - visibility 仅当提交值与记录当前有效可见性不同且调用方不是 owner/超管时 403。
func (app *application) socialPersonUpdate(re *core.RequestEvent) error {
	uid, superuser := socialPersonViewer(re)

	record, err := app.visibleSocialPerson(re, uid, superuser)
	if err != nil {
		return err
	}
	if !canEditRecord(record, uid, superuser) {
		return re.ForbiddenError("无权修改该联系人", nil)
	}

	body, err := bindSocialPersonBody(re)
	if err != nil {
		return err
	}

	if raw, ok := body["visibility"]; ok {
		if submitted := socialPersonTrimmedString(raw); submitted != "" {
			if submitted != effectiveVisibility(record) && !superuser && !isRecordOwner(record, uid) {
				return re.ForbiddenError("只有记录所有者可以修改可见性", nil)
			}
			record.Set("visibility", submitted)
		}
	}

	applySocialPersonBody(record, body)

	if err := re.App.Save(record); err != nil {
		return re.BadRequestError("更新联系人失败", err)
	}

	return re.JSON(http.StatusOK, app.socialRecordJSON(record, uid, superuser, true))
}

// socialPersonDelete 处理 DELETE /api/social/persons/{id}:
// 不可见 404;可见但不可编辑 403;成功返回 204。
func (app *application) socialPersonDelete(re *core.RequestEvent) error {
	uid, superuser := socialPersonViewer(re)

	record, err := app.visibleSocialPerson(re, uid, superuser)
	if err != nil {
		return err
	}
	if !canEditRecord(record, uid, superuser) {
		return re.ForbiddenError("无权删除该联系人", nil)
	}

	if err := re.App.Delete(record); err != nil {
		return re.BadRequestError("删除联系人失败", err)
	}

	return re.NoContent(http.StatusNoContent)
}

// setupSocialPersonRoutes 在传入的 ServeEvent 上注册 persons 自定义 REST 接口:
//   - GET    /api/social/persons       列表(不含 id_card)
//   - GET    /api/social/persons/{id}  详情(解密 id_card)
//   - POST   /api/social/persons       创建
//   - PATCH  /api/social/persons/{id}  部分更新
//   - DELETE /api/social/persons/{id}  删除
//
// 读接口挂 social.read,写接口挂 social.write;superuser 由 RequirePermission 直接放行。
func (app *application) setupSocialPersonRoutes(se *core.ServeEvent) {
	se.Router.GET("/api/social/persons", app.socialPersonList).
		Bind(authz.RequirePermission("social.read"))

	se.Router.GET("/api/social/persons/{id}", app.socialPersonView).
		Bind(authz.RequirePermission("social.read"))

	se.Router.POST("/api/social/persons", app.socialPersonCreate).
		Bind(authz.RequirePermission("social.write"))

	se.Router.PATCH("/api/social/persons/{id}", app.socialPersonUpdate).
		Bind(authz.RequirePermission("social.write"))

	se.Router.DELETE("/api/social/persons/{id}", app.socialPersonDelete).
		Bind(authz.RequirePermission("social.write"))
}
