package main

import (
	"reflect"
	"testing"
)

func TestSameRoleSet(t *testing.T) {
	cases := []struct {
		name string
		a    []string
		b    []string
		want bool
	}{
		{"nil 与 member 视为不同（防自降级）", nil, []string{"member"}, false},
		{"空数组与 member 视为不同", []string{}, []string{"member"}, false},
		{"顺序无关", []string{"finance", "member"}, []string{"member", "finance"}, true},
		{"重复与空白无关", []string{" member ", "member", ""}, []string{"member"}, true},
		{"多角色不同", []string{"member", "finance"}, []string{"member"}, false},
	}
	for _, c := range cases {
		t.Run(c.name, func(t *testing.T) {
			if got := sameRoleSet(c.a, c.b); got != c.want {
				t.Errorf("sameRoleSet(%v, %v) = %v, want %v", c.a, c.b, got, c.want)
			}
		})
	}
}

func TestNormalizeRoleCodes(t *testing.T) {
	cases := []struct {
		name string
		in   []string
		want []string
	}{
		{"nil", nil, []string{"member"}},
		{"自定义角色补齐底座", []string{"finance"}, []string{"member", "finance"}},
		{"已有底座不重复", []string{"member", "finance"}, []string{"member", "finance"}},
		{"底座永远在前", []string{"finance", "member"}, []string{"member", "finance"}},
		{"去空去重", []string{"", "member", "member", "finance", "finance"}, []string{"member", "finance"}},
	}
	for _, c := range cases {
		t.Run(c.name, func(t *testing.T) {
			if got := normalizeRoleCodes(c.in); !reflect.DeepEqual(got, c.want) {
				t.Errorf("normalizeRoleCodes(%v) = %v, want %v", c.in, got, c.want)
			}
		})
	}
}
