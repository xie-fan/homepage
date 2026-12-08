# 收藏 · 个人网页起始页

Go + React + SQLite。多用户独立收藏，用图标网格打开网页，用标签和即时搜索找到内容。

## 运行：Docker

```sh
cp .env.example .env
# 编辑 .env，设置 ADMIN_USERNAME 和 ADMIN_PASSWORD（10–72 字节）
docker compose up -d --build
```

打开 `http://localhost:8080`。首次启动自动创建管理员，已有数据库不会被环境变量重置密码。右上角账号按钮可以创建普通用户、修改自己的密码和退出登录。

默认只监听宿主机 `127.0.0.1:8080`，不会直接暴露到公网。局域网访问需要修改 `compose.yaml` 端口绑定，并把 `APP_ORIGIN` 改为实际访问地址。密码通过网络传输，请使用 HTTPS 反向代理；HTTPS 环境设置：

```dotenv
APP_ORIGIN=https://bookmarks.example.com
COOKIE_SECURE=true
```

`APP_ORIGIN` 必须与浏览器的协议、域名和端口一致，不带路径；不匹配时写请求会被拒绝。反向代理转发到应用的 8080 端口。默认仅信任来自本机回环和内网代理网段（含 Docker 网桥）的 `X-Forwarded-For` / `X-Real-IP` 以按真实客户端 IP 限流登录（直连公网请求无法伪造）；如需自定义或关闭，可设置 `TRUSTED_PROXIES`（逗号分隔 IP/CIDR，或 `none`）。登录会话默认 30 天有效期，活跃访问每 24 小时自动滑动续期。

SQLite 数据保存在名为 `homepage-data` 的 Docker 卷中。**不要执行 `docker compose down -v`，它会删除数据卷。**

## 本地开发

需要 Go 1.26+、Node.js 22.12+（建议 24）。

```sh
npm ci
```

终端一（PowerShell）：

```powershell
$env:ADMIN_USERNAME='admin'
$env:ADMIN_PASSWORD='替换为至少10字节的独立密码'
$env:APP_ORIGIN='http://127.0.0.1:5173'
go run .
```

终端二：

```sh
npm run dev
```

打开 `http://127.0.0.1:5173`，Vite 将 `/api` 代理到 Go 的 `127.0.0.1:8080`。

构建后也可以由 Go 直接服务前端：

```sh
npm run build
```

将 `APP_ORIGIN` 改为 `http://127.0.0.1:8080`，重启 `go run .`，打开该地址即可。开发时初始数据库默认位于 `data/homepage.db`，不提交到仓库。

## Edge / Chrome 新标签页扩展（保留原生地址栏焦点与补全）

直接通过第三方跳转插件打开自定义网址会把键盘焦点移出地址栏；使用本项目自带的 Manifest V3 扩展替换新标签页（`chrome_url_overrides.newtab`），可在打开新标签页/新窗口时保留浏览器原生地址栏空白聚焦和历史自动补全，点击书签在当前页直接打开。

### 方式一：网页内一键下载（推荐，Docker 开箱即用）

1. 登录你的收藏页，点击右上角 `···` 菜单 → **「浏览器扩展」** → **「下载扩展包 (.zip)」**（服务端会在打包时自动把当前站点的 `APP_ORIGIN` 注入到 `config.json` 中作为内置默认地址）。
2. 将压缩包解压到一个固定文件夹，打开 `edge://extensions`（或 `chrome://extensions`）→ 开启「开发人员模式」→「加载解压缩的扩展」选中该目录。
3. 在浏览器「设置 → 开始、主页和新建标签页」将启动时设为「打开新标签页」。

服务端默认允许 `chrome-extension://*` 来源携带 Bearer Token 调用 `/api/*`；如需收紧为固定扩展 ID 或关闭，可在 `.env` 中设置 `ALLOWED_EXTENSION_ORIGINS=chrome-extension://<32位扩展ID>` 或 `none`。

### 方式二：本地手动构建

在 `.env` 配好 `APP_ORIGIN`（或 `VITE_DEFAULT_SERVER_URL`）后运行 `npm run build:ext`，即可直接加载生成的 `dist-ext/` 目录。

