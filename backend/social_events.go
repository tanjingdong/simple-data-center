package main

import (
	"database/sql"
	"errors"
	"fmt"
	"net/http"
	"strconv"
	"strings"

	"github.com/pocketbase/dbx"
	"github.com/pocketbase/pocketbase/core"
	"github.com/pocketbase/pocketbase/tools/search"

	"github.com/s-petr/longhabit/authz"
)

// socialEventsCollection 是 events API 操作的集合名。
const socialEventsCollection = "events"

// 事件列表的分页缺省值与上限。
const (
	socialEventsDefaultPage    = 1
	socialEventsDefaultPerPage = 50
	socialEventsMaxPerPage     = 200
)

// socialEventSort 是事件列表的固定排序:最近发生的在前;
// happen_at 相同时按 created、id 兜底,保证分页结果稳定。
const socialEventSort = "-happen_at,-created,-id"

// socialEmploymentType 是"任职"事件的 type 字段真实值,与前端 EMPLOYMENT_TYPE 常量一致。
// 库里存的是中文「任职」,不是英文 "employment"。
const socialEmploymentType = "任职"

// socialEmploymentQueryValue 是外部查询别名:?type=employment 需要映射到
// socialEmploymentType(任职),否则按字面值过滤会查不到任何真实数据(R9)。
const socialEmploymentQueryValue = "employment"

// socialEventTypeParam 把外部 type 查询值映射为 events.type 的真实值:
// "employment" → socialEmploymentType(任职);其它非空取值保持字面过滤。
func socialEventTypeParam(queryValue string) string {
	if queryValue == socialEmploymentQueryValue {
		return socialEmploymentType
	}
	return queryValue
}

// socialEventProtectedFields 是不能通过 events API 直接写入的键:
//   - owner:任何请求都不可改(创建时由服务端按当前用户设置,更新时保持原值);
//   - visibility:由调用方单独判定权限,不走通用的字段写入路径;
//   - 其余是系统列,写入会被静默忽略或伪造 created/updated。
//
// 业务字段(happen_at/type/summary)不在表里,但 applySocialEventBody
// 仍会按集合真实字段二次校验,等价于对集合字段做白名单。
var socialEventProtectedFields = map[string]bool{
	"id":             true,
	"owner":          true,
	"visibility":     true,
	"updated_by":     true,
	"collectionId":   true,
	"collectionName": true,
	"created":        true,
	"updated":        true,
	"expand":         true,
}

// socialEventViewer 取当前请求的访问主体:superuser 时 uid 为空(表示不加记录权限
// 条件),否则为已登录用户 id。未登录由 authz.RequirePermission 与
// visibleSocialEvent 各自兜底拒绝,这里的空 uid 不代表任何身份的放行。
func socialEventViewer(re *core.RequestEvent) (uid string, superuser bool) {
	if re.HasSuperuserAuth() {
		return "", true
	}
	if re.Auth != nil {
		return re.Auth.Id, false
	}
	return "", false
}

// socialEventTrimmedString 把任意 JSON 值转成去首尾空白的字符串;
// null/缺失转空串,避免 fmt.Sprint(nil) 得到 "<nil>"。
func socialEventTrimmedString(value any) string {
	switch v := value.(type) {
	case nil:
		return ""
	case string:
		return strings.TrimSpace(v)
	default:
		return strings.TrimSpace(fmt.Sprint(v))
	}
}

// isValidVisibility 判定 visibility 是否为 events 集合的三个合法取值。
func isValidVisibility(value string) bool {
	switch value {
	case visibilityPrivate, visibilityShare, visibilityPublic:
		return true
	default:
		return false
	}
}

// applySocialEventBody 把请求体里允许的字段写到记录上:
// 只接受集合真实存在的字段,并跳过 owner/visibility/系统列
// (见 socialEventProtectedFields),避免客户端借通用字段写入越权。
func applySocialEventBody(record *core.Record, body map[string]any) {
	for key, value := range body {
		if socialEventProtectedFields[key] {
			continue
		}
		if record.Collection().Fields.GetByName(key) == nil {
			continue
		}
		record.Set(key, value)
	}
}

