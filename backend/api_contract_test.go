package main

import (
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"os"
	"regexp"
	"sort"
	"strings"
	"testing"
)

func TestAPIContractRenderIsDeterministic(t *testing.T) {
	first := contractText()
	second := contractText()
	if first != second {
		t.Fatal("同一进程内两次渲染应完全一致")
	}

	for _, marker := range []string{
		"### POST /api/social/events",
		"happen_at",
		"importance",
		"private | share | public",
		"Authorization: Bearer sdc_",
	} {
		if !strings.Contains(first, marker) {
			t.Errorf("契约文本缺少 %q", marker)
		}
	}
}

func TestAPIContractVersionDerivedFromText(t *testing.T) {
	version := contractVersion()
	if !regexp.MustCompile(`^[0-9a-f]{12}$`).MatchString(version) {
		t.Fatalf("版本应为 12 位十六进制,得到 %q", version)
	}

	sum := sha256.Sum256([]byte(contractText()))
	want := hex.EncodeToString(sum[:])[:12]
	if version != want {
		t.Errorf("版本应由渲染文本派生:want %s, got %s", want, version)
	}
}

func TestAPIContractLookupByPattern(t *testing.T) {
	if _, ok := contractFor("PATCH /api/social/events/{id}"); !ok {
		t.Error("PATCH /api/social/events/{id} 应有契约")
	}
	if _, ok := contractFor("GET /api/social/contract"); ok {
		t.Error("契约端点自身不应有契约条目")
	}
	if _, ok := contractFor("POST /api/social/merge"); ok {
		t.Error("合并接口不在对外契约里")
	}
}

func TestAPIContractEndpointCounts(t *testing.T) {
	if len(apiContract) != 16 {
		t.Fatalf("契约应为 16 条,得到 %d", len(apiContract))
	}

	counts := map[string]int{}
	for _, endpoint := range apiContract {
		switch {
		case strings.HasPrefix(endpoint.Path, "/api/social/persons"):
			counts["persons"]++
		case strings.HasPrefix(endpoint.Path, "/api/social/organizations"):
			counts["organizations"]++
		case strings.HasPrefix(endpoint.Path, "/api/social/events"):
			counts["events"]++
		}
		if strings.Contains(endpoint.Path, "/merge") {
			t.Errorf("合并接口不应进契约: %s %s", endpoint.Method, endpoint.Path)
		}
	}
	want := map[string]int{"persons": 5, "organizations": 5, "events": 6}
	for resource, wantCount := range want {
		if counts[resource] != wantCount {
			t.Errorf("%s 契约条数应为 %d,得到 %d", resource, wantCount, counts[resource])
		}
	}
}

// TestAPIContractFieldsMatchSchema 钉住「契约字段 = schema 可写字段」,
// 防止只改 schema 不改契约。读仓库里的 pb_schema.json(测试 cwd = backend)。
func TestAPIContractFieldsMatchSchema(t *testing.T) {
	raw, err := os.ReadFile("pb_schema.json")
	if err != nil {
		t.Fatalf("读取 pb_schema.json 失败: %v", err)
	}

	var collections []struct {
		Name   string `json:"name"`
		Fields []struct {
			Name   string `json:"name"`
			System bool   `json:"system"`
		} `json:"fields"`
	}
	if err := json.Unmarshal(raw, &collections); err != nil {
		t.Fatalf("解析 pb_schema.json 失败: %v", err)
	}

	excluded := map[string]bool{
		"id": true, "owner": true, "updated_by": true,
		"created": true, "updated": true, "search_text": true,
		"collectionId": true, "collectionName": true, "expand": true,
	}

	for _, resource := range []struct{ collection, method, path string }{
		{"persons", "POST", "POST /api/social/persons"},
		{"organizations", "POST", "POST /api/social/organizations"},
		{"events", "POST", "POST /api/social/events"},
	} {
		var schemaFields []string
		for _, collection := range collections {
			if collection.Name != resource.collection {
				continue
			}
			for _, field := range collection.Fields {
				if field.System || excluded[field.Name] {
					continue
				}
				schemaFields = append(schemaFields, field.Name)
			}
		}
		sort.Strings(schemaFields)

		endpoint, ok := contractFor(resource.path)
		if !ok {
			t.Fatalf("%s 缺少契约", resource.path)
		}
		var contractFields []string
		for _, field := range endpoint.Fields {
			contractFields = append(contractFields, field.Name)
		}
		sort.Strings(contractFields)

		if strings.Join(schemaFields, ",") != strings.Join(contractFields, ",") {
			t.Errorf("%s 契约字段与 schema 不一致\nschema: %v\n契约:   %v",
				resource.collection, schemaFields, contractFields)
		}
	}
}

// TestAPIContractRoutesExist 钉住「契约里的每条端点都真实注册」。
func TestAPIContractRoutesExist(t *testing.T) {
	testApp := newSocialTestApp(t)
	baseRouter, _ := buildSocialWiringRouter(t, testApp)

	for _, endpoint := range apiContract {
		if !baseRouter.HasRoute(endpoint.Method, endpoint.Path) {
			t.Errorf("契约端点未注册: %s %s", endpoint.Method, endpoint.Path)
		}
	}
}
func contractErrors(endpoint contractEndpoint, want string) bool {
	for _, item := range endpoint.Errors {
		if item == want {
			return true
		}
	}
	return false
}

// TestAPIContractWriteErrors 钉住每个写方法的错误集合:
// POST 不可能 404;PATCH/DELETE 有 404;三者都受写限流约束,必须声明 429。
func TestAPIContractWriteErrors(t *testing.T) {
	for _, path := range []string{
		"POST /api/social/persons",
		"POST /api/social/organizations",
		"POST /api/social/events",
	} {
		endpoint, ok := contractFor(path)
		if !ok {
			t.Fatalf("%s 缺少契约", path)
		}
		if contractErrors(endpoint, "404 不存在") {
			t.Errorf("%s 不应声明 404", path)
		}
		if !contractErrors(endpoint, "429 写入过频") {
			t.Errorf("%s 应声明 429", path)
		}
	}

	for _, path := range []string{
		"PATCH /api/social/events/{id}",
		"DELETE /api/social/events/{id}",
		"DELETE /api/social/persons/{id}",
	} {
		endpoint, ok := contractFor(path)
		if !ok {
			t.Fatalf("%s 缺少契约", path)
		}
		if !contractErrors(endpoint, "429 写入过频") {
			t.Errorf("%s 应声明 429", path)
		}
	}

	patch, _ := contractFor("PATCH /api/social/events/{id}")
	if !contractErrors(patch, "404 不存在") {
		t.Error("PATCH 应声明 404")
	}

	// 列表接口的 400:person/org/type 互斥,契约必须能自洽地解释自己的 400。
	list, _ := contractFor("GET /api/social/events")
	if !contractErrors(list, "400 校验失败") {
		t.Error("GET /events 应声明 400")
	}
	if !strings.Contains(contractText(), "互斥") {
		t.Error("契约应说明 person/org/type 互斥")
	}
}
