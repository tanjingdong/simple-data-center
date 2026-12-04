package main

import (
	"database/sql"
	"errors"
	"fmt"
	"net/http"
	"regexp"
	"strconv"
	"strings"
	"time"

	"github.com/pocketbase/dbx"
	"github.com/pocketbase/pocketbase/apis"
	"github.com/pocketbase/pocketbase/core"
	"github.com/pocketbase/pocketbase/tools/router"

	"github.com/s-petr/longhabit/authz"
)

// mergeKind 标识参与合并的 PIM 集合。
type mergeKind string

const (
	mergeKindPersons       mergeKind = "persons"
	mergeKindOrganizations mergeKind = "organizations"
)

// mergeRule 是单字段合并规则(见设计 §6.1)。
type mergeRule int

const (
	ruleSame   mergeRule = iota // 身份列:永远取 A 的写法,不拼接
	ruleText                    // 文本:一侧为空取另一侧,不同则 A,B 拼接
	ruleTag                     // 标签集合:按元素去重后拼接
	rulePick                    // 单值:优先 A,为空取 B
	ruleNumber                  // 数字单值:优先 A,0 视为未设置
)

// fieldSpec 描述一个参与合并的字段及其规则。
type fieldSpec struct {
	name string
	rule mergeRule
}

// personMergeFieldSpecs 是联系人合并的字段白名单与顺序(前端预览按此顺序渲染)。
var personMergeFieldSpecs = []fieldSpec{
	{"last_name", ruleSame},
	{"first_name", ruleSame},
	{"nickname", ruleText},
	{"gender", rulePick},
	{"birthday", rulePick},
	{"id_card", rulePick},
	{"ethnicity", ruleText},
	{"blood_type", rulePick},
	{"zodiac", ruleText},
	{"native_place", ruleText},
	{"birth_place", ruleText},
	{"political_status", ruleText},
	{"person_tags", ruleTag},
	{"social_tags", ruleTag},
	{"legal_info", ruleText},
	{"mobile", ruleText},
	{"office_phone", ruleText},
	{"email", ruleText},
	{"office_address", ruleText},
	{"home_address", ruleText},
	{"trust_level", ruleNumber},
	{"interests", ruleText},
	{"children_info", ruleText},
	{"taboo", ruleText},
	{"concern", ruleText},
	{"graduate_school", ruleText},
	{"degree", rulePick},
	{"major", ruleText},
	{"continuing_edu", ruleText},
}

// organizationMergeFieldSpecs 是组织合并的字段白名单与顺序。
var organizationMergeFieldSpecs = []fieldSpec{
	{"name", ruleSame},
	{"type", ruleText},
	{"importance_level", ruleNumber},
	{"phone", ruleText},
	{"email", ruleText},
	{"map", rulePick},
	{"address", ruleText},
	{"notes", ruleText},
}

// mergeText 按文本规则合并:A 侧在前;一侧为空取另一侧,相同只留一份,
// 不同则用半角逗号拼接。不做 trim,避免改写用户录入。
func mergeText(a, b string) string {
	switch {
	case a == "":
		return b
	case b == "":
		return a
	case a == b:
		return a
	default:
		return a + "," + b
	}
}

// splitTagList 按半角逗号拆分标签,去掉首尾空白与空项(不负责去重)。
func splitTagList(value string) []string {
	raw := strings.Split(value, ",")
	parts := make([]string, 0, len(raw))
	for _, part := range raw {
		if part = strings.TrimSpace(part); part != "" {
			parts = append(parts, part)
		}
	}
	return parts
}

// mergeTagText 把两侧标签按出现顺序去重后拼接(A 的元素在前、B 在后),
// 避免同一标签出现两次导致标签池计数翻倍。
func mergeTagText(a, b string) string {
	seen := make(map[string]struct{})
	merged := make([]string, 0)
	for _, value := range []string{a, b} {
		for _, tag := range splitTagList(value) {
			if _, ok := seen[tag]; ok {
				continue
			}
			seen[tag] = struct{}{}
			merged = append(merged, tag)
		}
	}
	return strings.Join(merged, ",")
}