// bindSocialEventBody 解析请求体为字段 map。
// 空请求体(BindBody 视为无操作)返回空 map,便于 PATCH 只改单个字段。
func bindSocialEventBody(re *core.RequestEvent) (map[string]any, error) {
	body := map[string]any{}
	if err := re.BindBody(&body); err != nil {
		return nil, re.BadRequestError("请求体解析失败", err)
	}
	return body, nil
}

// visibleSocialEvent 按 {id} 路径参数加载事件并校验可见性:
// 记录不存在与不可见一律 404,避免用 403/404 的差异探测记录是否存在。
//
// R6:本 helper 自己拒绝未登录请求(401),不依赖路由中间件先挡一层。
// 注意 superuser 的 uid 同样是空串,所以判断必须同时看 superuser 标记,
// 不能把空 uid 直接当成超管。
func (app *application) visibleSocialEvent(
	re *core.RequestEvent,
	uid string,
	superuser bool,
) (*core.Record, error) {
	if uid == "" && !superuser {
		return nil, re.UnauthorizedError("需要登录", nil)
	}

	id := re.Request.PathValue("id")
	if id == "" {
		return nil, re.NotFoundError("事件不存在", nil)
	}

	record, err := re.App.FindRecordById(socialEventsCollection, id)
	if err != nil {
		if errors.Is(err, sql.ErrNoRows) {
			return nil, re.NotFoundError("事件不存在", nil)
		}
		re.App.Logger().Error("加载事件失败", "id", id, "error", err.Error())
		return nil, re.InternalServerError("加载事件失败", nil)
	}
	if !canViewRecord(record, uid, superuser) {
		return nil, re.NotFoundError("事件不存在", nil)
	}

	return record, nil
}

// parsePage 解析 page/perPage 查询参数:page 默认 1,perPage 默认 50、上限 200。
// 非法/非正整数值回退默认值(与列表接口"尽量返回数据"的语义一致)。
func parsePage(re *core.RequestEvent) (page, perPage int) {
	page, perPage = socialEventsDefaultPage, socialEventsDefaultPerPage

	query := re.Request.URL.Query()
	if raw := strings.TrimSpace(query.Get("page")); raw != "" {
		if parsed, err := strconv.Atoi(raw); err == nil && parsed > 0 {
			page = parsed
		}
	}
	if raw := strings.TrimSpace(query.Get("perPage")); raw != "" {
		if parsed, err := strconv.Atoi(raw); err == nil && parsed > 0 {
			perPage = parsed
		}
	}
	if perPage > socialEventsMaxPerPage {
		perPage = socialEventsMaxPerPage
	}

	return page, perPage
}

// socialEventTotalPages 返回总页数;空结果返回 0,避免调用方拿到 1 页空数据。
func socialEventTotalPages(total int64, perPage int) int {
	if total <= 0 || perPage <= 0 {
		return 0
	}
	return int((total + int64(perPage) - 1) / int64(perPage))
}

// socialEventListItem 把一条事件记录序列化为列表项,但不解析 ownerName:
// 列表里逐条解析 owner 会形成 N+1 查询,调用方(respondSocialEventPage)统一用
// app.ownerNames 批量解析后回填 ownerName(R5)。
func socialEventListItem(record *core.Record, uid string, superuser bool) map[string]any {
	fields := record.FieldsData()
	out := make(map[string]any, len(fields)+2)
	for key, value := range fields {
		out[key] = value
	}
	out["access"] = string(accessOfRecord(record, uid, superuser))
	out["ownerName"] = ""
	out["updatedByName"] = ""
	return out
}

