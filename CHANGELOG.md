# Changelog

## V0.7.6

### **角色与账号管理**
- 新增 `roles` 集合(名称 / code / 是否内建)，服务启动时幂等补插内建角色「登录用户」(`member`)；所有用户自动持有 `member`，不可取消。
- `users` 新增 `role_codes`(JSON 字符串数组)，管理端可叠加自定义角色；存量用户在启动时自动回填，回填前检查字段是否存在，schema 未导入时只告警、不写库。
- 管理工具新增「用户与角色」页：创建用户(自动置为已验证)、指派 / 取消自定义角色、新建 / 改名 / 删除角色；内建角色不可改删，仍被用户持有的角色不可删。管理端使用 superuser 客户端，不新增后端路由。
- 关闭公开注册：`users.createRule` 置空，前端移除 `/register` 路由与首页 / 登录页入口；账号一律由管理员创建，初始密码线下告知。
- 防护：普通用户不能修改自己的 `role_codes`(403)；任何保存路径都会把 `member` 补回，superuser 也无法移除。

### **角色 × 功能模块入口权限**
- 新增后端 `backend/modules` 包：模块清单由代码注册(`Key` / 标题 / 描述 / 图标 / `DefaultVisible`)，业务模块在自己的 `setupXxx()` 中调用 `modules.Register` 追加。
- 可见规则只有一条：**可见 = 任一角色被授予 ∨ 模块默认可见**(从宽并集)。`DefaultVisible: true` 是对所有登录用户的"一票允许"(本期为「我的文件」「用户设置」)；敏感模块声明 `false`，必须有角色被授予才能进入。
- `roles` 集合新增 `module_keys`(JSON 字符串数组)保存授予关系；管理工具「用户与角色」新增「模块入口权限」矩阵，默认可见的模块不出现在矩阵里(对它们勾选不改变可见性，列出来只会误导)。
- 新增只读接口 `GET /api/me/modules`：只返回当前用户可见的模块；匿名 401；superuser 返回全量(矩阵列据此渲染)。
- 数据大厅改为渲染服务端返回的模块列表，前端不再持有静态模块数组；业务路由改用 `requireModule` 守卫，无权的模块直接输入 URL 会回到大厅。
- **边界说明(重要)**：本期只做**浏览器入口控制**，不改变 PocketBase 集合的 API 规则。没有入口权限的人仍可直接调用 `/api/collections/...` 读写数据。需要数据级隔离是另一套设计，尚未实施。
- 权限键体系(`backend/authz`)与本功能互不调用：前者管"能不能调这个接口"，后者管"大厅里有没有这个入口"。

### **权限判定基础设施**
- 新增 `backend/authz` 包：权限注册表 `RegisterRolePermissions`、判定 `Authorize`、路由中间件 `RequirePermission`。
- 权限只能由代码注册，管理界面不可编辑；未登录用户恒拒绝，superuser 由中间件放行；未注册的 role code 在判定时忽略。
- 业务侧在启动时注册自己的权限键(如 `contacts.read`)并挂载中间件即可，基座不预设业务权限。

### **开发工具与测试**
- 新增 Windows 版脚本 `dev_tools/build.ps1` / `start.ps1` / `stop.ps1` / `restart.ps1`，与既有 `.sh` 脚本一一对应：菜单式跨平台编译并按版本归档到 `release/`、后台启动(日志分写 `server.log` / `server.err.log`，PID 写入 `.simple-data-center.pid`)、停止与重启。
- `build.ps1` 自动读取 `package.json` 版本号，并拒绝在服务运行时覆盖可执行文件。
- 前端新增 Vitest 单测(**`vitest` 已登记进 `package.json`**，`npm test` 即可运行)，修复干净克隆下 `tsc` 找不到测试依赖的隐患；后端为模块可见性、角色授予等判定补了单测(含使用临时 PocketBase 实例的 app 级用例)。

### **升级提示(必须执行)**
1. 备份 `db/`，在 `/_/` → Settings → Import collections 导入 `backend/pb_schema.json`(新增 `roles` 集合、`users.role_codes`、`roles.module_keys`，并把 `users.createRule` 置空)。
2. 重启服务。默认可见模块(「我的文件」「用户设置」)对所有登录用户立即生效、无需配置；未导入 schema 的旧库不会崩，启动日志会提示导入，大厅只显示默认可见模块。
3. 确认 `roles` 中出现「登录用户」、既有用户都带 `member`，再访问 `/admin/users-roles` 创建账号、配置角色与模块入口。

### **构建提示(重要)**
- Go 1.26+ 编译生产二进制需 `GOEXPERIMENT=nojsonv2`(规避 PocketBase v0.39.4 与 encoding/json v2 的不兼容)。`dev_tools/build.ps1` 已自动设置。
- **不要用 `GOEXPERIMENT=none`**：实测 Go 1.27.3 下产出的二进制无法打开数据库(`unable to open database file`)，旧版本记录的说法已在本版更正。

## V0.7.5