// samePersonName 判断两种录入边界下的姓名是否为同一人:
// 「姓+名」拼接形态相等,或「名 空格 姓」形态相等。
// 与前端合并资格(merge-eligibility.ts)同口径:四个姓名部件都必须非空——
// 后端合并请求本来就拒绝缺姓/名,前端不应为这类记录提供合并入口。
func samePersonName(aLast, aFirst, bLast, bFirst string) bool {
	if aLast == "" || aFirst == "" || bLast == "" || bFirst == "" {
		return false
	}
	return aLast+aFirst == bLast+bFirst || aFirst+" "+aLast == bFirst+" "+bLast
}

// sameOrganizationName 判断组织名称是否为同一:去首尾空白后相等,且 A 侧非空。
func sameOrganizationName(a, b string) bool {
	a = strings.TrimSpace(a)
	return a != "" && a == strings.TrimSpace(b)
}

// chooseSurvivor 按创建时间选保留者:更早的那条保留;时间相同时保留正在编辑的记录。
func chooseSurvivor(aCreated, bCreated time.Time, editingID, otherID string) (survivorID string, survivorIsEditing bool) {
	switch {
	case aCreated.Before(bCreated):
		return editingID, true
	case bCreated.Before(aCreated):
		return otherID, false
	default:
		return editingID, true
	}
}

// eventTokenPattern 匹配事件摘要中的人/组织 token:[[p:<15 位 id>|label]] 或 [[o:...]]。
var eventTokenPattern = regexp.MustCompile(`\[\[(p|o):([a-z0-9]{15})\|([^\]]*)\]\]`)

// rewriteEventSummary 只把匹配 kind 且 id == oldID 的 token 换成 newID,
// 保留原 label 与每一次出现:删 token 会截断用户叙述,同一人出现两次是合并前的事实。
func rewriteEventSummary(summary, kind, oldID, newID string) string {
	return eventTokenPattern.ReplaceAllStringFunc(summary, func(token string) string {
		m := eventTokenPattern.FindStringSubmatch(token)
		if m[1] != kind || m[2] != oldID {
			return token
		}
		return "[[" + kind + ":" + newID + "|" + m[3] + "]]"
	})
}

// formString 从 A 侧表单值取字符串;缺失或为 nil 时返回空串。
func formString(fields map[string]any, key string) string {
	value, ok := fields[key]
	if !ok || value == nil {
		return ""
	}
	if text, ok := value.(string); ok {
		return text
	}
	return fmt.Sprint(value)
}

// formInt 从 A 侧表单值取整数;兼容 JSON 数字解码出的 float64 与数字字符串。
func formInt(fields map[string]any, key string) int {
	value, ok := fields[key]
	if !ok || value == nil {
		return 0
	}
	switch v := value.(type) {
	case int:
		return v
	case float64:
		return int(v)
	case string:
		if i, err := strconv.Atoi(strings.TrimSpace(v)); err == nil {
			return i
		}
	}
	return 0
}

// displayField 把字段原始值转成预览展示串:日期只取 yyyy-MM-dd。
func displayField(name, value string) string {
	if name == "birthday" && len(value) > 10 {
		return value[:10]
	}
	return value
}

// displayNumber 把数字字段转成展示串;0 表示未设置,展示为空。
func displayNumber(value int) string {
	if value == 0 {
		return ""
	}
	return strconv.Itoa(value)
}

// mergedField 是一个字段的合并结果:value 为落库值,其余为预览展示值。
type mergedField struct {
	key           string
	value         any
	aDisplay      string
	bDisplay      string
	resultDisplay string
	rule          string
}

// mergeRuleName 给出预览用的规则标签(按结果判定):两边展示相等或身份列 → same;
// A 空 → pick-b;B 空 → pick-a;文本 → concat;标签 → tag;单值/数字 → pick-a。
func mergeRuleName(rule mergeRule, aDisplay, bDisplay string) string {
	switch {
	case rule == ruleSame || aDisplay == bDisplay:
		return "same"
	case aDisplay == "":
		return "pick-b"
	case bDisplay == "":
		return "pick-a"
	case rule == ruleText:
		return "concat"
	case rule == ruleTag:
		return "tag"
	default:
		return "pick-a"
	}
}

