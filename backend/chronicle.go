package main

import (
	"log"

	"github.com/pocketbase/pocketbase/core"
)

// setupChronicle 注册大事纪模块启动时的存量回填。
func (app *application) setupChronicle() {
	app.pb.OnServe().BindFunc(func(e *core.ServeEvent) error {
		if err := app.backfillChronicleFields(); err != nil {
			log.Printf("警告:大事纪字段回填失败: %v", err)
		}
		return e.Next()
	})
}

// backfillChronicleFields 把存量事件补齐到新约束:
//   - importance 空值(0)→ 2(记录级);
//   - updated_by 空值 → owner(仅 owner 非空的行)。
//
// 必须用裸 SQL:走 app.Save 会让 autodate 的 updated 被刷成回填时刻,
// 而 updated 现在要作为「最后更新时间」展示,1849 行的历史会被一次性污染。
// 幂等:只命中 importance=0、updated_by 为空的行;schema 未导入时跳过。
func (app *application) backfillChronicleFields() error {
	collection, err := app.pb.FindCollectionByNameOrId(socialEventsCollection)
	if err != nil {
		log.Printf("警告:events 集合不存在,跳过大事纪回填")
		return nil
	}
	if collection.Fields.GetByName("importance") == nil ||
		collection.Fields.GetByName("updated_by") == nil {
		log.Printf("警告:events 缺少 importance/updated_by 字段,跳过大事纪回填(请先导入 pb_schema.json)")
		return nil
	}

	importanceResult, err := app.pb.DB().
		NewQuery("UPDATE events SET importance = 2 WHERE importance = 0").
		Execute()
	if err != nil {
		return err
	}
	updatedByResult, err := app.pb.DB().
		NewQuery("UPDATE events SET updated_by = owner WHERE (updated_by = '' OR updated_by IS NULL) AND owner != ''").
		Execute()
	if err != nil {
		return err
	}

	importanceRows, _ := importanceResult.RowsAffected()
	updatedByRows, _ := updatedByResult.RowsAffected()
	if importanceRows > 0 || updatedByRows > 0 {
		log.Printf("大事纪回填:importance %d 行,updated_by %d 行", importanceRows, updatedByRows)
	}
	return nil
}
