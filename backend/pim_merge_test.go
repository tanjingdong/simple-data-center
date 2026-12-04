package main

import (
	"encoding/json"
	"errors"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"

	"github.com/pocketbase/pocketbase/apis"
	"github.com/pocketbase/pocketbase/core"
	"github.com/pocketbase/pocketbase/tools/router"

	"github.com/s-petr/longhabit/authz"
)

func TestMergeText(t *testing.T) {
	cases := []struct {
		name string
		a, b string
		want string
	}{
		{"A 为空取 B", "", "x", "x"},
		{"B 为空取 A", "x", "", "x"},
		{"两边相同只留一份", "x", "x", "x"},
		{"两边不同拼接", "同事", "朋友", "同事,朋友"},
	}
	for _, tt := range cases {
		t.Run(tt.name, func(t *testing.T) {
			if got := mergeText(tt.a, tt.b); got != tt.want {
				t.Errorf("mergeText(%q, %q) = %q, want %q", tt.a, tt.b, got, tt.want)
			}
		})
	}
}

func TestMergeTagText(t *testing.T) {
	cases := []struct {
		name string
		a, b string
		want string
	}{
		{"整值相等只剩一份", "同事", "同事,朋友", "同事,朋友"},
		{"按元素去重并保序", "a, b", "b,c", "a,b,c"},
		{"A 侧重复与空项", "a,,a", "a", "a"},
		{"两边皆空", "", "", ""},
		{"A 元素在前 B 元素在后", "b,a", "a,c", "b,a,c"},
	}
	for _, tt := range cases {
		t.Run(tt.name, func(t *testing.T) {
			if got := mergeTagText(tt.a, tt.b); got != tt.want {
				t.Errorf("mergeTagText(%q, %q) = %q, want %q", tt.a, tt.b, got, tt.want)
			}
		})
	}
}

func TestSamePersonName(t *testing.T) {
	cases := []struct {
		name          string
		aLast, aFirst string
		bLast, bFirst string
		want          bool
	}{
		{"拼接形态相同", "张", "三", "张", "三", true},
		{"录入边界不同但拼接相同", "欧", "阳锋", "欧阳", "锋", true},
		{"姓名不同", "张", "三", "李", "四", false},
		// 与前端合并资格一致:身份列必须完整,缺姓/名不构成同名
		{"两边皆空不算同名", "", "", "", "", false},
		{"A 缺姓不算同名", "", "三", "张", "三", false},
		{"A 缺名不算同名", "张", "", "张", "", false},
		{"B 缺姓不算同名", "张", "三", "", "张三", false},
		{"B 缺名不算同名", "张", "三", "张三", "", false},
	}
	for _, tt := range cases {
		t.Run(tt.name, func(t *testing.T) {
			if got := samePersonName(tt.aLast, tt.aFirst, tt.bLast, tt.bFirst); got != tt.want {
				t.Errorf("samePersonName(%q, %q, %q, %q) = %v, want %v",
					tt.aLast, tt.aFirst, tt.bLast, tt.bFirst, got, tt.want)
			}
		})
	}
}

func TestSameOrganizationName(t *testing.T) {
	cases := []struct {
		name string
		a, b string
		want bool
	}{
		{"忽略首尾空白", " 甲公司 ", "甲公司", true},
		{"名称不同", "甲", "乙", false},
		{"空名称不算同名", "", "  ", false},
	}
	for _, tt := range cases {
		t.Run(tt.name, func(t *testing.T) {
			if got := sameOrganizationName(tt.a, tt.b); got != tt.want {
				t.Errorf("sameOrganizationName(%q, %q) = %v, want %v", tt.a, tt.b, got, tt.want)
			}
		})
	}
}

func TestChooseSurvivor(t *testing.T) {
	aCreated := time.Date(2024, 1, 1, 0, 0, 0, 0, time.UTC)
	bCreated := aCreated.Add(time.Hour)

	cases := []struct {
		name          string
		aCreated      time.Time
		bCreated      time.Time
		wantID        string
		wantIsEditing bool
	}{
		{"A 更早保留正在编辑的 A", aCreated, bCreated, "editing", true},
		{"B 更早保留对方 B", bCreated, aCreated, "other", false},
		{"创建时间相同保留正在编辑的 A", aCreated, aCreated, "editing", true},
	}
	for _, tt := range cases {
		t.Run(tt.name, func(t *testing.T) {
			gotID, gotEditing := chooseSurvivor(tt.aCreated, tt.bCreated, "editing", "other")
			if gotID != tt.wantID || gotEditing != tt.wantIsEditing {
				t.Errorf("chooseSurvivor() = (%q, %v), want (%q, %v)",
					gotID, gotEditing, tt.wantID, tt.wantIsEditing)
			}
		})
	}
}

func TestRewriteEventSummary(t *testing.T) {
	aID := strings.Repeat("a", 15)
	bID := strings.Repeat("b", 15)
	otherID := strings.Repeat("c", 15)

	t.Run("只改目标 id 并保留 label", func(t *testing.T) {
		summary := "与[[p:" + aID + "|张三]]和[[p:" + otherID + "|老张]]开会"
		want := "与[[p:" + bID + "|张三]]和[[p:" + otherID + "|老张]]开会"
		if got := rewriteEventSummary(summary, "p", aID, bID); got != want {
			t.Errorf("rewriteEventSummary() = %q, want %q", got, want)
		}
	})

	t.Run("同一人出现两次都改且不截断文本", func(t *testing.T) {
		summary := "[[p:" + aID + "|张三]]先到,[[p:" + aID + "|张三]]后到"
		want := "[[p:" + bID + "|张三]]先到,[[p:" + bID + "|张三]]后到"
		if got := rewriteEventSummary(summary, "p", aID, bID); got != want {
			t.Errorf("rewriteEventSummary() = %q, want %q", got, want)
		}
	})

	t.Run("不含目标原样返回", func(t *testing.T) {
		summary := "与[[o:" + otherID + "|甲公司]]开会"
		if got := rewriteEventSummary(summary, "p", aID, bID); got != summary {
			t.Errorf("rewriteEventSummary() = %q, want 原样 %q", got, summary)
		}
	})

	t.Run("类别不匹配原样返回", func(t *testing.T) {
		summary := "与[[o:" + aID + "|甲公司]]开会"
		if got := rewriteEventSummary(summary, "p", aID, bID); got != summary {
			t.Errorf("rewriteEventSummary() = %q, want 原样 %q", got, summary)
		}
	})
}