// mergeFieldSpecs 返回指定集合的字段白名单;未知类型返回错误。
func mergeFieldSpecs(kind mergeKind) ([]fieldSpec, error) {
	switch kind {
	case mergeKindPersons:
		return personMergeFieldSpecs, nil
	case mergeKindOrganizations:
		return organizationMergeFieldSpecs, nil
	default:
		return nil, fmt.Errorf("未知的合并类型: %q", kind)
	}
}

// mergeRecord 按字段规则合成 A 侧表单值与 B 侧数据库记录,返回逐字段结果。
// A 是正在编辑的请求值,B 是对方记录;B 集合缺少某字段时按空值处理(测试用小集合)。
func mergeRecord(kind mergeKind, aFields map[string]any, b *core.Record) ([]mergedField, error) {
	specs, err := mergeFieldSpecs(kind)
	if err != nil {
		return nil, err
	}

	merged := make([]mergedField, 0, len(specs))
	for _, spec := range specs {
		merged = append(merged, mergeField(kind, spec, aFields, b))
	}
	return merged, nil
}

// mergeField 按单字段规则合成 A/B 值并生成预览展示串。
func mergeField(kind mergeKind, spec fieldSpec, aFields map[string]any, b *core.Record) mergedField {
	if spec.rule == ruleNumber {
		a := formInt(aFields, spec.name)
		bValue := b.GetInt(spec.name)
		value := a
		if a == 0 {
			value = bValue
		}
		field := mergedField{
			key:           spec.name,
			value:         value,
			aDisplay:      displayNumber(a),
			bDisplay:      displayNumber(bValue),
			resultDisplay: displayNumber(value),
		}
		field.rule = mergeRuleName(spec.rule, field.aDisplay, field.bDisplay)
		return field
	}

	a := formString(aFields, spec.name)
	bValue := b.GetString(spec.name)
	if spec.name == "id_card" {
		bValue = decryptIdCard(bValue)
	}

	field := mergedField{
		key:      spec.name,
		aDisplay: displayField(spec.name, a),
		bDisplay: displayField(spec.name, bValue),
	}
	switch spec.rule {
	case ruleText:
		field.value = mergeText(a, bValue)
	case ruleTag:
		field.value = mergeTagText(a, bValue)
	case ruleSame:
		field.value = a
		if kind == mergeKindOrganizations {
			field.value = strings.TrimSpace(a)
		}
	default: // rulePick
		field.value = a
		if a == "" {
			field.value = bValue
		}
	}

	switch value := field.value.(type) {
	case int:
		field.resultDisplay = displayNumber(value)
	case string:
		field.resultDisplay = displayField(spec.name, value)
	}
	field.rule = mergeRuleName(spec.rule, field.aDisplay, field.bDisplay)
	return field
}

// ---- 合并预览与事务接口 ----

// mergeRequest 是两个合并接口共用的请求体。
// Fields 是 A 侧(正在编辑的表单)当前值,只按字段白名单读取,
// search_text/created/updated/id 等系统列一律忽略。
type mergeRequest struct {
	Kind      mergeKind      `json:"kind"`
	EditingID string         `json:"editingId"`
	OtherID   string         `json:"otherId"`
	Fields    map[string]any `json:"fields"`
}

// mergeFieldPreview 是预览中的一行字段结果;展示值均为字符串。
type mergeFieldPreview struct {
	Key    string `json:"key"`
	A      string `json:"a"`
	B      string `json:"b"`
	Result string `json:"result"`
	Rule   string `json:"rule"`
}

