package main

import (
	"crypto/sha256"
	"encoding/hex"
	"fmt"
	"net/http"
	"sort"
	"strings"
	"sync"

	"github.com/pocketbase/pocketbase/core"
)

// 契约只覆盖三个资源的增删改查,不含合并接口。
// 字段与 pb_schema.json 的可写业务字段一一对应(测试会校验)。

type contractField struct {
	Name     string
	Type     string
	Required bool
	Values   []string
	Note     string
}

type contractParam struct {
	Name string
	In   string // query | path
	Type string
	Note string
}

type contractEndpoint struct {
	Method     string
	Path       string
	Permission string
	Summary    string
	// Partial 为真时所有字段都是可选的(PATCH 语义)。
	Partial  bool
	Params   []contractParam
	Fields   []contractField
	Response string
	Errors   []string
}

func cf(name, typ string, required bool, note string) contractField {
	return contractField{Name: name, Type: typ, Required: required, Note: note}
}

func cfv(name, typ string, required bool, values ...string) contractField {
	return contractField{Name: name, Type: typ, Required: required, Values: values}
}

func qp(name, typ, note string) contractParam {
	return contractParam{Name: name, In: "query", Type: typ, Note: note}
}

func pp(name string) contractParam {
	return contractParam{Name: name, In: "path", Type: "text"}
}

var (
	readErrors   = []string{"401 未登录", "403 无权限"}
	listErrors   = []string{"400 校验失败", "401 未登录", "403 无权限"}
	oneErrors    = []string{"401 未登录", "403 无权限", "404 不存在"}
	postErrors   = []string{"400 校验失败", "401 未登录", "403 无权限", "429 写入过频"}
	patchErrors  = []string{"400 校验失败", "401 未登录", "403 无权限", "404 不存在", "429 写入过频"}
	deleteErrors = []string{"401 未登录", "403 无权限", "404 不存在", "429 写入过频"}
)

func personFields() []contractField {
	return []contractField{
		cf("last_name", "text", true, ""),
		cf("first_name", "text", true, ""),
		cfv("gender", "select", false, "男", "女"),
		cf("birthday", "date", false, "yyyy-MM-dd"),
		cf("id_card", "text", false, "写入加密，详情返回解密"),
		cf("ethnicity", "text", false, ""),
		cfv("blood_type", "select", false, "A", "B", "AB", "O"),
		cf("zodiac", "text", false, ""),
		cf("native_place", "text", false, ""),
		cf("birth_place", "text", false, ""),
		cf("political_status", "text", false, ""),
		cf("person_tags", "text", false, "逗号分隔"),
		cf("social_tags", "text", false, "逗号分隔"),
		cf("nickname", "text", false, ""),
		cf("legal_info", "text", false, ""),
		cf("graduate_school", "text", false, ""),
		cfv("degree", "select", false, "专科", "本科", "硕士", "博士"),
		cf("major", "text", false, ""),
		cf("continuing_edu", "text", false, ""),
		cf("mobile", "text", false, ""),
		cf("office_phone", "text", false, ""),
		cf("email", "text", false, ""),
		cf("office_address", "text", false, ""),
		cf("home_address", "text", false, ""),
		cf("interests", "text", false, ""),
		cf("children_info", "text", false, ""),
		cf("taboo", "text", false, ""),
		cf("concern", "text", false, ""),
		cf("trust_level", "number", false, "1–5，0 拒绝"),
		cfv("visibility", "select", true, "private", "share", "public"),
	}
}

func organizationFields() []contractField {
	return []contractField{
		cf("name", "text", true, ""),
		cf("type", "text", false, ""),
		cf("importance_level", "number", false, "1–5，0 拒绝"),
		cf("phone", "text", false, ""),
		cf("email", "text", false, ""),
		cf("map", "url", false, ""),
		cf("address", "text", false, ""),
		cf("notes", "text", false, ""),
		cfv("visibility", "select", true, "private", "share", "public"),
	}
}

func eventFields() []contractField {
	return []contractField{
		cf("happen_at", "date", true, "yyyy-MM-dd"),
		cf("type", "text", false, ""),
		cf("summary", "text", true, "纪要，可含 @参与方 token"),
		cf("importance", "number", true, "1–5，0 拒绝"),
		cf("tags", "json", false, "字符串数组，不带 #"),
		cfv("visibility", "select", true, "private", "share", "public"),
	}
}