// socialEventFilter 组装列表查询的初始条件与参数:
// superuser 不拼权限条件;普通用户把 socialVisibilityFilter 整体加括号,
// 避免后续用 && 追加的业务条件被 || 的优先级短路(否则会全量泄漏)。
func socialEventFilter(uid string, superuser bool) ([]string, dbx.Params) {
	if superuser {
		return nil, dbx.Params{}
	}
	return []string{"(" + socialVisibilityFilter(uid) + ")"}, dbx.Params{"uid": uid}
}

// countSocialEvents 用与列表相同的 filter/params 统计总数。
// CountRecords 只接受 dbx.Expression,因此这里用与 FindRecordsByFilter 相同的
// 字段解析器把 PocketBase filter 编译成 SQL 表达式。
func (app *application) countSocialEvents(
	re *core.RequestEvent,
	collection *core.Collection,
	filter string,
	params dbx.Params,
) (int64, error) {
	var exprs []dbx.Expression
	if filter != "" {
		expr, err := search.FilterData(filter).BuildExpr(
			core.NewRecordFieldResolver(re.App, collection, nil, true),
			params,
		)
		if err != nil {
			return 0, err
		}
		exprs = append(exprs, expr)
	}
	return re.App.CountRecords(collection, exprs...)
}

// respondSocialEventPage 执行"先算总数、再取当页"的分页查询,
// 并返回 {items, page, perPage, totalItems, totalPages} 结构。
// ownerName 只查询一次 users 批量回填(R5)。
func (app *application) respondSocialEventPage(
	re *core.RequestEvent,
	filter string,
	params dbx.Params,
	uid string,
	superuser bool,
) error {
	page, perPage := parsePage(re)

	collection, err := re.App.FindCollectionByNameOrId(socialEventsCollection)
	if err != nil {
		re.App.Logger().Error("查找 events 集合失败", "error", err.Error())
		return re.InternalServerError("加载事件列表失败", nil)
	}

	total, err := app.countSocialEvents(re, collection, filter, params)
	if err != nil {
		re.App.Logger().Error("统计事件总数失败", "error", err.Error())
		return re.InternalServerError("加载事件列表失败", nil)
	}

	records, err := re.App.FindRecordsByFilter(
		collection, filter, socialEventSort, perPage, (page-1)*perPage, params,
	)
	if err != nil {
		re.App.Logger().Error("查询事件列表失败", "error", err.Error())
		return re.InternalServerError("加载事件列表失败", nil)
	}

	ownerNames := app.ownerNames(records)

	items := make([]map[string]any, 0, len(records))
	for _, record := range records {
		item := socialEventListItem(record, uid, superuser)
		item["ownerName"] = ownerNames[strings.TrimSpace(record.GetString("owner"))]
		item["updatedByName"] = ownerNames[strings.TrimSpace(record.GetString("updated_by"))]
		items = append(items, item)
	}

	return re.JSON(http.StatusOK, map[string]any{
		"items":      items,
		"page":       page,
		"perPage":    perPage,
		"totalItems": total,
		"totalPages": socialEventTotalPages(total, perPage),
	})
}

