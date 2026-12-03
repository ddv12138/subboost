# 部署与运行配置

本文档是 SubBoost 自部署的完整说明，包括 Docker Compose 部署、环境变量、出口探测的可调参数和日常运维。
README 只保留功能简介和指向本文档的入口。

English version follows after the Chinese section.

## 1. 前置要求

- Docker 与 Docker Compose v2；需要自行构建镜像时还要 Docker Buildx。
- 一份可以访问的公网地址（`APP_URL`），客户端通过它拉取订阅链接。
- 容器需要能访问公网，用于拉取订阅源、做节点测速，以及国家出口探测时的 IP 查询和 GeoIP 数据库下载。

## 2. 准备配置

```bash
git clone https://github.com/ddv12138/subboost.git
cd subboost/local
mkdir -p data
sudo chown 1000:1000 data
```

在 `local/.env` 中写入以下内容。请使用足够长的随机值，不要提交此文件：

```dotenv
SUBBOOST_DATA_DIR=./data
DATABASE_URL=file:/data/subboost.db
ENCRYPTION_KEY=replace-with-a-long-random-secret
JWT_SECRET=replace-with-a-long-random-secret

# 可选，默认 http://localhost:3000
SUBBOOST_PORT=3000
APP_URL=https://subboost.example.com
```

`SUBBOOST_DATA_DIR` 在 Compose 里同时是宿主机数据目录和容器内挂载点；容器内的数据目录固定是 `/data`，
所以不要把它写成容器内路径。`local/local.env.example` 提供了同样的模板。

已有 PostgreSQL 部署需要先迁移数据再切换 `DATABASE_URL`，系统不会自动转换，请按
[迁移指南](postgresql-to-sqlite.md) 操作。

## 3. 构建与启动

```bash
COMPOSE_BAKE=true docker compose up -d --build
```

首次构建需要下载基础镜像与 npm 依赖，耗时较长；`package.json`、锁文件和 Dockerfile 未变化时会复用依赖层缓存。

打开 `APP_URL`（或 `http://服务器地址:SUBBOOST_PORT`），按页面提示完成本地管理员初始化。

## 4. 环境变量

### 4.1 应用基础配置

| 变量 | 默认值 | 说明 |
| --- | --- | --- |
| `SUBBOOST_DATA_DIR` | 镜像内为 `/data` | 数据目录，SQLite 数据库与 GeoIP 数据库都放在这里 |
| `DATABASE_URL` | `file:/data/subboost.db` | SQLite 数据库地址 |
| `ENCRYPTION_KEY` | 无（必填） | 订阅节点与配置的加密密钥 |
| `JWT_SECRET` | 无（必填） | 登录会话签名密钥 |
| `APP_URL` | `http://localhost:3000` | 对外访问地址，用于拼接订阅链接 |
| `SUBBOOST_PORT` | `3000` | 容器内监听端口 |

### 4.2 国家出口探测

镜像已写入可用默认值，只有需要替换时才设置以下变量：

| 变量 | 默认值 | 说明 |
| --- | --- | --- |
| `SUBBOOST_MIHOMO_PATH` | `/usr/local/bin/mihomo` | 镜像内置的 Mihomo 可执行文件路径 |
| `SUBBOOST_EGRESS_IPV4_ENDPOINT` | `https://ipv4.icanhazip.com` | IPv4 出口地址查询地址 |
| `SUBBOOST_EGRESS_IPV6_ENDPOINT` | `https://ipv6.icanhazip.com` | IPv6 出口地址查询地址 |
| `SUBBOOST_GEOIP_DB_PATH` | `<SUBBOOST_DATA_DIR>/geoip/dbip-country-lite.mmdb` | DB-IP Lite 数据库路径 |
| `SUBBOOST_EGRESS_RESULT_TTL_HOURS` | `24` | 出口结果有效期（小时） |
| `SUBBOOST_EGRESS_PROBE_TIMEOUT_MS` | `8000` | 每个地址族的探测超时（毫秒）；IPv4 超时后 IPv6 仍有完整的一次尝试 |
| `SUBBOOST_EGRESS_PROBE_CONCURRENCY` | `4` | 单次执行的并发探测数 |
| `SUBBOOST_EGRESS_MAX_NODES_PER_RUN` | `200` | 单次执行最多处理的节点数；剩余节点在后续扫描中按最久未检测优先补齐 |

自定义查询地址需要以纯文本或 JSON 形式返回公网 IP，支持空格、逗号或换行分隔的多个地址。

`SUBBOOST_EGRESS_RESULT_TTL_HOURS` 同时影响后台重测节奏和服务端生成的订阅内容：超过有效期的出口结果不再计入国家组。
编辑器里的可视化预览与 YAML 预览按内置的 24 小时有效期计算，因此把该变量改大时，预览可能比实际订阅更早显示
节点「未测到」。需要与订阅完全一致时，以客户端实际拉取到的订阅为准。

出口结果只影响国家分组，不影响节点本身是否输出：出口未知的节点仍留在「自动选择」中。

## 5. 日常运维

```bash
# 查看状态与日志
docker compose ps
docker compose logs -f app

# 更新代码并重新构建
git pull
COMPOSE_BAKE=true docker compose up -d --build
```

