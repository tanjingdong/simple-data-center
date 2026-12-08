package main

import (
	"sync"
	"time"
)

const (
	// apiWritePerMinute 是单用户每分钟的写操作上限。
	apiWritePerMinute = 60
	// apiWritePer24h 是单用户滚动 24 小时的写操作上限。
	apiWritePer24h = 2000
	// apiRateWindowMinutes 是 24 小时窗口的分钟桶数量。
	apiRateWindowMinutes = 1440
)

// apiRateWindow 是单个用户的滑动窗口状态:固定分钟窗 + 24 小时环形分钟桶。
type apiRateWindow struct {
	minute int64
	ring   [apiRateWindowMinutes]int64
	daySum int
}

// apiRateLimiter 是进程内写限流器:单实例、重启清零,不持久化。
type apiRateLimiter struct {
	mu      sync.Mutex
	now     func() time.Time
	clients map[string]*apiRateWindow
}

func newAPIRateLimiter(now func() time.Time) *apiRateLimiter {
	return &apiRateLimiter{
		now:     now,
		clients: make(map[string]*apiRateWindow),
	}
}

// Allow 判断用户本次写操作是否放行;被拒绝时不消耗任何窗口额度。
func (l *apiRateLimiter) Allow(userID string) (bool, time.Duration) {
	if userID == "" {
		return true, 0
	}

	now := l.now()
	minute := now.Unix() / 60
	index := minute % apiRateWindowMinutes

	l.mu.Lock()
	defer l.mu.Unlock()

	window := l.clients[userID]
	if window == nil {
		window = &apiRateWindow{minute: minute}
		l.clients[userID] = window
	} else {
		advanceAPIRateWindow(window, minute)
	}

	if window.ring[index] >= apiWritePerMinute {
		next := time.Unix((minute+1)*60, 0)
		return false, positiveDuration(next.Sub(now))
	}
	if window.daySum >= apiWritePer24h {
		return false, dailyRetryAfter(window, minute, now)
	}

	window.ring[index]++
	window.daySum++
	return true, 0
}

// advanceAPIRateWindow 把分钟桶推进到当前分钟,把滚出 24 小时窗口的计数扣掉。
func advanceAPIRateWindow(window *apiRateWindow, minute int64) {
	for window.minute < minute {
		window.minute++
		index := window.minute % apiRateWindowMinutes
		window.daySum -= int(window.ring[index])
		window.ring[index] = 0
	}
}

// dailyRetryAfter 返回 24 小时窗最早能腾出额度的等待时间。
// 找到最早的若干个桶,直到扣掉它们后总量低于上限。
func dailyRetryAfter(
	window *apiRateWindow,
	minute int64,
	now time.Time,
) time.Duration {
	remaining := window.daySum
	for offset := int64(0); offset < apiRateWindowMinutes; offset++ {
		bucket := minute - apiRateWindowMinutes + 1 + offset
		count := window.ring[bucket%apiRateWindowMinutes]
		if count == 0 {
			continue
		}
		remaining -= int(count)
		if remaining < apiWritePer24h {
			expires := time.Unix((bucket+apiRateWindowMinutes)*60, 0)
			return positiveDuration(expires.Sub(now))
		}
	}
	return 24 * time.Hour
}

func positiveDuration(d time.Duration) time.Duration {
	if d < time.Second {
		return time.Second
	}
	return d
}
