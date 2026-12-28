# jiuchan-hw-pm-tracker

轻量的项目跟踪／汇报工具（全新独立应用，干净库起步，不迁移任何旧数据）。

## 当前范围（后端 S0–S3）

- 数据模型：项目、28 节点明细、状态变更记录、admin 单账号、登录会话。
- 鉴权：单 admin 账号登录／登出／改密，首次登录强制改密。
- 导入：上传项目总览 `.xlsx`（Sheet1），整表校验通过后单事务写入；按「项目编号＋型号」新增／覆盖更新／跳过。
- 本阶段不含前端页面（后续 S4 起）。
- 明确不做：多账号与权限、旧平台数据迁移、导出（下阶段）、节点状态／日期编辑（仅支持改节点负责人姓名）。

## 技术栈

Python 3.12、FastAPI、SQLAlchemy 2、Pydantic v2、SQLite（WAL）、Alembic、openpyxl。

## 目录

```
app/            应用代码（main.py 为入口 app.main:app）
alembic/        数据库迁移（单条初始迁移）
tests/          pytest 测试与匿名夹具
requirements.txt       运行时依赖（固定版本）
requirements-dev.txt   测试／lint 依赖（固定版本）
pyproject.toml  ruff / pytest 配置
.github/workflows/ci.yml
```

## 配置（环境变量）

| 变量 | 默认值 | 说明 |
|---|---|---|
| `SESSION_SECRET` | 必填 | 会话令牌 HMAC 密钥 |
| `TRACKER_DB_PATH` | `data/tracker.db` | SQLite 数据库文件路径 |
| `TRACKER_ATTACHMENTS_DIR` | `data/attachments` | 节点资料附件存储目录；不存在新增时创建 0700，不改已有权限 |
| `TRACKER_COOKIE_SECURE` | `true` | 会话 Cookie 的 `Secure` 标记（本地测试可设 `false`） |
| `TRACKER_COOKIE_PATH` | `/tracker` | 会话 Cookie 的 `Path`（本地测试可设 `/`） |
| `TRACKER_SESSION_TTL_HOURS` | `12` | 会话有效期（小时） |
| `TRACKER_BUILD_COMMIT` | 无 | 可选；覆盖 `/api/health` 返回的 commit |

- 应用内「今天」一律按 `Asia/Shanghai` 显式计算，不依赖 `TZ` 环境变量。
- 本地测试时可给 `SESSION_SECRET` 一个测试值；生产由部署环境提供。

## 本地运行

```bash
python -m venv .venv
. .venv/bin/activate
pip install -r requirements.txt -r requirements-dev.txt

# 1. 建库（应用启动不自动迁移，需显式执行）
TRACKER_DB_PATH=data/tracker.db SESSION_SECRET=dev-secret python -m alembic upgrade head

# 2. 创建 admin 并生成一次性初始口令（只在 stdout 显示一次）
TRACKER_DB_PATH=data/tracker.db SESSION_SECRET=dev-secret python -m app.cli init-admin

# 3. 启动服务（入口固定 app.main:app）
TRACKER_DB_PATH=data/tracker.db SESSION_SECRET=dev-secret TRACKER_COOKIE_SECURE=false TRACKER_COOKIE_PATH=/ \
  python -m uvicorn app.main:app --reload
```

- 重置 admin 口令：`python -m app.cli reset-password`（生成新一次性口令、要求再次改密、吊销该 admin 现有会话）。
- 迁移回退：`python -m alembic downgrade base`。

## 测试与 lint

```bash
python -m pytest -q
ruff check .
```

测试使用临时目录与匿名自造 `.xlsx`（假编号、假人名、假项目），不会在仓库留下数据库文件。

## 本地校验

会前本地全量校验用一键脚本（仓库根目录执行）：

```bash
./scripts/ci-local.sh
```

包含：`ruff check .`、`python3 -m pytest -q`、`web/` 的 `pnpm install --frozen-lockfile`／`pnpm typecheck`／`pnpm test`／`pnpm build`，并校验 `web/dist/index.html` 资源路径以 `/tracker/` 开头；任一失败即非零退出。

CI 触发纪律：本地全绿＋独立复审 PASS 后才推分支开 PR；PR head 只跑一轮；修完聚合再推。

## 接口