后台任务包括订阅自动更新、规则索引检查和出口检测周期扫描（默认每 6 分钟一次，与订阅自动更新开关无关）。
出口检测在后台异步执行，不阻塞订阅链接访问，也不会拖慢下一轮自动更新。

## 6. 数据来源署名

国家判定使用 [DB-IP Lite](https://db-ip.com) 数据库，由 DB-IP 提供，按
[CC BY 4.0](https://creativecommons.org/licenses/by/4.0/) 授权。应用内的国家分组面板和节点管理的出口检测区域
保留了这条署名链接；数据库文件保存在数据目录的 `geoip` 子目录，每月尝试更新一次，更新失败继续使用上一版。

---

## English

### Requirements

- Docker with Docker Compose v2; Docker Buildx when you build the image yourself.
- A public `APP_URL` that clients use to fetch subscriptions.
- Outbound network access for subscription sources, speed tests, egress IP lookups, and the GeoIP download.

### Prepare and start

```bash
git clone https://github.com/ddv12138/subboost.git
cd subboost/local
mkdir -p data
sudo chown 1000:1000 data
```

Create `local/.env`:

```dotenv
SUBBOOST_DATA_DIR=./data
DATABASE_URL=file:/data/subboost.db
ENCRYPTION_KEY=replace-with-a-long-random-secret
JWT_SECRET=replace-with-a-long-random-secret

# Optional; default is http://localhost:3000
SUBBOOST_PORT=3000
APP_URL=https://subboost.example.com
```

`SUBBOOST_DATA_DIR` is both the host data directory and the mounted path in Compose; the in-container data directory
stays `/data`, so do not point it at a container path. Existing PostgreSQL installs must migrate first, following
[the migration guide](postgresql-to-sqlite.md).

Build and start:

```bash
COMPOSE_BAKE=true docker compose up -d --build
```

Open `APP_URL` (or `http://server-address:SUBBOOST_PORT`) and complete local administrator setup.

### Environment variables

Application settings:

| Variable | Default | Purpose |
| --- | --- | --- |
| `SUBBOOST_DATA_DIR` | `/data` inside the image | Data directory holding the database and GeoIP data |
| `DATABASE_URL` | `file:/data/subboost.db` | SQLite database URL |
| `ENCRYPTION_KEY` | required | Encryption key for subscription nodes and configs |
| `JWT_SECRET` | required | Session signing secret |
| `APP_URL` | `http://localhost:3000` | Public base URL used to build subscription links |
| `SUBBOOST_PORT` | `3000` | Container listen port |

Country egress probing (the image already ships working defaults):

| Variable | Default | Purpose |
| --- | --- | --- |
| `SUBBOOST_MIHOMO_PATH` | `/usr/local/bin/mihomo` | Mihomo binary bundled in the image |
| `SUBBOOST_EGRESS_IPV4_ENDPOINT` | `https://ipv4.icanhazip.com` | IPv4 egress lookup endpoint |
| `SUBBOOST_EGRESS_IPV6_ENDPOINT` | `https://ipv6.icanhazip.com` | IPv6 egress lookup endpoint |
| `SUBBOOST_GEOIP_DB_PATH` | `<SUBBOOST_DATA_DIR>/geoip/dbip-country-lite.mmdb` | GeoIP database path |
| `SUBBOOST_EGRESS_RESULT_TTL_HOURS` | `24` | How long an egress result stays valid, in hours |
| `SUBBOOST_EGRESS_PROBE_TIMEOUT_MS` | `8000` | Timeout per address family in milliseconds; IPv6 gets its own full attempt after IPv4 times out |
| `SUBBOOST_EGRESS_PROBE_CONCURRENCY` | `4` | Concurrent probes per run |
| `SUBBOOST_EGRESS_MAX_NODES_PER_RUN` | `200` | Nodes handled per run; the rest are picked up by later sweeps, oldest attempt first |

A custom lookup endpoint must return the public IP as plain text or JSON, with addresses separated by spaces, commas,
or newlines.

`SUBBOOST_EGRESS_RESULT_TTL_HOURS` affects both the background re-probe schedule and the generated subscription:
results older than the TTL are no longer counted into country groups. The editor previews assume the built-in
24-hour TTL, so with a longer TTL a preview may drop a node from its country group before the subscription does. When
in doubt, trust the subscription the client actually fetches.

Egress results only affect country groups, never whether a node is output: nodes with unknown egress stay in
"自动选择" as usual.

### Operations

```bash
docker compose ps
docker compose logs -f app
git pull && COMPOSE_BAKE=true docker compose up -d --build
```

Background jobs cover subscription auto-update, rule index checks, and the egress sweep (every 6 minutes, independent
of the subscription auto-update switch). Egress detection runs asynchronously and neither blocks subscription fetches
nor delays the next auto-update cycle.

### Data attribution

Country lookup uses the [DB-IP Lite](https://db-ip.com) database provided by DB-IP under
[CC BY 4.0](https://creativecommons.org/licenses/by/4.0/). The country group panel and the egress section in node
management both keep this attribution link. The database lives in the `geoip` subdirectory of the data directory and
is refreshed monthly; a failed refresh keeps the previous copy.
