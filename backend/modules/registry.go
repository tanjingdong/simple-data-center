package modules

import (
	"strings"
	"sync"
)

// Module 是一个功能模块的入口定义。
// 清单属于代码：运行期只读，改模块 = 改代码 + 重新编译。
type Module struct {
	Key         string `json:"key"`         // 稳定标识，小写，单词间用 -
	Title       string `json:"title"`       // 大厅卡片标题
	Description string `json:"description"` // 大厅卡片描述
	Icon        string `json:"icon"`        // 前端图标映射键
	DefaultVisible bool `json:"default_visible"` // true = 对所有登录用户默认可见，不进授予矩阵
}

var (
	mu       sync.RWMutex
	registry []Module
	index    = map[string]int{}
)

// Register 注册模块；同 key 覆盖且保持原位置。启动期调用。
func Register(m Module) {
	mu.Lock()
	defer mu.Unlock()

	if i, ok := index[m.Key]; ok {
		registry[i] = m
		return
	}

	index[m.Key] = len(registry)
	registry = append(registry, m)
}

// All 返回注册顺序的副本。
func All() []Module {
	mu.RLock()
	defer mu.RUnlock()

	out := make([]Module, len(registry))
	copy(out, registry)
	return out
}

// Registered 判断 key 是否已注册。
func Registered(key string) bool {
	mu.RLock()
	defer mu.RUnlock()

	_, ok := index[key]
	return ok
}

// SanitizeKeys 去空白、去空、去重，只保留已注册的 key，保持入参顺序。
func SanitizeKeys(keys []string) []string {
	out := make([]string, 0, len(keys))
	seen := map[string]bool{}

	for _, raw := range keys {
		key := strings.TrimSpace(raw)
		if key == "" || seen[key] || !Registered(key) {
			continue
		}
		seen[key] = true
		out = append(out, key)
	}

	return out
}