- `GET /api/health`（免登录）→ `{"status":"ok","version":"<版本>","commit":"<40 位 commit 或 unknown>"}`。
  commit 优先取 `TRACKER_BUILD_COMMIT`，否则读发布根下的 `.build_commit` 文件（40 位），缺失返回 `unknown`。
- `POST /api/auth/login`：JSON `{username, password}`；成功设置会话 Cookie（`HttpOnly`、`SameSite=Lax`、`Secure`/`Path` 可配置）。
- `POST /api/auth/logout`：吊销当前会话并清 Cookie。
- `POST /api/auth/change-password`：JSON `{current_password, new_password}`；新口令至少 8 位且不得与当前口令相同。
- `GET /api/auth/me`：返回 `{username, must_change_password}`。
- `GET /api/projects/{id}`：返回项目详情、状态记录及 28 个节点；节点含 `owner_role`（模板固定岗位）与 `owner_name`（该节点负责人姓名，可为空串）。
- `PATCH /api/projects/{id}/nodes/{node_no}`：JSON `{"owner_name": string|null}`（必填，禁止多余字段）；去除首尾空白后写入，`null`／空串清空，长度超过 64 返回 422；成功返回更新后的节点。未登录 401、首次登录未改密 403、项目不存在 404 `project_not_found`、节点不存在 404 `node_not_found`、项目状态为「停止」409 `project_stopped`（「已完成」仍可改）。
- `POST /api/import`：multipart 字段 `file`（仅 `.xlsx`）→
  `{inserted, updated, skipped, error_rows, errors:[{row, column, field, message}]}`；
  校验失败整批不写入并返回 422（同样结构，`inserted/updated/skipped` 为 0）。
  - 只读 `Sheet1`，第 9 行项目表头（C–K：项目编号／项目名称／型号／总览／产品经理／结构工程师／硬件开发工程师／嵌入式软件工程师／品质主管；H–K 兼容旧表头结构／硬件／嵌入式／测试，支持新旧混用），第 8 行节点表头（L–AM 对应节点 #1–#28），数据自第 10 行起；表头先去除空白与换行再比对模板或兼容别名。
  - 错误项：文件级错误 `row=null`、`column=null`、`field="file"`；表头错误 `row=9`（项目）或 `row=8`（节点）；数据错误为 Excel 行号，`field` 为项目字段或 `节点#<编号>`。`error_rows` 为去重后的非空错误行数。
  - 项目状态取 F 列文字优先、填充色兜底；负责人取 G 列「产品经理」姓名，空则记「—」。四个无来源列（计划完成／实际完成／风险备注／下次跟进）新增为 `null`，覆盖更新时保留界面已编辑值；其余项目字段与 28 个节点整表覆盖。
  - 节点：文字（不适用／N/A／NA、未开始／进行中／已完成 等）或填充色（绿=已完成、橙／红=进行中、黄=未开始、无填充=未开始）解析；日期单元格绿色记入实际完成日期，其余颜色记入计划日期；无年份日期按 2026 年基准与 180 天跨年规则解释（以 Asia/Shanghai 当日为基准）。
  - 节点岗位固定取模板：`owner_role` 写入新模板岗位（旧表头 K「测试」对应品质主管）；`owner_name` 从 G–K 列按新岗位预填（产品经理→G、结构工程师→H、硬件开发工程师→I、嵌入式软件工程师→J、品质主管→K），其余岗位为空串。覆盖更新时只覆盖这 5 个有来源列的岗位姓名（空单元格会清空），其余岗位保留库中已有姓名。
  - 与库中已有数据（项目名称／状态／负责人、28 个节点状态／日期／岗位及 5 个有来源岗位的负责人姓名）完全一致则跳过；任一字段不同则覆盖更新并在状态变化时写入一条 `operator="导入"` 的状态日志；新键新增项目与 28 个节点。
- 未登录访问受保护接口返回 401；`must_change_password=1` 时除登录／登出／改密／health 外返回 403 `password_change_required`。

## 部署约定

- 服务入口：`app.main:app`。
- 发布根（仓库根）包含 `.build_commit`（40 位 commit）；`GET /api/health` 据此报告版本对应的 commit。
- 部署时显式执行 `python -m alembic upgrade head`（读取 `TRACKER_DB_PATH`）；应用启动不自动迁移。
- Cookie 默认 `Path=/tracker`、`Secure`、`HttpOnly`、`SameSite=Lax`。
- 初始口令只在 CLI stdout 显示一次，不写入日志与数据库明文。
