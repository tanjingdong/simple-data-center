package main

import (
	"testing"

	"github.com/pocketbase/dbx"
)

// TestBackfillChronicleFields 锁定存量回填语义:
//   - importance = 0 → 2(记录级);
//   - updated_by 为空 → owner;
//   - 回填不得改写 autodate 的 updated(它要作为「最后更新时间」展示);
//   - 幂等:重复执行不报错。
func TestBackfillChronicleFields(t *testing.T) {
	testApp := newSocialEventTestApp(t)
	owner := saveSocialTestUser(t, testApp, "owner@example.com", "甲", "member")
	event := saveSocialEvent(t, testApp, map[string]any{
		"summary": "旧记录", "visibility": visibilityPublic, "owner": owner.Id,
	})
	// 模拟迁移前的存量行:importance=0、updated_by 为空
	if _, err := testApp.DB().NewQuery("UPDATE events SET importance = 0, updated_by = '' WHERE id = {:id}").
		Bind(dbx.Params{"id": event.Id}).Execute(); err != nil {
		t.Fatal(err)
	}
	before := findSavedSocialEvent(t, testApp, event.Id).GetString("updated")

	app := socialTestApplication(testApp)
	if err := app.backfillChronicleFields(); err != nil {
		t.Fatal(err)
	}
	saved := findSavedSocialEvent(t, testApp, event.Id)
	if saved.GetFloat("importance") != 2 || saved.GetString("updated_by") != owner.Id {
		t.Fatalf("回填结果不符: importance=%v updated_by=%q", saved.GetFloat("importance"), saved.GetString("updated_by"))
	}
	if saved.GetString("updated") != before {
		t.Fatal("回填不得改写 updated")
	}
	// 幂等:第二次执行不报错
	if err := app.backfillChronicleFields(); err != nil {
		t.Fatal(err)
	}
}
