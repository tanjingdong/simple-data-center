package main

import (
	"net/http"
	"strings"
	"testing"
)

func TestHelpPage(t *testing.T) {
	testApp := newSocialTestApp(t)
	mux := buildSocialWiringMux(t, testApp)

	status, body, header := socialAPIRequest(t, mux, http.MethodGet, "/help", "", "")
	if status != http.StatusOK {
		t.Fatalf("/help 应 200,得到 %d(%s)", status, body)
	}
	if contentType := header.Get("Content-Type"); !strings.Contains(contentType, "text/html") {
		t.Errorf("/help 应为 HTML,得到 Content-Type=%q", contentType)
	}
	for _, marker := range []string{
		`id="modules"`,
		`id="permissions"`,
		`id="api"`,
		`id="faq"`,
	} {
		if !strings.Contains(body, marker) {
			t.Errorf("/help 应含章节锚点 %q", marker)
		}
	}
}