// socialEventList 处理 GET /api/social/events:
//   - person=<id> 按 summary 里的 [[p:<id>| 提及过滤;
//   - org=<id>    按 summary 里的 [[o:<id>| 提及过滤;
//   - type=<值>   按 type 字段过滤;type=employment 映射到真实值「任职」,
//     其它取值按字面过滤;
//   - 三者互斥,同时使用返回 400;
//   - 结果按 socialEventSort 排序并分页,只返回当前用户可见事件。
func (app *application) socialEventList(re *core.RequestEvent) error {
	uid, superuser := socialEventViewer(re)

	// R6:列表 handler 自己拒绝未登录请求(401),不依赖路由中间件先挡一层。
	// 否则 socialEventFilter 会给空 uid 拼出 "()" 条件,请求只能靠 filter 解析失败
	// 兜底成 500(失败即开放的一类隐患)。superuser 的 uid 同样是空串,
	// 所以判断必须同时看 superuser 标记。
	if uid == "" && !superuser {
		return re.UnauthorizedError("需要登录", nil)
	}

	query := re.Request.URL.Query()
	personID := strings.TrimSpace(query.Get("person"))
	orgID := strings.TrimSpace(query.Get("org"))
	eventType := strings.TrimSpace(query.Get("type"))

	selected := 0
	for _, value := range []string{personID, orgID, eventType} {
		if value != "" {
			selected++
		}
	}
	if selected > 1 {
		return re.BadRequestError("person、org、type 不能同时使用", nil)
	}

	conditions, params := socialEventFilter(uid, superuser)
	switch {
	case personID != "":
		conditions = append(conditions, "summary ~ {:needle}")
		params["needle"] = "[[p:" + personID + "|"
	case orgID != "":
		conditions = append(conditions, "summary ~ {:needle}")
		params["needle"] = "[[o:" + orgID + "|"
	case eventType != "":
		conditions = append(conditions, "type = {:eventType}")
		params["eventType"] = socialEventTypeParam(eventType)
	}

	return app.respondSocialEventPage(re, strings.Join(conditions, " && "), params, uid, superuser)
}

// socialEventSearch 处理 GET /api/social/events/search?q=...:
// 在可见范围内按 summary 模糊搜索并分页;q 为空时退化为可见事件列表。
func (app *application) socialEventSearch(re *core.RequestEvent) error {
	uid, superuser := socialEventViewer(re)

	// R6:搜索与列表共用 respondSocialEventPage,同样不能依赖路由中间件兜底。
	if uid == "" && !superuser {
		return re.UnauthorizedError("需要登录", nil)
	}

	q := strings.TrimSpace(re.Request.URL.Query().Get("q"))

	conditions, params := socialEventFilter(uid, superuser)
	if q != "" {
		conditions = append(conditions, "summary ~ {:q}")
		params["q"] = q
	}

	return app.respondSocialEventPage(re, strings.Join(conditions, " && "), params, uid, superuser)
}

// socialEventView 处理 GET /api/social/events/{id}:不可见 404。
func (app *application) socialEventView(re *core.RequestEvent) error {
	uid, superuser := socialEventViewer(re)

	record, err := app.visibleSocialEvent(re, uid, superuser)
	if err != nil {
		return err
	}

	return re.JSON(http.StatusOK, app.socialRecordJSON(record, uid, superuser, true))
}

// socialEventCreate 处理 POST /api/social/events:
//   - owner 取当前登录用户,superuser 留空,请求体里的 owner 一律忽略;
//   - visibility 未提交或提交空串(R7)时默认 private,提交值由 select 字段校验;
//   - 返回 200 与序列化后的记录。
func (app *application) socialEventCreate(re *core.RequestEvent) error {
	uid, superuser := socialEventViewer(re)

	collection, err := re.App.FindCollectionByNameOrId(socialEventsCollection)
	if err != nil {
		re.App.Logger().Error("查找 events 集合失败", "error", err.Error())
		return re.InternalServerError("创建事件失败", nil)
	}

	body, err := bindSocialEventBody(re)
	if err != nil {
		return err
	}

	record := core.NewRecord(collection)
	applySocialEventBody(record, body)

	// 显式写入空串而不是跳过 Set,避免响应里出现 owner=null 这种不确定形态。
	record.Set("owner", uid)

	// 可见性必须显式声明:缺失或空串不再隐式补 private——漏传即报错,
	// 避免客户端以为"公开"却被静默写成私有(或反之)。
	visibility := socialEventTrimmedString(body["visibility"])
	if visibility == "" {
		return re.BadRequestError("必须显式声明可见性(private/share/public)", nil)
	}
	if !isValidVisibility(visibility) {
		return re.BadRequestError("可见性取值必须是 private/share/public", nil)
	}
	record.Set("visibility", visibility)
	// 审计字段只认服务端身份:超管(uid 为空)不写,保留原值。
	if uid != "" {
		record.Set("updated_by", uid)
	}

	if err := re.App.Save(record); err != nil {
		return re.BadRequestError("创建事件失败", err)
	}

	return re.JSON(http.StatusOK, app.socialRecordJSON(record, uid, superuser, true))
}