func TestMergeRecordPersonRules(t *testing.T) {
	app := newTestPimApp(t)

	col, err := app.pb.FindCollectionByNameOrId("persons")
	if err != nil {
		t.Fatalf("查找 persons 集合失败: %v", err)
	}
	b := core.NewRecord(col)
	b.Set("nickname", "小张")
	b.Set("mobile", "13900000000")
	b.Set("person_tags", "同事,朋友")
	b.Set("trust_level", 4)
	b.Set("gender", "男")

	// A 侧为正在编辑的表单值(JSON 数字解码后是 float64)
	aFields := map[string]any{
		"mobile":      "13800000000",
		"person_tags": "同事",
		"gender":      "男",
		"trust_level": float64(3),
	}

	merged, err := mergeRecord(mergeKindPersons, aFields, b)
	if err != nil {
		t.Fatalf("mergeRecord 失败: %v", err)
	}

	byKey := make(map[string]mergedField, len(merged))
	for _, f := range merged {
		byKey[f.key] = f
	}

	cases := []struct {
		key        string
		wantValue  any
		wantResult string
		wantRule   string
	}{
		{"nickname", "小张", "小张", "pick-b"},
		{"mobile", "13800000000,13900000000", "13800000000,13900000000", "concat"},
		{"person_tags", "同事,朋友", "同事,朋友", "tag"},
		{"gender", "男", "男", "same"},
		{"trust_level", 3, "3", "pick-a"},
	}
	for _, tt := range cases {
		f, ok := byKey[tt.key]
		if !ok {
			t.Errorf("缺少字段 %s", tt.key)
			continue
		}
		if f.value != tt.wantValue {
			t.Errorf("%s.value = %#v, want %#v", tt.key, f.value, tt.wantValue)
		}
		if f.resultDisplay != tt.wantResult {
			t.Errorf("%s.resultDisplay = %q, want %q", tt.key, f.resultDisplay, tt.wantResult)
		}
		if f.rule != tt.wantRule {
			t.Errorf("%s.rule = %q, want %q", tt.key, f.rule, tt.wantRule)
		}
	}
}

// TestPersonMergeFieldSpecsExcludeOrgAndTitleFields 单位与职务三项已改由 events 承载,
// 不再属于人员合并的白名单:既不参与合并,也不写回 persons。
func TestPersonMergeFieldSpecsExcludeOrgAndTitleFields(t *testing.T) {
	excluded := []string{"current_org_id", "admin_position", "tech_title"}
	for _, spec := range personMergeFieldSpecs {
		for _, name := range excluded {
			if spec.name == name {
				t.Errorf("personMergeFieldSpecs 不应再包含字段 %q", name)
			}
		}
	}
}

// TestMergeRecordPersonFieldRulesWithoutRelations 人员合并的字段规则与 relations 无关:
// 文本两侧不同用半角逗号拼接、一侧为空取另一侧、单值优先 A、数字 0 视为未设置。
// 走 mergeRecord + personMergeFieldSpecs 的真实路径,不复制规则实现。
func TestMergeRecordPersonFieldRulesWithoutRelations(t *testing.T) {
	app := newTestPimApp(t)

	col, err := app.pb.FindCollectionByNameOrId("persons")
	if err != nil {
		t.Fatalf("查找 persons 集合失败: %v", err)
	}

	cases := []struct {
		name       string
		key        string
		aFields    map[string]any
		bFields    map[string]any
		wantValue  any
		wantResult string
		wantRule   string
	}{
		{
			name:       "文本两侧不同逗号拼接",
			key:        "nickname",
			aFields:    map[string]any{"nickname": "老张"},
			bFields:    map[string]any{"nickname": "小张"},
			wantValue:  "老张,小张",
			wantResult: "老张,小张",
			wantRule:   "concat",
		},
		{
			name:       "文本 A 空取 B",
			key:        "mobile",
			aFields:    map[string]any{},
			bFields:    map[string]any{"mobile": "13900000000"},
			wantValue:  "13900000000",
			wantResult: "13900000000",
			wantRule:   "pick-b",
		},
		{
			name:       "文本 B 空取 A",
			key:        "mobile",
			aFields:    map[string]any{"mobile": "13800000000"},
			bFields:    map[string]any{},
			wantValue:  "13800000000",
			wantResult: "13800000000",
			wantRule:   "pick-a",
		},
		{
			name:       "单值优先 A",
			key:        "gender",
			aFields:    map[string]any{"gender": "女"},
			bFields:    map[string]any{"gender": "男"},
			wantValue:  "女",
			wantResult: "女",
			wantRule:   "pick-a",
		},
		{
			name:       "数字 0 视为未设置取 B",
			key:        "trust_level",
			aFields:    map[string]any{"trust_level": float64(0)},
			bFields:    map[string]any{"trust_level": 4},
			wantValue:  4,
			wantResult: "4",
			wantRule:   "pick-b",
		},
	}

	for _, tt := range cases {
		t.Run(tt.name, func(t *testing.T) {
			b := core.NewRecord(col)
			for key, value := range tt.bFields {
				b.Set(key, value)
			}

			merged, err := mergeRecord(mergeKindPersons, tt.aFields, b)
			if err != nil {
				t.Fatalf("mergeRecord 失败: %v", err)
			}

			var got *mergedField
			for i := range merged {
				if merged[i].key == tt.key {
					got = &merged[i]
					break
				}
			}
			if got == nil {
				t.Fatalf("缺少字段 %s", tt.key)
			}
			if got.value != tt.wantValue {
				t.Errorf("%s.value = %#v, want %#v", tt.key, got.value, tt.wantValue)
			}
			if got.resultDisplay != tt.wantResult {
				t.Errorf("%s.resultDisplay = %q, want %q", tt.key, got.resultDisplay, tt.wantResult)
			}
			if got.rule != tt.wantRule {
				t.Errorf("%s.rule = %q, want %q", tt.key, got.rule, tt.wantRule)
			}
		})
	}
}