### **用户 API 令牌(用户key授权)**
- 用户设置页新增「API 令牌」卡片：用户可生成/重置/删除自己的 API 令牌；令牌明文仅在生成时展示一次，数据库只保存 SHA-256 哈希，每用户最多 1 个。
- 管理工具新增「用户key授权」页：功能总开关、按邮箱/用户名搜索用户令牌状态、禁用/启用、删除 (安全兜底)；管理员不能生成或查看令牌明文。
- 新增后端 `backend/usertoken` 包与 `usertoken.RequireAuth` 校验中间件(本期未挂载到任何现有路由)：`Authorization: Bearer <token>` 校验通过后请求以该用户身份执行；`last_used_at` 按 60 秒节流更新。
- users 集合新增 4 个 hidden 字段(`api_token_hash` / `api_token_created_at` / `api_token_last_used_at` / `api_token_disabled`)与部分唯一索引；非 superuser 无法通过 PB API 读写，另加请求 hook 拦截 superuser 的直接改写。
- 升级提示：已有部署需在数据管理后台重新导入 `backend/pb_schema.json` 的 users 集合(或手工添加 4 个字段与索引)；`usertoken_enabled` 配置项由服务启动时自动补插。

### **开发工具**
- 新增 `dev_tools/start.sh`：检查二进制与既有进程后后台启动服务，日志写入 `server.log`；已有本服务进程时拒绝启动并提示先停止，避免端口冲突。
- 新增 `dev_tools/stop.sh`：终止本机所有本项目服务进程(按进程名与命令行精确匹配，先 SIGTERM、3 秒未退再 SIGKILL)，支持 `--dry-run` 仅列出待终止 PID。
- `dev_tools/restart.sh` 改为复用 `start.sh` 与 `stop.sh`，消除重复的启动/停止逻辑。

## V0.7.4

- 新增公开文档 `READEM_developer.html`，作为项目二次开发说明书（由 AI 生成，尚未校对）。

## V0.7.3
### **文件存储管理工具优化**
- 「我的文件」列表每个文件行新增「复制浏览链接」按钮：点击将文件的 API 浏览地址(绝对地址 + `?inline=1`,proxy 模式下图片/PDF 可在浏览器内联显示)复制到剪贴板并 toast 提示。公开与私有文件均可复制(私有链接仅登录且有权限者访问,未授权打开显示占位图)。
- 大文件下载保护:「我的文件」下载按钮增加前置确认——文件大于 10MB 时先弹窗提示「文件将完整加载到浏览器内存,可能占用较多内存」,确认后才执行下载,取消则不下载;小文件下载不受影响。
- 前端新增工具函数:`getAbsoluteFileUrl(id, inline)`(带协议域名拼接)、`copyText(text)`(剪贴板助手,http 局域网等非安全上下文自动降级为 `execCommand` 复制)、常量 `BIG_FILE_SIZE`(10MB 下载确认阈值)。

### **链接管理工具(帮助中心入口)**
- 新增管理工具「链接管理」(导航栏「管理工具」→ 链接管理):配置项 `links_help_center_url`(帮助中心目标地址,绝对或 `/` 开头的根相对路径)与 `links_error_html`(未配置/非法时展示的报错页 HTML,内置默认文案,可修改)。
- 导航栏新增固定入口「帮助中心」(管理工具与账号之间,匿名可见,新标签页):目标固定为 `/links/help-center`,由后端网关裁决——配置合法则 302 跳转(`Cache-Control: no-store` 防缓存),未配置/非法则展示报错页;前端零判断逻辑、无公开配置 API,配置内容始终不可被非管理员读取。
- URL 校验仅收受绝对地址(危险协议 `javascript:`/`data:`/`vbscript:`/`file:` 黑名单除外)与 `/` 开头的根相对路径;裸相对地址(如 `help.html`)解析基准未定义、一律拒绝并提示改用 `/` 开头或完整绝对地址——前后端同规则中文报错,管理工具页即填即验,保存后端二次校验。
- 配置保存采用部分更新语义(仅提交单项时不清空另一项);后端新增 `backend/links` 包 11 个单测:URL/报错 HTML 校验矩阵、网关决策(合法→302 / 未配置·非法→报错页)、部分更新、配置回读。

## V0.7.2

- 删除示例业务「任务模块」(task):前端 `pages/tasks`、`components/tasks`、`api-tasks`、`task-schema`、`task-status`、`date-convert`、`use-tasks` 及相关路由;后端 `notifier` 邮件提醒包(仅服务 task)、`tasks.page.gohtml` 模板、`pb_schema` 的 tasks 集合;`main`/`mailer` 去 `startNotifier` 与 appConfig mailer 字段。
- 基座通用邮件(邮箱验证 / 密码重置 / 新设备登录)与用户设置、文件存储、frpc 等基础设施保留。
- README 删除 task 示例描述,快速上手改参照 filestore;移除 Pond 与「带 cron 的定时任务」描述(随 notifier 删除不再使用)。

## V0.7.1

- filestore 下载支持 `?inline=1`:`proxy` 模式下返回 `Content-Disposition: inline`,供 `<img>`/`<iframe>` 内联预览;`direct` 模式忽略参数。
- 新增前端 `getPreviewUrl(id)`;后端 `resolveDisposition` 纯函数 + `TestResolveDisposition` 单测。
- 修复 `getDownloadUrl` 因 `pb.baseUrl` 默认 `"/"` 拼成 `//api/...`(protocol-relative,浏览器把 `api` 当主机名)的 bug。
- `server.log` 移出 git 跟踪(已加入 `.gitignore`,此前被误跟踪)。
- 补充 README「文件存储管理(接 Alist)」特性说明。

## V0.7.0

- 新增业务模块注册管理，优化大厅业务入口页面，并把验证逻辑抽象为公共函数供所有业务模块共用。
- 新增 Alist/Openlist 文件存储支持工具（系统管理级工具）。