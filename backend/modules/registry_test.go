package modules

import (
	"reflect"
	"testing"
)

func resetRegistry() {
	registry = nil
	index = map[string]int{}
}

func TestRegisterKeepsOrderAndOverwritesInPlace(t *testing.T) {
	resetRegistry()
	Register(Module{Key: "files", Title: "我的文件"})
	Register(Module{Key: "user-setting", Title: "用户设置", DefaultVisible: true})
	Register(Module{Key: "files", Title: "文件"})

	got := All()
	want := []Module{
		{Key: "files", Title: "文件"},
		{Key: "user-setting", Title: "用户设置", DefaultVisible: true},
	}
	if !reflect.DeepEqual(got, want) {
		t.Fatalf("All() = %#v, want %#v", got, want)
	}
}

func TestAllReturnsCopy(t *testing.T) {
	resetRegistry()
	Register(Module{Key: "files", Title: "我的文件"})

	got := All()
	got[0].Title = "被改了"

	if All()[0].Title != "我的文件" {
		t.Fatal("All() 返回的切片被外部修改后影响了注册表")
	}
}

func TestSanitizeKeys(t *testing.T) {
	resetRegistry()
	Register(Module{Key: "files"})
	Register(Module{Key: "user-setting", DefaultVisible: true})

	cases := []struct {
		in   []string
		want []string
	}{
		{[]string{"files", " ghost ", "files", ""}, []string{"files"}},
		{[]string{"user-setting", "files"}, []string{"user-setting", "files"}},
		{[]string{}, []string{}},
	}
	for _, c := range cases {
		if got := SanitizeKeys(c.in); !reflect.DeepEqual(got, c.want) {
			t.Errorf("SanitizeKeys(%v) = %v, want %v", c.in, got, c.want)
		}
	}
}