// TestMergeRecordOrgRules 组织每个字段规则的单元覆盖(设计 §10 要求逐规则测试):
// 名称 trim/same、type/phone/email/address/notes 拼接、importance_level 与 map 取 A。
func TestMergeRecordOrgRules(t *testing.T) {
	app := newTestPimApp(t)

	col, err := app.pb.FindCollectionByNameOrId("organizations")
	if err != nil {
		t.Fatalf("查找 organizations 集合失败: %v", err)
	}
	b := core.NewRecord(col)
	b.Set("name", "甲公司")
	b.Set("type", "客户")
	b.Set("phone", "13900000000")
	b.Set("email", "b@example.com")
	b.Set("address", "地址B")
	b.Set("notes", "备注B")
	b.Set("map", "https://b.example.com")
	b.Set("importance_level", 3)

	aFields := map[string]any{
		"name":             " 甲公司 ",
		"type":             "供应商",
		"phone":            "13800000000",
		"email":            "a@example.com",
		"address":          "地址A",
		"notes":            "备注A",
		"map":              "https://a.example.com",
		"importance_level": float64(4),
	}

	merged, err := mergeRecord(mergeKindOrganizations, aFields, b)
	if err != nil {
		t.Fatalf("mergeRecord 失败: %v", err)
	}
	byKey := make(map[string]mergedField, len(merged))
	for _, f := range merged {
		byKey[f.key] = f
	}

	cases := []struct {
		key        string
		wantValue  any
		wantResult string
		wantRule   string
	}{
		{"name", "甲公司", "甲公司", "same"},
		{"type", "供应商,客户", "供应商,客户", "concat"},
		{"phone", "13800000000,13900000000", "13800000000,13900000000", "concat"},
		{"email", "a@example.com,b@example.com", "a@example.com,b@example.com", "concat"},
		{"address", "地址A,地址B", "地址A,地址B", "concat"},
		{"notes", "备注A,备注B", "备注A,备注B", "concat"},
		{"importance_level", 4, "4", "pick-a"},
		{"map", "https://a.example.com", "https://a.example.com", "pick-a"},
	}
	for _, tt := range cases {
		f, ok := byKey[tt.key]
		if !ok {
			t.Errorf("缺少字段 %s", tt.key)
			continue
		}
		if f.value != tt.wantValue {
			t.Errorf("%s.value = %#v, want %#v", tt.key, f.value, tt.wantValue)
		}
		if f.resultDisplay != tt.wantResult {
			t.Errorf("%s.resultDisplay = %q, want %q", tt.key, f.resultDisplay, tt.wantResult)
		}
		if f.rule != tt.wantRule {
			t.Errorf("%s.rule = %q, want %q", tt.key, f.rule, tt.wantRule)
		}
	}

	t.Run("未知类型返回错误", func(t *testing.T) {
		_, err := mergeRecord(mergeKind("users"), aFields, b)
		if err == nil || !strings.Contains(err.Error(), "未知的合并类型") {
			t.Errorf("未知类型应返回错误,得到 %v", err)
		}
	})
}

// ---- 合并预览 / 事务接口集成测试 ----

// saveTestPerson 创建一条人员记录。trust_level 默认 3:persons 钩子要求 1-5,
// 0(未设置)会被拒绝,而合并落库会再次触发该钩子。
func saveTestPerson(t *testing.T, app *application, lastName, firstName string, data map[string]any) *core.Record {
	t.Helper()
	collection, err := app.pb.FindCollectionByNameOrId("persons")
	if err != nil {
		t.Fatalf("查找 persons 集合失败: %v", err)
	}
	record := core.NewRecord(collection)
	record.Set("last_name", lastName)
	record.Set("first_name", firstName)
	record.Set("trust_level", 3)
	for key, value := range data {
		record.Set(key, value)
	}
	if err := app.pb.Save(record); err != nil {
		t.Fatalf("保存人员失败: %v", err)
	}
	return record
}

// saveTestOrganization 创建一条组织记录(importance_level 必须为 1-5)。
func saveTestOrganization(t *testing.T, app *application, name string) *core.Record {
	t.Helper()
	collection, err := app.pb.FindCollectionByNameOrId("organizations")
	if err != nil {
		t.Fatalf("查找 organizations 集合失败: %v", err)
	}
	record := core.NewRecord(collection)
	record.Set("name", name)
	record.Set("importance_level", 3)
	if err := app.pb.Save(record); err != nil {
		t.Fatalf("保存组织失败: %v", err)
	}
	return record
}

// saveTestEvent 创建一条带摘要的事件。
func saveTestEvent(t *testing.T, app *application, summary string) *core.Record {
	t.Helper()
	collection, err := app.pb.FindCollectionByNameOrId("events")
	if err != nil {
		t.Fatalf("查找 events 集合失败: %v", err)
	}
	record := core.NewRecord(collection)
	record.Set("happen_at", time.Date(2026, 11, 13, 0, 0, 0, 0, time.UTC))
	record.Set("type", "见面")
	record.Set("summary", summary)
	if err := app.pb.Save(record); err != nil {
		t.Fatalf("保存事件失败: %v", err)
	}
	return record
}

// TestCommitMergePersonRewritesEvents 事件摘要里的 [[p:被删者|label]] 要改指保留者,
// 保留 label 与每一次出现。
func TestCommitMergePersonRewritesEvents(t *testing.T) {
	app := newTestPimApp(t)

	b := saveTestPerson(t, app, "张", "三", nil)
	time.Sleep(5 * time.Millisecond)
	a := saveTestPerson(t, app, "张", "三", nil)
	event := saveTestEvent(t, app, "与[[p:"+a.Id+"|张三]]和[[p:"+b.Id+"|老张]]开会")

	// 合并会改写摘要:不得让 autodate 把 updated(用户可见的「最后更新时间」)刷成合并时刻。
	before, err := app.pb.FindRecordById("events", event.Id)
	if err != nil {
		t.Fatalf("重查合并前事件失败: %v", err)
	}
	updatedBefore := before.GetString("updated")
	time.Sleep(5 * time.Millisecond)

	if _, err := app.commitMerge(app.pb, mergeRequest{
		Kind:      mergeKindPersons,
		EditingID: a.Id,
		OtherID:   b.Id,
		Fields:    map[string]any{"last_name": "张", "first_name": "三", "trust_level": float64(3)},
	}); err != nil {
		t.Fatalf("合并失败: %v", err)
	}

	reloaded, err := app.pb.FindRecordById("events", event.Id)
	if err != nil {
		t.Fatalf("重查事件失败: %v", err)
	}
	want := "与[[p:" + b.Id + "|张三]]和[[p:" + b.Id + "|老张]]开会"
	if got := reloaded.GetString("summary"); got != want {
		t.Errorf("事件摘要应为 %q,得到 %q", want, got)
	}
	if got := reloaded.GetString("updated"); got != updatedBefore {
		t.Errorf("合并改写摘要不得刷新 updated:合并前 %q,合并后 %q", updatedBefore, got)
	}
}