## 已实现的使用规则

- 一条共享书签顺序；电脑和手机分别设置列数/行数，按容量自动分页，拖动后同步排列。无名称、无文件夹、无需手动建页。
- 电脑默认 8 × 4，手机默认 4 × 5；电脑支持 2–12 列、手机 2–6 列，两者均为 1–8 行。700px 以下使用手机配置。小屏高度不足时保留最小可用触控尺寸，允许纵向滚动，而不是压扁控件。
- 鼠标拖动排序；手机长按约 320ms 开始拖动，普通左右滑动翻页；拖到边缘停留约 650ms 可跨页移动。
- 键盘空格拾取、方向键移动、空格放下，Escape 取消；编辑窗口中的“排列位置”也可用于精确移动和跨页移动。
- 主界面直接打字进入顶部搜索，中文输入经过原生输入框；输入其他表单时不会截走文字。Esc 清空文字及标签筛选。
- 搜索标题、标签、域名、完整网址，字段依次优先；完整匹配优于部分匹配，多关键词需全部匹配，同分保持原顺序。搜索结果不能拖动，清空后恢复原收藏页。
- 标签面板展示自己的全部标签，多选取并集，与文字搜索相交。
- 单网址添加、自动获取标题和 favicon、编辑、删除、重复提示及定位。完整网址按保存字符串去重，不擅自删参数或合并锚点；没有协议时补 `https://`。
- 新账号初始为空，没有示例收藏。图标抓取失败时用标题首字降级，不阻止保存。
- 自动抓取只访问公网 HTTP/HTTPS 标准端口，限制响应大小、耗时、重定向和并发，连接时固定校验后的 IP。内网网址仍能收藏，只需手填标题。目标网站可能拒绝自动抓取。
- 书签图标由浏览器直接加载，站点可能获知访问者 IP（不发送 Referer）；没有使用第三方 favicon 聚合服务。
- 多设备写入通过版本号防冲突：发现旧版本会拒绝覆盖并提示刷新；没有自动合并未保存的修改。回到浏览器窗口时在无编辑/保存/拖动状态下重新获取收藏。

## 测试

```sh
go test ./...
go vet ./...
npm test
npm run build
```

浏览器交互检查（临时数据库，完成后销毁，不污染用户收藏）：

```sh
npx playwright install chromium
go build -o .impeccable/review/homepage.exe .
node browser-check.mjs
```

脚本在 Windows 上使用 `.exe` 路径。截图输出到 `.impeccable/review/`，测试涵盖搜索、标签筛选、去重定位、修改、布局设置、桌面拖动、边缘跨页、模拟移动端触控拖动和翻页。真实手机浏览器、真实操作系统中文输入法，以及 Docker 构建运行仍需在对应环境验收，模拟触控和 IME 焦点测试不等于真机认证。

## 备份与恢复

SQLite 使用 WAL，**运行期间不要只复制 `homepage.db` 文件**。最简单的一致性备份是短暂停机后复制整个数据目录：

```sh
docker compose stop homepage
docker compose cp homepage:/data ./backup-data
docker compose start homepage
```

恢复前先停止服务，将备份中的数据库及仍存在的 `-wal` / `-shm` 文件作为一组还原到数据卷，保持容器 UID 10001 可读写；不要把旧 WAL 与新数据库混用。备份包含账号与私人收藏，应限制访问权限。

## 项目结构

- `server.go`：账号、会话、版本化收藏存储和 HTTP 路由。
- `metadata.go`：受限公网抓取及标题/图标解析。
- `web/main.tsx`：收藏页、搜索、分页与拖动。
- `web/dialogs.tsx`：添加/编辑、布局、账号和删除确认。
- `web/logic.ts`：搜索排序、移动及分页的可测试逻辑。
- `CONTEXT.md` / `PRODUCT.md`：领域术语和确认过的产品范围。

当前每用户最多 5000 条书签，采用一个带版本号的 JSON 文档保存在 SQLite 中。不引入额外缓存、队列或服务拆分；当数据规模或协作要求确实超过这个边界时，再改为书签独立行及更细粒度并发控制。
