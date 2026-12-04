package main

import (
	"strings"
	"testing"
	"time"

	"github.com/pocketbase/pocketbase/core"
)

// TestSocialRecordJSON 校验 /api/social 单条记录的序列化:
//   - persons 详情(includeSensitive=true)把密文 id_card 换成明文;
//   - 列表(includeSensitive=false)完全不下发 id_card 键;
//   - access 来自 accessOfRecord(owner 视角 own、非 owner 视角 share);
//   - ownerName 为 owner 用户的 name。
func TestSocialRecordJSON(t *testing.T) {
	t.Setenv("PIM_ENC_KEY", testEncKey)

	testApp := newSocialTestApp(t)
	app := socialTestApplication(testApp)

	owner := saveSocialTestUser(t, testApp, "owner@example.com", "张三")

	plainIdCard := "430101199001011234"
	cipherIdCard := encryptIdCard(plainIdCard)
	if !strings.HasPrefix(cipherIdCard, encPrefix) {
		t.Fatalf("测试前置条件失败:id_card 应已加密,得到 %q", cipherIdCard)
	}

	person := saveSocialTestRecord(t, testApp, "persons", map[string]any{
		"last_name":  "康",
		"first_name": "勇",
		"id_card":    cipherIdCard,
		"owner":      owner.Id,
		"visibility": visibilityPrivate,
	})

	detail := app.socialRecordJSON(person, owner.Id, false, true)
	if got := detail["id_card"]; got != plainIdCard {
		t.Errorf("详情应返回解密后的 id_card %q,得到 %v", plainIdCard, got)
	}
	if got := detail["access"]; got != string(accessOwn) {
		t.Errorf("owner 的 access 应为 %q,得到 %v", string(accessOwn), got)
	}
	if got := detail["ownerName"]; got != "张三" {
		t.Errorf("ownerName 应为 %q,得到 %v", "张三", got)
	}
	if got := detail["last_name"]; got != "康" {
		t.Errorf("FieldsData 基础字段 last_name 应保留,得到 %v", got)
	}
	if got := detail["id"]; got != person.Id {
		t.Errorf("响应应包含记录 id %q,得到 %v", person.Id, got)
	}
	// 序列化不得回写原记录,否则后续保存会把明文写回数据库。
	if got := person.GetString("id_card"); got != cipherIdCard {
		t.Errorf("序列化不应改动原记录的 id_card,得到 %q,期望 %q", got, cipherIdCard)
	}

	listItem := app.socialRecordJSON(person, owner.Id, false, false)
	if _, ok := listItem["id_card"]; ok {
		t.Errorf("列表序列化不应包含 id_card 键,得到 %v", listItem["id_card"])
	}
	if got := listItem["access"]; got != string(accessOwn) {
		t.Errorf("列表项的 access 应为 %q,得到 %v", string(accessOwn), got)
	}
	if got := listItem["ownerName"]; got != "张三" {
		t.Errorf("列表项的 ownerName 应为 %q,得到 %v", "张三", got)
	}

	// access 必须来自 accessOfRecord,而不是按 owner 硬编码。
	viewer := saveSocialTestUser(t, testApp, "viewer@example.com", "李四")
	shared := saveSocialTestRecord(t, testApp, "persons", map[string]any{
		"last_name":  "王",
		"first_name": "五",
		"owner":      owner.Id,
		"visibility": visibilityShare,
	})
	if got := app.socialRecordJSON(shared, viewer.Id, false, false)["access"]; got != string(accessShare) {
		t.Errorf("非 owner 查看 share 记录的 access 应为 %q,得到 %v", string(accessShare), got)
	}
}

// TestOwnerNames 校验批量 owner 名称解析:
//   - 一次查询 users,按 owner id 返回 name,无 name 回退 email;
//   - 重复 owner 只保留一个条目;
//   - 无 owner、owner 用户不存在或不在记录中的用户不出现在 map 中(取值为空串)。
func TestOwnerNames(t *testing.T) {
	testApp := newSocialTestApp(t)
	app := socialTestApplication(testApp)

	alice := saveSocialTestUser(t, testApp, "alice@example.com", "爱丽丝")
	bob := saveSocialTestUser(t, testApp, "bob@example.com", "") // 无 name → 回退 email
	unused := saveSocialTestUser(t, testApp, "unused@example.com", "未使用")

	person := saveSocialTestRecord(t, testApp, "persons", map[string]any{
		"last_name":  "康",
		"first_name": "勇",
		"owner":      alice.Id,
	})
	// 同一个 owner 的第二条记录:不得产生第二个条目。
	event := saveSocialTestRecord(t, testApp, "events", map[string]any{
		"happen_at":  time.Date(2026, 12, 2, 0, 0, 0, 0, time.UTC),
		"summary":    "与爱丽丝相关的事件",
		"importance": 2,
		"owner":      alice.Id,
	})
	org := saveSocialTestRecord(t, testApp, "organizations", map[string]any{
		"name":  "甲公司",
		"owner": bob.Id,
	})
	ownerless := saveSocialTestRecord(t, testApp, "events", map[string]any{
		"happen_at":  time.Date(2026, 12, 1, 0, 0, 0, 0, time.UTC),
		"summary":    "无主事件",
		"importance": 2,
	})
	// 未入库的记录即可覆盖 owner 用户已被删除的场景。
	stale := core.NewRecord(person.Collection())
	stale.Set("owner", "missingowner123")

	names := app.ownerNames([]*core.Record{person, event, org, ownerless, stale})

	if len(names) != 2 {
		t.Errorf("应只为 2 个有效 owner 返回名称,得到 %d 条: %v", len(names), names)
	}
	if got := names[alice.Id]; got != "爱丽丝" {
		t.Errorf("alice 的 ownerName 应为 %q,得到 %q", "爱丽丝", got)
	}
	if got := names[bob.Id]; got != "bob@example.com" {
		t.Errorf("bob 无 name 时应回退 email %q,得到 %q", "bob@example.com", got)
	}
	if _, ok := names[""]; ok {
		t.Errorf("空 owner 不应出现在 map 中,得到 %v", names[""])
	}
	if _, ok := names[unused.Id]; ok {
		t.Errorf("未被任何记录引用的用户不应出现在 map 中,得到 %q", names[unused.Id])
	}
	if _, ok := names["missingowner123"]; ok {
		t.Errorf("owner 用户不存在时不应出现在 map 中,得到 %q", names["missingowner123"])
	}
	if got := names["missingowner123"]; got != "" {
		t.Errorf("owner 用户不存在时取值应为空串,得到 %q", got)
	}
	if got := app.ownerNames(nil); len(got) != 0 {
		t.Errorf("空记录列表应返回空 map,得到 %v", got)
	}
}