// TestCommitMergeOrganizationCommits 组织合并走真实 commitMerge 路径:
// 保留 created 更早的记录,保留者收到合成后的字段(文本拼接、单值/数字取 A),
// 事件里指向被删组织的 [[o:…]] token 改指保留者。
func TestCommitMergeOrganizationCommits(t *testing.T) {
	app := newTestPimApp(t)

	// A(editing,后建)与 B(先建)同名;保留者是 created 更早的 B。
	b := saveTestOrganization(t, app, "甲公司")
	b.Set("type", "客户")
	b.Set("phone", "13900000000")
	b.Set("email", "b@example.com")
	b.Set("address", "地址B")
	b.Set("notes", "备注B")
	b.Set("map", "https://b.example.com")
	b.Set("importance_level", 3)
	if err := app.pb.Save(b); err != nil {
		t.Fatalf("保存 B 组织字段失败: %v", err)
	}

	time.Sleep(5 * time.Millisecond)

	a := saveTestOrganization(t, app, "甲公司")
	a.Set("type", "供应商")
	a.Set("phone", "13800000000")
	a.Set("email", "a@example.com")
	a.Set("address", "地址A")
	a.Set("notes", "备注A")
	a.Set("map", "https://a.example.com")
	a.Set("importance_level", 4)
	if err := app.pb.Save(a); err != nil {
		t.Fatalf("保存 A 组织字段失败: %v", err)
	}

	event := saveTestEvent(t, app, "参加[[o:"+a.Id+"|甲公司]]年会")

	survivorID, err := app.commitMerge(app.pb, mergeRequest{
		Kind:      mergeKindOrganizations,
		EditingID: a.Id,
		OtherID:   b.Id,
		Fields: map[string]any{
			"name":             " 甲公司 ",
			"type":             "供应商",
			"phone":            "13800000000",
			"email":            "a@example.com",
			"address":          "地址A",
			"notes":            "备注A",
			"map":              "https://a.example.com",
			"importance_level": float64(4),
		},
	})
	if err != nil {
		t.Fatalf("合并失败: %v", err)
	}
	if survivorID != b.Id {
		t.Fatalf("created 更早的 B 应被保留(%s),得到 %s", b.Id, survivorID)
	}
	if _, err := app.pb.FindRecordById("organizations", a.Id); err == nil {
		t.Fatal("被合并的 A 组织应已删除")
	}

	// 保留者 B 必须收到合并结果:名称取 A 的 trim 值,文本拼接 A,B,单值/数字取 A
	survivor, err := app.pb.FindRecordById("organizations", b.Id)
	if err != nil {
		t.Fatalf("重查保留者失败: %v", err)
	}
	if got := survivor.GetString("name"); got != "甲公司" {
		t.Errorf("保留者 name 应为 A 的 trim 值 %q,得到 %q", "甲公司", got)
	}
	if got := survivor.GetString("type"); got != "供应商,客户" {
		t.Errorf("保留者 type 应为两侧拼接,得到 %q", got)
	}
	if got := survivor.GetString("phone"); got != "13800000000,13900000000" {
		t.Errorf("保留者 phone 应为两侧拼接,得到 %q", got)
	}
	if got := survivor.GetString("email"); got != "a@example.com,b@example.com" {
		t.Errorf("保留者 email 应为两侧拼接,得到 %q", got)
	}
	if got := survivor.GetString("address"); got != "地址A,地址B" {
		t.Errorf("保留者 address 应为两侧拼接,得到 %q", got)
	}
	if got := survivor.GetString("notes"); got != "备注A,备注B" {
		t.Errorf("保留者 notes 应为两侧拼接,得到 %q", got)
	}
	if got := survivor.GetString("map"); got != "https://a.example.com" {
		t.Errorf("保留者 map 应取 A 侧值,得到 %q", got)
	}
	if got := survivor.GetInt("importance_level"); got != 4 {
		t.Errorf("保留者 importance_level 应取 A 侧值 4,得到 %d", got)
	}

	// 事件里指向被删组织的 token 改指保留者,label 保留
	reloadedEvent, err := app.pb.FindRecordById("events", event.Id)
	if err != nil {
		t.Fatalf("重查事件失败: %v", err)
	}
	want := "参加[[o:" + b.Id + "|甲公司]]年会"
	if got := reloadedEvent.GetString("summary"); got != want {
		t.Errorf("事件摘要应为 %q,得到 %q", want, got)
	}
}

// TestCommitMergeRejectsDifferentNames 姓名不同必须拒绝,且两边记录都保留。
func TestCommitMergeRejectsDifferentNames(t *testing.T) {
	app := newTestPimApp(t)

	b := saveTestPerson(t, app, "李", "四", nil)
	time.Sleep(5 * time.Millisecond)
	a := saveTestPerson(t, app, "张", "三", nil)

	_, err := app.commitMerge(app.pb, mergeRequest{
		Kind:      mergeKindPersons,
		EditingID: a.Id,
		OtherID:   b.Id,
		Fields:    map[string]any{"last_name": "张", "first_name": "三"},
	})
	if err == nil {
		t.Fatal("姓名不同应拒绝合并")
	}
	if !strings.Contains(err.Error(), "姓名") {
		t.Errorf("错误信息应说明姓名不一致,得到 %q", err.Error())
	}

	for _, id := range []string{a.Id, b.Id} {
		if _, err := app.pb.FindRecordById("persons", id); err != nil {
			t.Errorf("合并被拒绝后记录 %s 应保留: %v", id, err)
		}
	}
}

// TestCommitMergeRejectsInvalidRequest 校验 kind/id/记录存在,拒绝时不得改动任何记录。
func TestCommitMergeRejectsInvalidRequest(t *testing.T) {
	app := newTestPimApp(t)

	b := saveTestPerson(t, app, "张", "三", nil)
	time.Sleep(5 * time.Millisecond)
	a := saveTestPerson(t, app, "张", "三", nil)
	fields := map[string]any{"last_name": "张", "first_name": "三", "trust_level": float64(3)}

	cases := []struct {
		name string
		req  mergeRequest
	}{
		{"同一条记录", mergeRequest{Kind: mergeKindPersons, EditingID: a.Id, OtherID: a.Id, Fields: fields}},
		{"记录不存在", mergeRequest{Kind: mergeKindPersons, EditingID: a.Id, OtherID: "aaaaaaaaaaaaaaa", Fields: fields}},
		{"未知类型", mergeRequest{Kind: mergeKind("users"), EditingID: a.Id, OtherID: b.Id, Fields: fields}},
		{"缺少姓名", mergeRequest{Kind: mergeKindPersons, EditingID: a.Id, OtherID: b.Id, Fields: map[string]any{}}},
	}
	for _, tt := range cases {
		t.Run(tt.name, func(t *testing.T) {
			if _, err := app.commitMerge(app.pb, tt.req); err == nil {
				t.Fatal("非法请求应返回错误")
			}
			for _, id := range []string{a.Id, b.Id} {
				if _, err := app.pb.FindRecordById("persons", id); err != nil {
					t.Errorf("请求被拒绝后记录 %s 应保留: %v", id, err)
				}
			}
		})
	}
}