// mergePreview 是 POST /api/social/merge/preview 的响应体。
type mergePreview struct {
	Kind              mergeKind `json:"kind"`
	SurvivorID        string    `json:"survivorId"`
	SurvivorIsEditing bool      `json:"survivorIsEditing"`
	DeletedID         string    `json:"deletedId"`
	// 创建时间(RFC3339)供前端在对话框里展示「保留哪条(创建时间)、删除哪条」
	SurvivorCreated string `json:"survivorCreated"`
	DeletedCreated  string `json:"deletedCreated"`
	// 保留者的结果归属:合并只改字段,不改变 owner/visibility,前端据此展示合并后归谁所有。
	// survivorOwnerName 是 owner 的显示名(与列表/详情同口径:name 优先,空则 email);
	// owner 为空(如超管创建)或 owner 用户已删除时为空串。
	SurvivorOwner      string              `json:"survivorOwner"`
	SurvivorOwnerName  string              `json:"survivorOwnerName"`
	SurvivorVisibility string              `json:"survivorVisibility"`
	Fields             []mergeFieldPreview `json:"fields"`
}

// mergeCommitResponse 是 POST /api/social/merge 的响应体。
type mergeCommitResponse struct {
	SurvivorID string `json:"survivorId"`
}

// mergeBadRequestError 表示请求本身不可用(kind/id/记录/姓名不合法),
// 路由层把它映射为 400;其余错误(数据库故障等)按 500 返回。
type mergeBadRequestError struct {
	message string
}

func (e *mergeBadRequestError) Error() string {
	return e.message
}

// badMergeRequest 构造带中文说明的请求错误。
func badMergeRequest(format string, args ...any) error {
	return &mergeBadRequestError{message: fmt.Sprintf(format, args...)}
}

// mergeIDPattern 匹配 PocketBase 默认的 15 位记录 ID。
var mergeIDPattern = regexp.MustCompile(`^[a-z0-9]{15}$`)

// mergeCollection 返回合并 kind 对应的集合名。
func mergeCollection(kind mergeKind) string {
	if kind == mergeKindOrganizations {
		return "organizations"
	}
	return "persons"
}

// loadMergeRecords 校验 kind 与两个 id 的形状并加载记录,返回编辑侧(A)与对方(B)。
// 不含姓名/名称业务规则:姓名/名称校验在鉴权之后执行,避免向无权用户泄漏两条记录的
// 姓名是否匹配。
//
// 顺序注意:记录存在性在鉴权之前判断,id 不存在会先得到 400(而不是 403)。
// 因此已认证成员理论上可通过 400/403 差异区分「记录不存在」与「存在但无权」;
// 但 id 是 15 位随机串,按 id 猜测他人私有记录不可行,实际风险很低。
func loadMergeRecords(base core.App, req mergeRequest) (*core.Record, *core.Record, error) {
	if _, err := mergeFieldSpecs(req.Kind); err != nil {
		return nil, nil, badMergeRequest("%v", err)
	}
	if req.EditingID == "" || req.OtherID == "" {
		return nil, nil, badMergeRequest("editingId 与 otherId 不能为空")
	}
	if req.EditingID == req.OtherID {
		return nil, nil, badMergeRequest("editingId 与 otherId 不能相同")
	}
	if !mergeIDPattern.MatchString(req.EditingID) || !mergeIDPattern.MatchString(req.OtherID) {
		return nil, nil, badMergeRequest("editingId 与 otherId 必须是 15 位记录 ID")
	}

	collection := mergeCollection(req.Kind)
	editing, err := base.FindRecordById(collection, req.EditingID)
	if err != nil {
		// 记录不存在是用户可理解的请求错误;其余(连接/查询故障)按内部错误上抛,
		// 不能把一次数据库故障报成「记录不存在」。
		if errors.Is(err, sql.ErrNoRows) {
			return nil, nil, badMergeRequest("记录不存在:找不到正在编辑的记录(%s)", req.EditingID)
		}
		return nil, nil, fmt.Errorf("加载正在编辑的记录失败(%s): %w", req.EditingID, err)
	}
	other, err := base.FindRecordById(collection, req.OtherID)
	if err != nil {
		if errors.Is(err, sql.ErrNoRows) {
			return nil, nil, badMergeRequest("记录不存在:找不到要合并的记录(%s)", req.OtherID)
		}
		return nil, nil, fmt.Errorf("加载要合并的记录失败(%s): %w", req.OtherID, err)
	}

	return editing, other, nil
}