var apiContract = []contractEndpoint{
	// persons
	{
		Method: "GET", Path: "/api/social/persons", Permission: "social.read",
		Summary:  "联系人列表(可见范围内全量,不含身份证号)。",
		Response: `{"items":[{"id":"...","last_name":"张","first_name":"三","visibility":"private"}]}`,
		Errors:   readErrors,
	},
	{
		Method: "GET", Path: "/api/social/persons/{id}", Permission: "social.read",
		Summary:  "联系人详情(身份证号解密后返回)。",
		Params:   []contractParam{pp("id")},
		Response: `{"id":"...","last_name":"张","first_name":"三","id_card":"...","visibility":"private"}`,
		Errors:   oneErrors,
	},
	{
		Method: "POST", Path: "/api/social/persons", Permission: "social.write",
		Summary:  "新建联系人。visibility 必填;owner 由服务端写入。",
		Fields:   personFields(),
		Response: `{"id":"...","last_name":"张","first_name":"三","visibility":"private"}`,
		Errors:   postErrors,
	},
	{
		Method: "PATCH", Path: "/api/social/persons/{id}", Permission: "social.write",
		Summary: "部分更新联系人;不提交的字段保持不变。",
		Partial: true, Params: []contractParam{pp("id")},
		Fields:   personFields(),
		Response: `{"id":"...","last_name":"张","first_name":"三","visibility":"private"}`,
		Errors:   patchErrors,
	},
	{
		Method: "DELETE", Path: "/api/social/persons/{id}", Permission: "social.write",
		Summary:  "删除联系人。成功返回 204,无响应体。",
		Params:   []contractParam{pp("id")},
		Response: "HTTP 204,无响应体",
		Errors:   deleteErrors,
	},

	// organizations
	{
		Method: "GET", Path: "/api/social/organizations", Permission: "social.read",
		Summary:  "组织列表(可见范围内全量)。",
		Response: `{"items":[{"id":"...","name":"甲公司","visibility":"private"}]}`,
		Errors:   readErrors,
	},
	{
		Method: "GET", Path: "/api/social/organizations/{id}", Permission: "social.read",
		Summary:  "组织详情。",
		Params:   []contractParam{pp("id")},
		Response: `{"id":"...","name":"甲公司","visibility":"private"}`,
		Errors:   oneErrors,
	},
	{
		Method: "POST", Path: "/api/social/organizations", Permission: "social.write",
		Summary:  "新建组织。visibility 必填;owner 由服务端写入。",
		Fields:   organizationFields(),
		Response: `{"id":"...","name":"甲公司","visibility":"private"}`,
		Errors:   postErrors,
	},
	{
		Method: "PATCH", Path: "/api/social/organizations/{id}", Permission: "social.write",
		Summary: "部分更新组织;不提交的字段保持不变。",
		Partial: true, Params: []contractParam{pp("id")},
		Fields:   organizationFields(),
		Response: `{"id":"...","name":"甲公司","visibility":"private"}`,
		Errors:   patchErrors,
	},
	{
		Method: "DELETE", Path: "/api/social/organizations/{id}", Permission: "social.write",
		Summary:  "删除组织。成功返回 204,无响应体。",
		Params:   []contractParam{pp("id")},
		Response: "HTTP 204,无响应体",
		Errors:   deleteErrors,
	},

	// events
	{
		Method: "GET", Path: "/api/social/events", Permission: "social.read",
		Summary: "事件列表(可见范围内,可按参与方/类型筛选,分页)。",
		Params: []contractParam{
			qp("person", "text", "联系人 id；与 org/type 互斥"),
			qp("org", "text", "组织 id；与 person/type 互斥"),
			qp("type", "text", "事件类型；与 person/org 互斥；任职可传 employment"),
			qp("page", "int", "页码,默认 1"),
			qp("perPage", "int", "每页条数,默认 50,上限 200"),
		},
		Response: `{"items":[{"id":"...","happen_at":"2026-05-01","summary":"年度考核","importance":3,"visibility":"public"}],"page":1,"perPage":50,"totalItems":1,"totalPages":1}`,
		Errors:   listErrors,
	},
	{
		Method: "GET", Path: "/api/social/events/search", Permission: "social.read",
		Summary: "按纪要关键词检索事件,分页。",
		Params: []contractParam{
			qp("q", "text", "关键词,匹配 summary"),
			qp("page", "int", "页码,默认 1"),
			qp("perPage", "int", "每页条数,默认 50,上限 200"),
		},
		Response: `{"items":[{"id":"...","happen_at":"2026-05-01","summary":"年度考核","importance":3}],"page":1,"perPage":50,"totalItems":1,"totalPages":1}`,
		Errors:   readErrors,
	},
	{
		Method: "GET", Path: "/api/social/events/{id}", Permission: "social.read",
		Summary:  "事件详情。",
		Params:   []contractParam{pp("id")},
		Response: `{"id":"...","happen_at":"2026-05-01","type":"","summary":"年度考核","importance":3,"tags":[],"visibility":"public"}`,
		Errors:   oneErrors,
	},
	{
		Method: "POST", Path: "/api/social/events", Permission: "social.write",
		Summary:  "新建事件。visibility 与 importance 必填;owner/updated_by 由服务端写入。",
		Fields:   eventFields(),
		Response: `{"id":"...","happen_at":"2026-05-01","summary":"年度考核","importance":3,"visibility":"public"}`,
		Errors:   postErrors,
	},
	{
		Method: "PATCH", Path: "/api/social/events/{id}", Permission: "social.write",
		Summary: "部分更新事件;不提交的字段保持不变。",
		Partial: true, Params: []contractParam{pp("id")},
		Fields:   eventFields(),
		Response: `{"id":"...","happen_at":"2026-05-01","summary":"年度考核","importance":3,"visibility":"public"}`,
		Errors:   patchErrors,
	},
	{
		Method: "DELETE", Path: "/api/social/events/{id}", Permission: "social.write",
		Summary:  "删除事件。成功返回 204,无响应体。",
		Params:   []contractParam{pp("id")},
		Response: "HTTP 204,无响应体",
		Errors:   deleteErrors,
	},
}