// TestBuildMergePreview 预览要算出保留者、被删者与逐字段结果(A 侧为表单值)。
func TestBuildMergePreview(t *testing.T) {
	app := newTestPimApp(t)

	b := saveTestPerson(t, app, "张", "三", map[string]any{"mobile": "13900000000"})
	time.Sleep(5 * time.Millisecond)
	a := saveTestPerson(t, app, "张", "三", map[string]any{"mobile": "13800000000"})

	preview, err := app.buildMergePreview(app.pb, mergeRequest{
		Kind:      mergeKindPersons,
		EditingID: a.Id,
		OtherID:   b.Id,
		Fields: map[string]any{
			"last_name":  "张",
			"first_name": "三",
			"mobile":     "13800000000",
		},
	})
	if err != nil {
		t.Fatalf("生成预览失败: %v", err)
	}

	if preview.Kind != mergeKindPersons {
		t.Errorf("kind 应为 persons,得到 %q", preview.Kind)
	}
	if preview.SurvivorID != b.Id || preview.SurvivorIsEditing {
		t.Errorf("应从 preview 得到保留者 B(%s)且不是编辑侧,得到 survivorId=%s survivorIsEditing=%v",
			b.Id, preview.SurvivorID, preview.SurvivorIsEditing)
	}
	if preview.DeletedID != a.Id {
		t.Errorf("deletedId 应为 A(%s),得到 %s", a.Id, preview.DeletedID)
	}
	// 设计 §9.2:对话框要显示保留/删除记录的创建时间
	survivorCreated, err := time.Parse(time.RFC3339, preview.SurvivorCreated)
	if err != nil {
		t.Errorf("survivorCreated 应为 RFC3339 时间,得到 %q: %v", preview.SurvivorCreated, err)
	}
	deletedCreated, err := time.Parse(time.RFC3339, preview.DeletedCreated)
	if err != nil {
		t.Errorf("deletedCreated 应为 RFC3339 时间,得到 %q: %v", preview.DeletedCreated, err)
	}
	if survivorCreated.After(deletedCreated) {
		t.Errorf("保留者(B,创建更早)的创建时间应不晚于被删者: survivor=%v deleted=%v",
			survivorCreated, deletedCreated)
	}
	if len(preview.Fields) != len(personMergeFieldSpecs) {
		t.Errorf("字段行数应为 %d,得到 %d", len(personMergeFieldSpecs), len(preview.Fields))
	}

	byKey := make(map[string]mergeFieldPreview, len(preview.Fields))
	for _, field := range preview.Fields {
		byKey[field.Key] = field
	}

	mobile := byKey["mobile"]
	if mobile.A != "13800000000" || mobile.B != "13900000000" ||
		mobile.Result != "13800000000,13900000000" || mobile.Rule != "concat" {
		t.Errorf("mobile 行不符合预期: %+v", mobile)
	}

	// 预览只读:两条记录都还在
	for _, id := range []string{a.Id, b.Id} {
		if _, err := app.pb.FindRecordById("persons", id); err != nil {
			t.Errorf("预览不应删除记录 %s: %v", id, err)
		}
	}
}

// TestMergeJSONFieldNames 前端按 §8.1 的 camelCase 字段名解析请求与响应,
// 标签写错会让前端静默读到零值。
func TestMergeJSONFieldNames(t *testing.T) {
	preview := mergePreview{
		Kind:               mergeKindPersons,
		SurvivorID:         "bbbbbbbbbbbbbbb",
		SurvivorIsEditing:  true,
		DeletedID:          "aaaaaaaaaaaaaaa",
		SurvivorCreated:    "2026-11-01T08:00:00Z",
		DeletedCreated:     "2026-11-02T08:00:00Z",
		SurvivorOwner:      "ccccccccccccccc",
		SurvivorOwnerName:  "张三",
		SurvivorVisibility: visibilityPrivate,
		Fields: []mergeFieldPreview{
			{Key: "mobile", A: "138", B: "139", Result: "138,139", Rule: "concat"},
		},
	}
	raw, err := json.Marshal(preview)
	if err != nil {
		t.Fatalf("序列化预览失败: %v", err)
	}
	want := `{"kind":"persons","survivorId":"bbbbbbbbbbbbbbb","survivorIsEditing":true,` +
		`"deletedId":"aaaaaaaaaaaaaaa","survivorCreated":"2026-11-01T08:00:00Z",` +
		`"deletedCreated":"2026-11-02T08:00:00Z",` +
		`"survivorOwner":"ccccccccccccccc","survivorOwnerName":"张三",` +
		`"survivorVisibility":"private",` +
		`"fields":[{"key":"mobile","a":"138","b":"139",` +
		`"result":"138,139","rule":"concat"}]}`
	if string(raw) != want {
		t.Errorf("预览 JSON 字段名不符合约定:\n得到 %s\n期望 %s", raw, want)
	}

	rawCommit, err := json.Marshal(mergeCommitResponse{SurvivorID: "bbbbbbbbbbbbbbb"})
	if err != nil {
		t.Fatalf("序列化提交响应失败: %v", err)
	}
	if string(rawCommit) != `{"survivorId":"bbbbbbbbbbbbbbb"}` {
		t.Errorf("提交响应 JSON 应为 survivorId,得到 %s", rawCommit)
	}

	var req mergeRequest
	if err := json.Unmarshal([]byte(`{"kind":"organizations","editingId":"aaaaaaaaaaaaaaa",`+
		`"otherId":"bbbbbbbbbbbbbbb","fields":{"name":"甲"}}`), &req); err != nil {
		t.Fatalf("解析请求失败: %v", err)
	}
	if req.Kind != mergeKindOrganizations || req.EditingID != "aaaaaaaaaaaaaaa" ||
		req.OtherID != "bbbbbbbbbbbbbbb" || req.Fields["name"] != "甲" {
		t.Errorf("请求 JSON 字段解析不符合约定: %+v", req)
	}
}

// TestCommitMergePersonEncryptedIdCard 身份证加密后的合并:合并对象(B)的 id_card
// 以 enc: 密文入库,预览/合成时先解密;保留者重新保存后仍须以 enc: 密文存储,
// 且可解密回原明文(pick 规则不能让密文搬来搬去或落成明文)。
func TestCommitMergePersonEncryptedIdCard(t *testing.T) {
	t.Setenv("PIM_ENC_KEY", testEncKey)
	app := newTestPimApp(t)

	const idCard = "430101199001011234"
	b := saveTestPerson(t, app, "张", "三", map[string]any{"id_card": idCard})
	rawB, err := app.pb.FindRecordById("persons", b.Id)
	if err != nil {
		t.Fatalf("重查 B 失败: %v", err)
	}
	if stored := rawB.GetString("id_card"); !strings.HasPrefix(stored, encPrefix) {
		t.Fatalf("B 的 id_card 应以 %q 前缀入库,得到 %q", encPrefix, stored)
	}
	time.Sleep(5 * time.Millisecond)
	a := saveTestPerson(t, app, "张", "三", nil) // A 侧身份证为空

	survivorID, err := app.commitMerge(app.pb, mergeRequest{
		Kind:      mergeKindPersons,
		EditingID: a.Id,
		OtherID:   b.Id,
		Fields:    map[string]any{"last_name": "张", "first_name": "三", "trust_level": float64(3)},
	})
	if err != nil {
		t.Fatalf("合并失败: %v", err)
	}
	if survivorID != b.Id {
		t.Fatalf("created 更早的 B 应被保留(%s),得到 %s", b.Id, survivorID)
	}

	rawSurvivor, err := app.pb.FindRecordById("persons", b.Id)
	if err != nil {
		t.Fatalf("重查保留者失败: %v", err)
	}
	stored := rawSurvivor.GetString("id_card")
	if !strings.HasPrefix(stored, encPrefix) {
		t.Errorf("保留者的 id_card 合并后仍应以 %q 前缀入库,得到 %q", encPrefix, stored)
	}
	if got := decryptIdCard(stored); got != idCard {
		t.Errorf("保留者 id_card 解密后应为 %q,得到 %q", idCard, got)
	}
}