// validateMergeRequest 校验 kind、两个 id、记录存在与姓名/名称相等,
// 返回编辑侧(A)与对方(B)记录。
// 姓名的「相等」取 A 的请求值(用户可能刚改名还没保存)与 B 的数据库值比较;
// A 的数据库旧值只用于比较 created 定保留者。
func validateMergeRequest(base core.App, req mergeRequest) (*core.Record, *core.Record, error) {
	editing, other, err := loadMergeRecords(base, req)
	if err != nil {
		return nil, nil, err
	}

	switch req.Kind {
	case mergeKindPersons:
		aLast := formString(req.Fields, "last_name")
		aFirst := formString(req.Fields, "first_name")
		// 身份列取 A 的写法;缺姓名时拒绝,避免把姓名(唯一身份列)清空。
		if aLast == "" || aFirst == "" {
			return nil, nil, badMergeRequest("合并请求缺少姓名")
		}
		if !samePersonName(aLast, aFirst, other.GetString("last_name"), other.GetString("first_name")) {
			return nil, nil, badMergeRequest("两条联系人的姓名不一致,不能合并")
		}
	case mergeKindOrganizations:
		aName := formString(req.Fields, "name")
		if strings.TrimSpace(aName) == "" {
			return nil, nil, badMergeRequest("合并请求缺少组织名称")
		}
		if !sameOrganizationName(aName, other.GetString("name")) {
			return nil, nil, badMergeRequest("两条组织的名称不一致,不能合并")
		}
	}

	return editing, other, nil
}

// mergeViewer 取当前请求的访问主体:superuser 时 uid 为空(记录级权限由
// superuser 标记直接放行),否则为已登录用户 id;未登录时两者都为空。
func mergeViewer(re *core.RequestEvent) (uid string, superuser bool) {
	if re.HasSuperuserAuth() {
		return "", true
	}
	if re.Auth != nil {
		return re.Auth.Id, false
	}
	return "", false
}

// authorizeMergeRecords 校验调用方对参与合并的两条记录是否都有编辑权
// (canEditRecord:superuser 与 owner 恒可改,public 所有人可改;share/private
// 非 owner 不可改)。任一条不可编辑即返回 403 *router.ApiError。
// 所有 /api/social 接口都要求登录:即使两条记录都是 public(匿名在 canEditRecord
// 下也可改),匿名调用也不得合并,这里是路由中间件之外的第二道保险。
func (app *application) authorizeMergeRecords(a, b *core.Record, uid string, superuser bool) error {
	if !superuser && strings.TrimSpace(uid) == "" {
		return apis.NewForbiddenError("需要登录后才能合并记录", nil)
	}
	if a == nil || b == nil ||
		!canEditRecord(a, uid, superuser) || !canEditRecord(b, uid, superuser) {
		return apis.NewForbiddenError("无权合并这两条记录:需要同时拥有两条记录的编辑权限", nil)
	}
	return nil
}

// authorizeMergeRequest 先加载两条记录并校验调用方的编辑权,再让调用方继续
// 走姓名/名称等业务校验:无权用户不会通过 400/403 差异探测两条 private 记录的
// 姓名是否匹配。
//
// 注意:记录存在性由 loadMergeRecords 在鉴权之前判断,不存在会先得到 400,
// 所以「记录是否存在」理论上可从 400/403 区分(姓名匹配不会泄漏);
// 15 位随机 id 使按 id 枚举不可行,实际风险很低。不要据此声称完全不可探测。
func (app *application) authorizeMergeRequest(base core.App, re *core.RequestEvent, req mergeRequest) error {
	editing, other, err := loadMergeRecords(base, req)
	if err != nil {
		return err
	}
	uid, superuser := mergeViewer(re)
	return app.authorizeMergeRecords(editing, other, uid, superuser)
}

// createdTimestamp 把记录的 created 转成 RFC3339 字符串供前端格式化展示;
// 记录缺失 created(零值)时返回空串,前端按空值降级。
func createdTimestamp(record *core.Record) string {
	created := record.GetDateTime("created")
	if created.IsZero() {
		return ""
	}
	return created.Time().UTC().Format(time.RFC3339)
}