func renderContractEndpoint(endpoint contractEndpoint) string {
	var builder strings.Builder

	builder.WriteString("### " + endpoint.Method + " " + endpoint.Path + "\n")
	builder.WriteString(endpoint.Summary + "\n")
	builder.WriteString("权限：" + endpoint.Permission + "\n")
	builder.WriteString("鉴权：会话，或 Authorization: Bearer sdc_…\n")

	if len(endpoint.Params) > 0 {
		builder.WriteString("参数：\n")
		for _, param := range endpoint.Params {
			fmt.Fprintf(&builder, "  %-10s %-6s %-6s %s\n",
				param.Name, param.Type, param.In, param.Note)
		}
	}

	if len(endpoint.Fields) > 0 {
		builder.WriteString("请求体（JSON）：\n")
		for _, field := range endpoint.Fields {
			mark := "可选"
			if field.Required && !endpoint.Partial {
				mark = "必填"
			}
			detail := field.Note
			if len(field.Values) > 0 {
				detail = strings.Join(field.Values, " | ")
			}
			fmt.Fprintf(&builder, "  %-16s %-8s %-4s %s\n",
				field.Name, field.Type, mark, detail)
		}
	}

	if endpoint.Response != "" {
		builder.WriteString("响应示例：" + endpoint.Response + "\n")
	}
	if len(endpoint.Errors) > 0 {
		builder.WriteString("错误：" + strings.Join(endpoint.Errors, "；") + "\n")
	}

	return builder.String()
}

var (
	contractOnce  sync.Once
	contractCache string
)

// contractText 按 METHOD+PATH 排序渲染全部端点,同一进程内结果稳定。
func contractText() string {
	contractOnce.Do(func() {
		endpoints := append([]contractEndpoint(nil), apiContract...)
		sort.Slice(endpoints, func(i, j int) bool {
			left := endpoints[i].Method + " " + endpoints[i].Path
			right := endpoints[j].Method + " " + endpoints[j].Path
			return left < right
		})

		var builder strings.Builder
		for _, endpoint := range endpoints {
			builder.WriteString(renderContractEndpoint(endpoint))
			builder.WriteString("\n")
		}
		contractCache = builder.String()
	})
	return contractCache
}

// contractVersion 是渲染文本的 SHA-256 前 12 位;文本变则版本变。
func contractVersion() string {
	sum := sha256.Sum256([]byte(contractText()))
	return hex.EncodeToString(sum[:])[:12]
}

// contractFor 按路由模式(含方法,如 "PATCH /api/social/events/{id}")查找契约。
func contractFor(pattern string) (contractEndpoint, bool) {
	for _, endpoint := range apiContract {
		if endpoint.Method+" "+endpoint.Path == pattern {
			return endpoint, true
		}
	}
	return contractEndpoint{}, false
}

// apiContractHandler 返回 GET /api/social/contract 的响应。
func (app *application) apiContractHandler(re *core.RequestEvent) error {
	return re.JSON(http.StatusOK, map[string]any{
		"version": contractVersion(),
		"text":    contractText(),
	})
}