// TestMergeRouteErrorMapping 内部错误不能把 SQL/驱动文本透给前端:
// 400 保留可读消息,其余错误记日志并返回通用中文错误。
func TestMergeRouteErrorMapping(t *testing.T) {
	app := newTestPimApp(t)
	// PocketBase 的 ApiError 会把消息规范成句子并补句号,断言前去掉
	messageOf := func(err error) string {
		var apiErr *router.ApiError
		if !errors.As(err, &apiErr) {
			t.Fatalf("应映射为 *router.ApiError,得到 %T", err)
		}
		return strings.TrimSuffix(apiErr.Message, ".")
	}

	bad := app.mergeRouteError(badMergeRequest("记录不存在"))
	var badAPI *router.ApiError
	if !errors.As(bad, &badAPI) {
		t.Fatalf("请求类错误应映射为 *router.ApiError,得到 %T", bad)
	}
	if badAPI.Status != http.StatusBadRequest {
		t.Errorf("请求类错误状态码应为 400,得到 %d", badAPI.Status)
	}
	if got := messageOf(bad); got != "记录不存在" {
		t.Errorf("请求类错误应保留原始消息,得到 %q", got)
	}

	// 记录级鉴权错误已是带 403 的 API 错误,必须原样透出而不是被折成 500。
	forbidden := app.mergeRouteError(apis.NewForbiddenError("无权合并这两条记录", nil))
	var forbiddenAPI *router.ApiError
	if !errors.As(forbidden, &forbiddenAPI) {
		t.Fatalf("鉴权错误应映射为 *router.ApiError,得到 %T", forbidden)
	}
	if forbiddenAPI.Status != http.StatusForbidden {
		t.Errorf("鉴权错误状态码应为 403,得到 %d", forbiddenAPI.Status)
	}
	if got := messageOf(forbidden); got != "无权合并这两条记录" {
		t.Errorf("鉴权错误应保留原始消息,得到 %q", got)
	}

	internal := app.mergeRouteError(errors.New("SQLITE_BUSY: database is locked"))
	var internalAPI *router.ApiError
	if !errors.As(internal, &internalAPI) {
		t.Fatalf("内部错误应映射为 *router.ApiError,得到 %T", internal)
	}
	if internalAPI.Status != http.StatusInternalServerError {
		t.Errorf("内部错误状态码应为 500,得到 %d", internalAPI.Status)
	}
	if strings.Contains(internalAPI.Message, "SQLITE_BUSY") {
		t.Errorf("内部错误不应泄漏底层错误文本,得到 %q", internalAPI.Message)
	}
	if got := messageOf(internal); got != "合并失败,请稍后重试" {
		t.Errorf("内部错误应返回通用提示,得到 %q", got)
	}
}

// addMergeOwnershipFields 给测试 persons 集合补上社交权限字段。
// newTestPimApp 的最小集合只含合并钩子读写的列;合并鉴权与结果归属用例
// 需要 owner/visibility 真正成为集合字段才能保存并读回,因此在本测试文件内补齐,
// 不改动 pim_test.go 的共享脚手架。
func addMergeOwnershipFields(t *testing.T, app *application) {
	t.Helper()
	collection, err := app.pb.FindCollectionByNameOrId("persons")
	if err != nil {
		t.Fatalf("查找 persons 集合失败: %v", err)
	}
	collection.Fields.Add(
		&core.TextField{Name: "owner"},
		&core.SelectField{
			Name:      "visibility",
			MaxSelect: 1,
			Values:    []string{visibilityPrivate, visibilityShare, visibilityPublic},
		},
	)
	if err := app.pb.Save(collection); err != nil {
		t.Fatalf("为 persons 添加 owner/visibility 字段失败: %v", err)
	}
}

// TestMergeRequiresBothEditable 合并要求调用方对两条记录都有编辑权:
// 他人 private 记录 403,两条 public 放行,一条 public 一条 private 仍 403,
// owner 与 superuser 不受限制。
func TestMergeRequiresBothEditable(t *testing.T) {
	app := newTestPimApp(t)
	addMergeOwnershipFields(t, app)

	const ownerA = "aaaaaaaaaaaaaaa"
	const userB = "bbbbbbbbbbbbbbb"

	privateA := saveTestPerson(t, app, "张", "三", map[string]any{
		"owner": ownerA, "visibility": visibilityPrivate,
	})
	privateB := saveTestPerson(t, app, "张", "三", map[string]any{
		"owner": ownerA, "visibility": visibilityPrivate,
	})
	publicA := saveTestPerson(t, app, "张", "三", map[string]any{
		"owner": ownerA, "visibility": visibilityPublic,
	})
	publicB := saveTestPerson(t, app, "张", "三", map[string]any{
		"owner": ownerA, "visibility": visibilityPublic,
	})
	// 用一条真实 persons 记录充当请求的登录主体(非 superuser)。
	viewer := saveTestPerson(t, app, "李", "四", nil)

	assertForbidden := func(t *testing.T, err error) {
		t.Helper()
		var apiErr *router.ApiError
		if !errors.As(err, &apiErr) {
			t.Fatalf("应返回 *router.ApiError,得到 %T(%v)", err, err)
		}
		if apiErr.Status != http.StatusForbidden {
			t.Fatalf("状态码应为 %d,得到 %d(%q)", http.StatusForbidden, apiErr.Status, apiErr.Message)
		}
	}

	t.Run("两条 private 均他人所有", func(t *testing.T) {
		assertForbidden(t, app.authorizeMergeRecords(privateA, privateB, userB, false))
	})

	t.Run("无权时先返回 403 不泄漏姓名校验", func(t *testing.T) {
		// 请求里的姓名与两条记录都不一致:若先跑业务校验会得到 400,
		// 从而让无权用户探测到记录存在与姓名是否匹配。
		err := app.authorizeMergeRequest(app.pb, &core.RequestEvent{Auth: viewer}, mergeRequest{
			Kind:      mergeKindPersons,
			EditingID: privateA.Id,
			OtherID:   privateB.Id,
			Fields:    map[string]any{"last_name": "李", "first_name": "四"},
		})
		assertForbidden(t, err)
	})

	t.Run("两条 public", func(t *testing.T) {
		if err := app.authorizeMergeRecords(publicA, publicB, userB, false); err != nil {
			t.Fatalf("两条 public 记录 B 应可合并,得到 %v", err)
		}
	})

	t.Run("匿名不可合并两条 public", func(t *testing.T) {
		// /api/social 要求登录;public 只放宽记录级 canEdit,不放宽登录要求。
		assertForbidden(t, app.authorizeMergeRecords(publicA, publicB, "", false))
	})

	t.Run("一条 public 一条 private", func(t *testing.T) {
		assertForbidden(t, app.authorizeMergeRecords(publicA, privateB, userB, false))
	})

	t.Run("owner 可合并自己的 private 记录", func(t *testing.T) {
		if err := app.authorizeMergeRecords(privateA, privateB, ownerA, false); err != nil {
			t.Fatalf("owner 应可合并自己的记录,得到 %v", err)
		}
	})

	t.Run("superuser 绕过记录权限", func(t *testing.T) {
		if err := app.authorizeMergeRecords(privateA, privateB, "", true); err != nil {
			t.Fatalf("superuser 应可合并任意记录,得到 %v", err)
		}
	})

	t.Run("mergeViewer 识别请求主体", func(t *testing.T) {
		if uid, superuser := mergeViewer(&core.RequestEvent{}); uid != "" || superuser {
			t.Errorf("未登录应为空 uid 且非 superuser,得到 uid=%q superuser=%v", uid, superuser)
		}
		if uid, superuser := mergeViewer(&core.RequestEvent{Auth: viewer}); uid != viewer.Id || superuser {
			t.Errorf("普通用户应取其 id 且非 superuser,得到 uid=%q superuser=%v", uid, superuser)
		}
		superusers, err := app.pb.FindCollectionByNameOrId(core.CollectionNameSuperusers)
		if err != nil {
			t.Fatalf("查找 _superusers 集合失败: %v", err)
		}
		root := core.NewRecord(superusers)
		if uid, superuser := mergeViewer(&core.RequestEvent{Auth: root}); uid != "" || !superuser {
			t.Errorf("superuser 应为空 uid 且标记 superuser,得到 uid=%q superuser=%v", uid, superuser)
		}
	})
}