// mergeSurvivor 按 created 选出保留者与被删者,并返回两者记录。
func mergeSurvivor(editing, other *core.Record) (survivor, loser *core.Record) {
	_, survivorIsEditing := chooseSurvivor(
		editing.GetDateTime("created").Time(),
		other.GetDateTime("created").Time(),
		editing.Id,
		other.Id,
	)
	if survivorIsEditing {
		return editing, other
	}
	return other, editing
}

// buildMergePreview 计算保留者与逐字段结果,不落库(与提交共用同一套规则)。
func (app *application) buildMergePreview(base core.App, req mergeRequest) (mergePreview, error) {
	editing, other, err := validateMergeRequest(base, req)
	if err != nil {
		return mergePreview{}, err
	}

	survivor, loser := mergeSurvivor(editing, other)

	merged, err := mergeRecord(req.Kind, req.Fields, other)
	if err != nil {
		return mergePreview{}, err
	}

	fields := make([]mergeFieldPreview, 0, len(merged))
	for _, field := range merged {
		fields = append(fields, mergeFieldPreview{
			Key:    field.key,
			A:      field.aDisplay,
			B:      field.bDisplay,
			Result: field.resultDisplay,
			Rule:   field.rule,
		})
	}

	return mergePreview{
		Kind:              req.Kind,
		SurvivorID:        survivor.Id,
		SurvivorIsEditing: survivor.Id == editing.Id,
		DeletedID:         loser.Id,
		SurvivorCreated:   createdTimestamp(survivor),
		DeletedCreated:    createdTimestamp(loser),
		// 保留者维持自己原有的归属,不从被删者继承。
		SurvivorOwner:      survivor.GetString("owner"),
		SurvivorOwnerName:  app.survivorOwnerName(survivor),
		SurvivorVisibility: effectiveVisibility(survivor),
		Fields:             fields,
	}, nil
}

// survivorOwnerName 解析保留者 owner 的显示名:复用 ownerName 的单条查询口径
// (users.name 优先,空则 email),owner 为空/用户已删除时返回空串。
// 预览只有一条记录,不走 ownerNames 的全量 users 批量查询。
func (app *application) survivorOwnerName(survivor *core.Record) string {
	return app.ownerName(survivor.GetString("owner"))
}

// commitMerge 在事务内预演合并并落库,返回保留者 id。
// 顺序:事务内加载校验 → 定保留者/被删者 → 合成字段 → 改指事件 token → 保存保留者 → 删除被删者。
func (app *application) commitMerge(base core.App, req mergeRequest) (string, error) {
	survivorID := ""
	err := base.RunInTransaction(func(tx core.App) error {
		editing, other, err := validateMergeRequest(tx, req)
		if err != nil {
			return err
		}

		survivor, loser := mergeSurvivor(editing, other)

		merged, err := mergeRecord(req.Kind, req.Fields, other)
		if err != nil {
			return err
		}

		switch req.Kind {
		case mergeKindPersons:
			if err := rewriteEventTokens(tx, "p", loser.Id, survivor.Id); err != nil {
				return err
			}
		case mergeKindOrganizations:
			if err := rewriteEventTokens(tx, "o", loser.Id, survivor.Id); err != nil {
				return err
			}
		}

		// 只 Set 集合里真实存在的字段(测试/旧库的最小集合可能缺字段)
		applyMergedFields(survivor, merged)
		if err := tx.Save(survivor); err != nil {
			return err
		}
		if err := tx.Delete(loser); err != nil {
			return err
		}

		survivorID = survivor.Id
		return nil
	})
	if err != nil {
		return "", err
	}
	return survivorID, nil
}