// socialEventUpdate 处理 PATCH /api/social/events/{id}(部分更新):
//   - 不可见 404;可见但不可编辑(share/private 非 owner)403;
//   - owner 恒保持原值,请求体里的 owner 被忽略;
//   - visibility 空字符串视为未提交(R7),不写入、也不触发越权判断;
//   - visibility 仅当提交值与记录当前有效可见性不同且调用方不是 owner/超管时 403。
func (app *application) socialEventUpdate(re *core.RequestEvent) error {
	uid, superuser := socialEventViewer(re)

	record, err := app.visibleSocialEvent(re, uid, superuser)
	if err != nil {
		return err
	}
	if !canEditRecord(record, uid, superuser) {
		return re.ForbiddenError("无权修改该事件", nil)
	}

	body, err := bindSocialEventBody(re)
	if err != nil {
		return err
	}

	if raw, ok := body["visibility"]; ok {
		if submitted := socialEventTrimmedString(raw); submitted != "" {
			if submitted != effectiveVisibility(record) && !superuser && !isRecordOwner(record, uid) {
				return re.ForbiddenError("只有记录所有者可以修改可见性", nil)
			}
			record.Set("visibility", submitted)
		}
	}

	applySocialEventBody(record, body)
	if uid != "" {
		record.Set("updated_by", uid)
	}

	if err := re.App.Save(record); err != nil {
		return re.BadRequestError("更新事件失败", err)
	}

	return re.JSON(http.StatusOK, app.socialRecordJSON(record, uid, superuser, true))
}

// socialEventDelete 处理 DELETE /api/social/events/{id}:
// 不可见 404;可见但不可编辑 403;成功返回 204。
func (app *application) socialEventDelete(re *core.RequestEvent) error {
	uid, superuser := socialEventViewer(re)

	record, err := app.visibleSocialEvent(re, uid, superuser)
	if err != nil {
		return err
	}
	if !canEditRecord(record, uid, superuser) {
		return re.ForbiddenError("无权删除该事件", nil)
	}

	if err := re.App.Delete(record); err != nil {
		return re.BadRequestError("删除事件失败", err)
	}

	return re.NoContent(http.StatusNoContent)
}

// setupSocialEventRoutes 在传入的 ServeEvent 上注册 events 自定义 REST 接口:
//   - GET    /api/social/events         列表(?person=|?org=|?type=employment,分页)
//   - GET    /api/social/events/search  搜索(?q=,分页)
//   - GET    /api/social/events/{id}    详情
//   - POST   /api/social/events         创建
//   - PATCH  /api/social/events/{id}    部分更新
//   - DELETE /api/social/events/{id}    删除
//
// 读接口挂 social.read,写接口挂 social.write;superuser 由 RequirePermission 直接放行。
func (app *application) setupSocialEventRoutes(se *core.ServeEvent) {
	se.Router.GET("/api/social/events", app.socialEventList).
		Bind(authz.RequirePermission("social.read"))

	se.Router.GET("/api/social/events/search", app.socialEventSearch).
		Bind(authz.RequirePermission("social.read"))

	se.Router.GET("/api/social/events/{id}", app.socialEventView).
		Bind(authz.RequirePermission("social.read"))

	se.Router.POST("/api/social/events", app.socialEventCreate).
		Bind(authz.RequirePermission("social.write"))

	se.Router.PATCH("/api/social/events/{id}", app.socialEventUpdate).
		Bind(authz.RequirePermission("social.write"))

	se.Router.DELETE("/api/social/events/{id}", app.socialEventDelete).
		Bind(authz.RequirePermission("social.write"))
}