// TestMergeKeepsSurvivorFields 跨 owner/visibility 合并后保留者归属不变:
// 预览返回保留者原 owner/effectiveVisibility,提交后落库值也不被被删者覆盖。
func TestMergeKeepsSurvivorFields(t *testing.T) {
	app := newTestPimApp(t)
	addMergeOwnershipFields(t, app)

	const survivorOwner = "aaaaaaaaaaaaaaa"
	const otherOwner = "bbbbbbbbbbbbbbb"

	// 先保存的记录 created 更早,合并时是保留者。
	survivor := saveTestPerson(t, app, "张", "三", map[string]any{
		"owner": survivorOwner, "visibility": visibilityPublic, "mobile": "13900000000",
	})
	time.Sleep(5 * time.Millisecond)
	other := saveTestPerson(t, app, "张", "三", map[string]any{
		"owner": otherOwner, "visibility": visibilityPrivate, "mobile": "13800000000",
	})

	req := mergeRequest{
		Kind:      mergeKindPersons,
		EditingID: other.Id,
		OtherID:   survivor.Id,
		Fields: map[string]any{
			"last_name":   "张",
			"first_name":  "三",
			"mobile":      "13800000000",
			"trust_level": float64(3),
		},
	}

	preview, err := app.buildMergePreview(app.pb, req)
	if err != nil {
		t.Fatalf("生成预览失败: %v", err)
	}
	if preview.SurvivorID != survivor.Id {
		t.Fatalf("created 更早的记录应保留(%s),得到 %s", survivor.Id, preview.SurvivorID)
	}
	if preview.SurvivorOwner != survivorOwner {
		t.Errorf("survivorOwner 应为保留者原 owner %q,得到 %q", survivorOwner, preview.SurvivorOwner)
	}
	if preview.SurvivorVisibility != visibilityPublic {
		t.Errorf("survivorVisibility 应为保留者原可见性 %q,得到 %q",
			visibilityPublic, preview.SurvivorVisibility)
	}

	survivorID, err := app.commitMerge(app.pb, req)
	if err != nil {
		t.Fatalf("合并失败: %v", err)
	}
	if survivorID != survivor.Id {
		t.Fatalf("保留者应为 %s,得到 %s", survivor.Id, survivorID)
	}

	reloaded, err := app.pb.FindRecordById("persons", survivorID)
	if err != nil {
		t.Fatalf("重查保留者失败: %v", err)
	}
	if got := reloaded.GetString("owner"); got != survivorOwner {
		t.Errorf("合并后保留者 owner 应保持 %q,得到 %q(不应被另一侧覆盖)", survivorOwner, got)
	}
	if got := effectiveVisibility(reloaded); got != visibilityPublic {
		t.Errorf("合并后保留者 visibility 应保持 %q,得到 %q", visibilityPublic, got)
	}
	if got := reloaded.GetString("mobile"); got != "13800000000,13900000000" {
		t.Errorf("保留者 mobile 应收到合并结果,得到 %q", got)
	}
}

// addMergeUsersCollection 给测试 app 的 users 集合补上 name 字段(若缺失)并造一条用户记录,
// 用于验证合并预览里 ownerName 的解析(users.name 优先,空则回退 email)。
func addMergeUsersCollection(t *testing.T, app *application, name, email string) *core.Record {
	t.Helper()

	users, err := app.pb.FindCollectionByNameOrId("users")
	if err != nil {
		users = core.NewBaseCollection("users")
		users.Fields.Add(&core.TextField{Name: "name"})
		if err := app.pb.Save(users); err != nil {
			t.Fatalf("创建 users 集合失败: %v", err)
		}
	}
	if users.Fields.GetByName("name") == nil {
		users.Fields.Add(&core.TextField{Name: "name"})
		if err := app.pb.Save(users); err != nil {
			t.Fatalf("为 users 添加 name 字段失败: %v", err)
		}
	}

	user := core.NewRecord(users)
	user.Set("name", name)
	user.Set("email", email)
	// auth 集合的 password 字段在保存时会校验非空(即使这里只用于 display name 解析)。
	user.Set("password", "password123")
	if err := app.pb.Save(user); err != nil {
		t.Fatalf("保存 users 测试记录失败: %v", err)
	}
	return user
}