// rewriteEventTokens 把事件摘要里的 [[kind:oldID|label]] 全部改指 newID,
// 保留原 label 与每一次出现;摘要无变化时不写库。
//
// 改写走裸 SQL 而不是 base.Save:autodate 的 updated 会在 Save 时被刷成合并时刻,
// 而 updated 现在是用户可见的「最后更新时间」——一次合并只是把指针改向保留者,
// 不该让几十条旧事件集体宣称"今天刚被编辑过"。updated_by 同样保持原值。
func rewriteEventTokens(base core.App, kind, oldID, newID string) error {
	events, err := base.FindRecordsByFilter(
		"events", "summary ~ {:needle}", "", 0, 0,
		dbx.Params{"needle": "[[" + kind + ":" + oldID + "|"},
	)
	if err != nil {
		return err
	}

	for _, event := range events {
		summary := event.GetString("summary")
		rewritten := rewriteEventSummary(summary, kind, oldID, newID)
		if rewritten == summary {
			continue
		}
		if _, err := base.DB().
			NewQuery("UPDATE events SET summary = {:summary} WHERE id = {:id}").
			Bind(dbx.Params{"summary": rewritten, "id": event.Id}).
			Execute(); err != nil {
			return err
		}
	}

	return nil
}

// applyMergedFields 把合并结果 Set 到保留者记录上;集合没有的字段跳过
// (最小测试集合或未导入新 schema 的旧库)。
func applyMergedFields(record *core.Record, merged []mergedField) {
	for _, field := range merged {
		if record.Collection().Fields.GetByName(field.key) == nil {
			continue
		}
		record.Set(field.key, field.value)
	}
}

// bindMergeRequest 解析两个合并接口共用的请求体。
func bindMergeRequest(re *core.RequestEvent) (mergeRequest, error) {
	var req mergeRequest
	if err := re.BindBody(&req); err != nil {
		return mergeRequest{}, apis.NewBadRequestError("请求体解析失败: "+err.Error(), nil)
	}
	return req, nil
}

// mergeRouteError 把内部错误映射为 HTTP 响应:请求类错误 400,记录级鉴权 403,
// 其余 500。500 只返回通用中文提示,真实错误(可能含 SQL/驱动文本)写入服务端日志。
func (app *application) mergeRouteError(err error) error {
	var bad *mergeBadRequestError
	if errors.As(err, &bad) {
		return apis.NewBadRequestError(bad.message, nil)
	}
	// authorizeMergeRecords 已构造好带状态码的 API 错误(403),原样透出。
	var apiErr *router.ApiError
	if errors.As(err, &apiErr) {
		return apiErr
	}
	app.pb.Logger().Error("合并接口内部错误", "error", err.Error())
	return apis.NewInternalServerError("合并失败,请稍后重试", nil)
}

// setupPimMergeRoutes 注册合并接口:
//  1. POST /api/social/merge/preview —— 只读预览(保留者、逐字段结果、结果归属);
//  2. POST /api/social/merge —— 事务内执行合并,返回保留者 id。
//
// 权限:两个接口都挂 authz.RequirePermission("social.write",未登录 401、
// 无权限 403);进入 handler 后再要求调用方对两条记录都有 canEditRecord 编辑权
// (owner、superuser 或 public),否则 403。合并结果保留保留者原有的 owner/visibility。
func (app *application) setupPimMergeRoutes() {
	app.pb.OnServe().BindFunc(func(se *core.ServeEvent) error {
		se.Router.POST("/api/social/merge/preview", func(re *core.RequestEvent) error {
			req, err := bindMergeRequest(re)
			if err != nil {
				return err
			}
			if err := app.authorizeMergeRequest(re.App, re, req); err != nil {
				return app.mergeRouteError(err)
			}
			preview, err := app.buildMergePreview(re.App, req)
			if err != nil {
				return app.mergeRouteError(err)
			}
			return re.JSON(http.StatusOK, preview)
		}).Bind(authz.RequirePermission("social.write"))

		se.Router.POST("/api/social/merge", func(re *core.RequestEvent) error {
			req, err := bindMergeRequest(re)
			if err != nil {
				return err
			}
			if err := app.authorizeMergeRequest(re.App, re, req); err != nil {
				return app.mergeRouteError(err)
			}
			survivorID, err := app.commitMerge(re.App, req)
			if err != nil {
				return app.mergeRouteError(err)
			}
			return re.JSON(http.StatusOK, mergeCommitResponse{SurvivorID: survivorID})
		}).Bind(authz.RequirePermission("social.write"))

		return se.Next()
	})
}
