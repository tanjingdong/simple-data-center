package main

import (
	"net/http"

	"github.com/pocketbase/pocketbase/core"
)

// setupHelp 注册公开的 /help 帮助页。内容随代码发布,无存储、无后台编辑。
func (app *application) setupHelp() {
	app.pb.OnServe().BindFunc(func(e *core.ServeEvent) error {
		e.Router.GET("/help", func(re *core.RequestEvent) error {
			return re.HTML(http.StatusOK, helpPageHTML)
		})
		return e.Next()
	})
}

// helpPageHTML 是内置的 wiki 风格帮助页:左侧目录锚点 + 分节正文,内联样式、无外部依赖。
const helpPageHTML = `<!DOCTYPE html>
<html lang="zh-CN">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>帮助 · 数据中心</title>
<style>
  :root { color-scheme: light dark; }
  * { box-sizing: border-box; }
  body {
    margin: 0; font-family: system-ui, -apple-system, "Segoe UI", "PingFang SC", "Microsoft YaHei", sans-serif;
    color: #1e293b; background: #f8fafc; line-height: 1.75;
  }
  .layout { display: grid; grid-template-columns: 220px minmax(0, 1fr); max-width: 1060px; margin: 0 auto; gap: 2.5rem; padding: 2.5rem 1.25rem; }
  nav { position: sticky; top: 2rem; align-self: start; font-size: 0.9rem; }
  nav strong { display: block; margin-bottom: 0.75rem; font-size: 1rem; }
  nav a { display: block; padding: 0.2rem 0; color: #475569; text-decoration: none; }
  nav a:hover { color: #0f172a; }
  main h1 { margin: 0 0 0.5rem; font-size: 1.75rem; }
  main h2 { margin: 2rem 0 0.75rem; font-size: 1.2rem; padding-top: 0.5rem; }
  main h3 { margin: 1.25rem 0 0.5rem; font-size: 1rem; }
  section { scroll-margin-top: 1.5rem; }
  code { background: #e2e8f0; border-radius: 4px; padding: 0.1rem 0.35rem; font-size: 0.88em; }
  pre { background: #0f172a; color: #e2e8f0; padding: 1rem; border-radius: 8px; overflow-x: auto; font-size: 0.85rem; }
  table { border-collapse: collapse; width: 100%; margin: 0.75rem 0; font-size: 0.9rem; }
  th, td { border: 1px solid #e2e8f0; padding: 0.45rem 0.6rem; text-align: left; }
  th { background: #f1f5f9; }
  .muted { color: #64748b; font-size: 0.9rem; }
  @media (max-width: 720px) {
    .layout { grid-template-columns: 1fr; gap: 1.5rem; }
    nav { position: static; }
  }
</style>
</head>
<body>
<div class="layout">
<nav>
  <strong>帮助目录</strong>
  <a href="#intro">这是什么</a>
  <a href="#start">快速上手</a>
  <a href="#modules">数据模块</a>
  <a href="#permissions">权限与可见性</a>
  <a href="#search">检索与导出</a>
  <a href="#api">API 调用</a>
  <a href="#faq">常见问题</a>
</nav>
<main>
  <h1>帮助</h1>
  <p class="muted">部门数据中心的用法说明。内容随版本发布,无需联网。</p>

  <section id="intro">
    <h2>这是什么</h2>
    <p>一个记录部门人、组织与事件的数据中心:联系人和组织是资料卡,事件是一条条带日期的纪要。数据可见性分私有、共享、公开三档,适合小团队共同维护。</p>
  </section>

  <section id="start">
    <h2>快速上手</h2>
    <ol>
      <li>用管理员分配的账号登录(没有注册入口)。</li>
      <li>进入工作台后,左侧是数据大厅:联系人、组织、事件、大事纪。</li>
      <li>第一次使用建议先建组织和联系人,再录事件;事件纪要里可以用 <code>@</code> 引用人和单位。</li>
    </ol>
  </section>

  <section id="modules">
    <h2>数据模块</h2>
    <h3>联系人</h3>
    <p>记录姓名、联系方式、职务经历等。详情页可以看该联系人的事件时间线,也能直接新增事件。</p>
    <h3>组织</h3>
    <p>单位、部门或外部机构;同样可挂事件。组织详情可生成二维码,扫码存入手机通讯录。</p>
    <h3>事件</h3>
    <p>时间、类型、纪要三要素,可附重要等级与标签。是联系人、组织和大事纪共同的事实来源。</p>
    <h3>大事纪</h3>
    <p>按时间轴或列表浏览全部门的事件,按年份/月份折叠,按等级、标签、记录人筛选,支持分页。</p>
  </section>

  <section id="permissions">
    <h2>权限与可见性</h2>
    <table>
      <tr><th>可见性</th><th>谁能看</th><th>谁能改</th></tr>
      <tr><td>私有</td><td>仅自己</td><td>仅自己</td></tr>
      <tr><td>共享</td><td>所有登录用户</td><td>仅自己</td></tr>
      <tr><td>公开</td><td>所有登录用户</td><td>所有登录用户</td></tr>
    </table>
    <p>公开适合部门共同维护;只读资料请用共享。新建时可见性必须显式选择,没有默认值。</p>
  </section>

  <section id="search">
    <h2>检索与导出</h2>
    <p>检索页支持按人名、单位、标签等条件筛选;勾选后可以导出 vCard,手机上扫码或导入通讯录。二维码在联系人/组织详情页生成。</p>
  </section>

  <section id="api">
    <h2>API 调用</h2>
    <p>脚本和 AI 可以直接调用 <code>/api/social/*</code>,用两种身份之一:浏览器会话,或用户 API 令牌。</p>
    <h3>令牌</h3>
    <p>在「设置 → API 令牌」生成(需管理员在工具设置里开启该功能)。请求头:</p>
    <pre>Authorization: Bearer sdc_...</pre>
    <h3>契约</h3>
    <p>完整契约在 <code>/api/social/contract</code>,返回 <code>{version, text}</code>;任何 400 响应也会在 <code>data.contract</code> 里内联当前接口的契约。</p>
    <h3>限流</h3>
    <p>写操作按用户限流:每分钟 60 次、每 24 小时 2000 次;超限返回 429,按 <code>Retry-After</code> 等待即可。</p>
    <pre>curl -H "Authorization: Bearer sdc_..." \
  "https://your-host/api/social/events?page=1&perPage=50"</pre>
  </section>

  <section id="faq">
    <h2>常见问题</h2>
    <h3>忘记密码</h3>
    <p>没有自助找回,请联系管理员重置。</p>
    <h3>写操作提示「过于频繁」</h3>
    <p>触发了写入限流,等待响应头 <code>Retry-After</code> 给出的秒数后重试;批量整理请分批执行。</p>
    <h3>看不到别人的记录</h3>
    <p>对方把可见性设成了私有;需要协作时请对方改为共享或公开。</p>
    <h3>事件里的 @ 引用了旧名字</h3>
    <p>合并联系人/组织后,引用会解析到留下的那条记录;名字以当前资料为准。</p>
  </section>
</main>
</div>
</body>
</html>
`
