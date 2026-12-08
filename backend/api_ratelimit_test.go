package main

import (
	"testing"
	"time"
)

// fakeClock 让限流测试不必等待真实时间。
type fakeClock struct {
	t time.Time
}

func (c *fakeClock) now() time.Time { return c.t }
func (c *fakeClock) advance(d time.Duration) {
	c.t = c.t.Add(d)
}

func mustAllow(t *testing.T, limiter *apiRateLimiter, userID string) {
	t.Helper()
	allowed, retry := limiter.Allow(userID)
	if !allowed {
		t.Fatalf("用户 %s 的请求本应放行,却被拒绝(retryAfter=%v)", userID, retry)
	}
	if retry != 0 {
		t.Fatalf("放行时 retryAfter 应为 0,得到 %v", retry)
	}
}

func mustDeny(t *testing.T, limiter *apiRateLimiter, userID string) time.Duration {
	t.Helper()
	allowed, retry := limiter.Allow(userID)
	if allowed {
		t.Fatalf("用户 %s 的请求本应被拒绝,却被放行", userID)
	}
	if retry <= 0 {
		t.Fatalf("拒绝时 retryAfter 应为正数,得到 %v", retry)
	}
	return retry
}

func TestAPIRateLimiterMinuteWindow(t *testing.T) {
	clock := &fakeClock{t: time.Date(2026, 12, 9, 10, 0, 0, 0, time.UTC)}
	limiter := newAPIRateLimiter(clock.now)

	for i := 0; i < apiWritePerMinute; i++ {
		mustAllow(t, limiter, "u1")
	}
	retry := mustDeny(t, limiter, "u1")
	if retry < time.Second || retry > time.Minute {
		t.Fatalf("分钟窗的 retryAfter 应在 (0, 60s] 内,得到 %v", retry)
	}

	// 拒绝不消耗额度:过一分钟后又可以写满 60 次,而不是 59 次。
	clock.advance(time.Minute)
	for i := 0; i < apiWritePerMinute; i++ {
		mustAllow(t, limiter, "u1")
	}
}

func TestAPIRateLimiterDailyWindow(t *testing.T) {
	clock := &fakeClock{t: time.Date(2026, 12, 9, 0, 0, 0, 0, time.UTC)}
	limiter := newAPIRateLimiter(clock.now)

	// 每分钟 60 次,写满 2000 次需要 34 个分钟窗(1980 + 20)。
	written := 0
	for written < apiWritePer24h {
		for i := 0; i < apiWritePerMinute && written < apiWritePer24h; i++ {
			mustAllow(t, limiter, "u1")
			written++
		}
		if written < apiWritePer24h {
			clock.advance(time.Minute)
		}
	}

	// 同一分钟内分钟窗没满,但 24h 总量已满 → 拒绝,retryAfter 指向最早桶的释放时间。
	retry := mustDeny(t, limiter, "u1")
	if retry <= 0 || retry > 24*time.Hour {
		t.Fatalf("24h 窗的 retryAfter 应在 (0, 24h] 内,得到 %v", retry)
	}

	// 再过一分钟仍应拒绝(离最早桶满 24h 还早)。
	clock.advance(time.Minute)
	mustDeny(t, limiter, "u1")
}

func TestAPIRateLimiterRollingDayFreesSlots(t *testing.T) {
	clock := &fakeClock{t: time.Date(2026, 12, 9, 0, 0, 0, 0, time.UTC)}
	limiter := newAPIRateLimiter(clock.now)

	written := 0
	for written < apiWritePer24h {
		for i := 0; i < apiWritePerMinute && written < apiWritePer24h; i++ {
			mustAllow(t, limiter, "u1")
			written++
		}
		if written < apiWritePer24h {
			clock.advance(time.Minute)
		}
	}
	mustDeny(t, limiter, "u1")

	// 推进 24 小时后,最早的 60 次应已滚出窗口,可以继续写。
	clock.advance(24 * time.Hour)
	mustAllow(t, limiter, "u1")
	mustAllow(t, limiter, "u1")
}

func TestAPIRateLimiterUserIsolation(t *testing.T) {
	clock := &fakeClock{t: time.Date(2026, 12, 9, 10, 0, 0, 0, time.UTC)}
	limiter := newAPIRateLimiter(clock.now)

	for i := 0; i < apiWritePerMinute; i++ {
		mustAllow(t, limiter, "u1")
	}
	mustDeny(t, limiter, "u1")
	mustAllow(t, limiter, "u2")
}

func TestAPIRateLimiterEmptyUserSkipped(t *testing.T) {
	clock := &fakeClock{t: time.Date(2026, 12, 9, 10, 0, 0, 0, time.UTC)}
	limiter := newAPIRateLimiter(clock.now)

	for i := 0; i < apiWritePerMinute*2; i++ {
		mustAllow(t, limiter, "")
	}
}