// TestBuildMergePreviewSurvivorOwnerName 预览要返回保留者 owner 的显示名:
// 与列表/详情同口径(name 优先,空则 email);owner 为空时为空串。
func TestBuildMergePreviewSurvivorOwnerName(t *testing.T) {
	app := newTestPimApp(t)
	addMergeOwnershipFields(t, app)
	owner := addMergeUsersCollection(t, app, "王五", "wang@example.com")

	// 保留者 created 更早,owner 指向真实用户。
	survivor := saveTestPerson(t, app, "张", "三", map[string]any{
		"owner": owner.Id, "visibility": visibilityPublic,
	})
	time.Sleep(5 * time.Millisecond)
	other := saveTestPerson(t, app, "张", "三", map[string]any{
		"owner": owner.Id, "visibility": visibilityPublic,
	})

	preview, err := app.buildMergePreview(app.pb, mergeRequest{
		Kind:      mergeKindPersons,
		EditingID: other.Id,
		OtherID:   survivor.Id,
		Fields:    map[string]any{"last_name": "张", "first_name": "三"},
	})
	if err != nil {
		t.Fatalf("生成预览失败: %v", err)
	}
	if preview.SurvivorOwner != owner.Id {
		t.Errorf("survivorOwner 应为 %q,得到 %q", owner.Id, preview.SurvivorOwner)
	}
	if preview.SurvivorOwnerName != "王五" {
		t.Errorf("survivorOwnerName 应为用户显示名 %q,得到 %q", "王五", preview.SurvivorOwnerName)
	}

	t.Run("owner 为空时显示名为空串", func(t *testing.T) {
		emptyOwnerSurvivor := saveTestPerson(t, app, "李", "四", nil)
		time.Sleep(5 * time.Millisecond)
		emptyOwnerOther := saveTestPerson(t, app, "李", "四", nil)

		emptyPreview, err := app.buildMergePreview(app.pb, mergeRequest{
			Kind:      mergeKindPersons,
			EditingID: emptyOwnerOther.Id,
			OtherID:   emptyOwnerSurvivor.Id,
			Fields:    map[string]any{"last_name": "李", "first_name": "四"},
		})
		if err != nil {
			t.Fatalf("生成空 owner 预览失败: %v", err)
		}
		if emptyPreview.SurvivorOwner != "" {
			t.Errorf("空 owner 的 survivorOwner 应为空串,得到 %q", emptyPreview.SurvivorOwner)
		}
		if emptyPreview.SurvivorOwnerName != "" {
			t.Errorf("空 owner 的 survivorOwnerName 应为空串,得到 %q", emptyPreview.SurvivorOwnerName)
		}
	})
}

// TestAuthorizeMergeOrderDocuments400vs403 固定鉴权顺序的实际行为(不是安全性声明):
// 记录不存在 → 400;记录存在但无权 → 403。已认证成员可据此区分两者,
// 因此 loadMergeRecords/authorizeMergeRequest 的注释不得再声称「不会泄漏记录存在性」;
// 15 位随机 id 让按 id 枚举私有记录不可行,是实际风险很低的唯一理由。
func TestAuthorizeMergeOrderDocuments400vs403(t *testing.T) {
	app := newTestPimApp(t)
	addMergeOwnershipFields(t, app)

	const ownerA = "aaaaaaaaaaaaaaa"
	privateA := saveTestPerson(t, app, "张", "三", map[string]any{
		"owner": ownerA, "visibility": visibilityPrivate,
	})
	privateB := saveTestPerson(t, app, "张", "三", map[string]any{
		"owner": ownerA, "visibility": visibilityPrivate,
	})
	viewer := saveTestPerson(t, app, "李", "四", nil)
	requestEvent := &core.RequestEvent{Auth: viewer}

	// 对方 id 不存在:加载阶段返回 400,发生在鉴权之前。
	_, _, err := loadMergeRecords(app.pb, mergeRequest{
		Kind:      mergeKindPersons,
		EditingID: privateA.Id,
		OtherID:   "zzzzzzzzzzzzzzz",
	})
	var bad *mergeBadRequestError
	if !errors.As(err, &bad) {
		t.Fatalf("不存在的记录应返回 *mergeBadRequestError(400),得到 %T(%v)", err, err)
	}

	// 两条记录都存在但无权:鉴权返回 403。
	err = app.authorizeMergeRequest(app.pb, requestEvent, mergeRequest{
		Kind:      mergeKindPersons,
		EditingID: privateA.Id,
		OtherID:   privateB.Id,
		Fields:    map[string]any{"last_name": "张", "first_name": "三"},
	})
	var apiErr *router.ApiError
	if !errors.As(err, &apiErr) {
		t.Fatalf("存在但无权应返回 *router.ApiError(403),得到 %T(%v)", err, err)
	}
	if apiErr.Status != http.StatusForbidden {
		t.Errorf("存在但无权应返回 403,得到 %d(%s)", apiErr.Status, apiErr.Message)
	}
}

// TestMergeRoutesRequireLogin 两个合并接口都挂在 /api/social 下,必须要求登录:
// 匿名调用要在进入 handler 前被 authz.RequirePermission 拒绝(401),不能依赖
// handler 的 canEdit 兜底(public 记录对匿名用户本可编辑)。
// setupPimMergeRoutes 自带 OnServe 绑定,这里手动 Trigger 一个 ServeEvent(与
// PocketBase ApiScenario 注册自定义路由的方式一致),从而走到真实路由与中间件。
func TestMergeRoutesRequireLogin(t *testing.T) {
	app := newTestPimApp(t)
	// newTestPimApp 只装 PIM 钩子;生产由 main 调 setupPimMergeRoutes,测试手动装。
	app.setupPimMergeRoutes()
	authz.RegisterRolePermissions("member", "social.read", "social.write")

	baseRouter, err := apis.NewRouter(app.pb)
	if err != nil {
		t.Fatalf("创建 API router 失败: %v", err)
	}
	serveEvent := &core.ServeEvent{App: app.pb, Router: baseRouter}
	if err := app.pb.OnServe().Trigger(serveEvent); err != nil {
		t.Fatalf("触发 OnServe 失败: %v", err)
	}
	mux, err := baseRouter.BuildMux()
	if err != nil {
		t.Fatalf("构建路由失败: %v", err)
	}

	for _, path := range []string{"/api/social/merge/preview", "/api/social/merge"} {
		t.Run(path, func(t *testing.T) {
			request := httptest.NewRequest(http.MethodPost, path, strings.NewReader(`{"kind":"persons"}`))
			request.Header.Set("content-type", "application/json")
			recorder := httptest.NewRecorder()
			mux.ServeHTTP(recorder, request)
			if recorder.Code != http.StatusUnauthorized {
				t.Errorf("匿名请求 %s 应返回 401(需要登录),得到 %d: %s",
					path, recorder.Code, recorder.Body.String())
			}
		})
	}
}

// TestValidateMergeRequestNotFoundIsBadRequest 记录不存在是用户可理解的 400,
// 而不是数据库故障;消息要说明「记录不存在」。
func TestValidateMergeRequestNotFoundIsBadRequest(t *testing.T) {
	app := newTestPimApp(t)

	_, _, err := validateMergeRequest(app.pb, mergeRequest{
		Kind:      mergeKindPersons,
		EditingID: "aaaaaaaaaaaaaaa",
		OtherID:   "bbbbbbbbbbbbbbb",
	})
	var bad *mergeBadRequestError
	if !errors.As(err, &bad) {
		t.Fatalf("记录不存在应映射为请求错误,得到 %T(%v)", err, err)
	}
	if !strings.Contains(err.Error(), "记录不存在") {
		t.Errorf("错误消息应说明记录不存在,得到 %q", err.Error())
	}
}
