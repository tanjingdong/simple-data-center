package main

import (
	"encoding/json"
	"os"
	"reflect"
	"strings"
	"testing"
)

// pbSchemaField / pbSchemaCollection 只声明本测试需要断言的字段,
// 用于读取 backend/pb_schema.json(PB 管理后台手工导入的集合定义)。
type pbSchemaField struct {
	ID           string   `json:"id"`
	Name         string   `json:"name"`
	Type         string   `json:"type"`
	CollectionID string   `json:"collectionId"`
	MaxSelect    int      `json:"maxSelect"`
	Values       []string `json:"values"`
}

type pbSchemaCollection struct {
	ID         string          `json:"id"`
	Name       string          `json:"name"`
	ListRule   *string         `json:"listRule"`
	ViewRule   *string         `json:"viewRule"`
	CreateRule *string         `json:"createRule"`
	UpdateRule *string         `json:"updateRule"`
	DeleteRule *string         `json:"deleteRule"`
	Fields     []pbSchemaField `json:"fields"`
	Indexes    []string        `json:"indexes"`
}

// loadPBSchema 读取当前工作目录(backend/)下的 pb_schema.json。
func loadPBSchema(t *testing.T) []pbSchemaCollection {
	t.Helper()
	raw, err := os.ReadFile("pb_schema.json")
	if err != nil {
		t.Fatalf("读取 pb_schema.json 失败: %v", err)
	}
	var collections []pbSchemaCollection
	if err := json.Unmarshal(raw, &collections); err != nil {
		t.Fatalf("解析 pb_schema.json 失败: %v", err)
	}
	if len(collections) == 0 {
		t.Fatal("pb_schema.json 未定义任何集合")
	}
	return collections
}

func findSchemaField(col pbSchemaCollection, name string) (pbSchemaField, bool) {
	for _, f := range col.Fields {
		if f.Name == name {
			return f, true
		}
	}
	return pbSchemaField{}, false
}

func hasSchemaIndex(indexes []string, indexName string) bool {
	for _, idx := range indexes {
		if strings.Contains(idx, "`"+indexName+"`") {
			return true
		}
	}
	return false
}

// TestSocialSchema 校验 persons/organizations/events 三个集合已具备
// owner(relation → users)、visibility(private/share/public)字段与索引,
// 且五个 PB API 规则全部为 null(关闭 PB 直连,后续由 /api/social 自定义路由承担)。
func TestSocialSchema(t *testing.T) {
	collections := loadPBSchema(t)

	byName := make(map[string]pbSchemaCollection, len(collections))
	for _, c := range collections {
		byName[c.Name] = c
	}

	wantVisibility := []string{"private", "share", "public"}

	for _, name := range []string{"persons", "organizations", "events"} {
		t.Run(name, func(t *testing.T) {
			col, ok := byName[name]
			if !ok {
				t.Fatalf("pb_schema.json 缺少集合 %q", name)
			}

			// 1) 五个 API 规则必须为 null(关闭 PB 直连)。
			rules := []struct {
				name string
				got  *string
			}{
				{"listRule", col.ListRule},
				{"viewRule", col.ViewRule},
				{"createRule", col.CreateRule},
				{"updateRule", col.UpdateRule},
				{"deleteRule", col.DeleteRule},
			}
			for _, r := range rules {
				if r.got != nil {
					t.Errorf("%s.%s 应为 null(关闭 PB 规则),得到 %q", name, r.name, *r.got)
				}
			}

			// 2) owner:relation → _pb_users_auth_,maxSelect 1。
			owner, ok := findSchemaField(col, "owner")
			if !ok {
				t.Errorf("%s 缺少 owner 字段", name)
			} else {
				if owner.Type != "relation" {
					t.Errorf("%s.owner.type 应为 relation,得到 %q", name, owner.Type)
				}
				if owner.CollectionID != "_pb_users_auth_" {
					t.Errorf("%s.owner.collectionId 应为 _pb_users_auth_,得到 %q", name, owner.CollectionID)
				}
				if owner.MaxSelect != 1 {
					t.Errorf("%s.owner.maxSelect 应为 1,得到 %d", name, owner.MaxSelect)
				}
			}

			// 3) visibility:select,值恰为 private/share/public。
			visibility, ok := findSchemaField(col, "visibility")
			if !ok {
				t.Errorf("%s 缺少 visibility 字段", name)
			} else {
				if visibility.Type != "select" {
					t.Errorf("%s.visibility.type 应为 select,得到 %q", name, visibility.Type)
				}
				if !reflect.DeepEqual(visibility.Values, wantVisibility) {
					t.Errorf("%s.visibility.values 应为 %v,得到 %v", name, wantVisibility, visibility.Values)
				}
			}

			// 4) 两个索引:idx_<collection>_owner、idx_<collection>_visibility。
			for _, field := range []string{"owner", "visibility"} {
				indexName := "idx_" + name + "_" + field
				if !hasSchemaIndex(col.Indexes, indexName) {
					t.Errorf("%s.indexes 缺少索引 %q,现有: %v", name, indexName, col.Indexes)
				}
			}
		})
	}
}
