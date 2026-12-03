<!-- markdownlint-disable MD033 MD041 -->
<div align="center">
  <h1>SubBoost</h1>
  <p>面向个人自部署的 Clash / Mihomo 订阅管理与配置生成工具。</p>
  <p>
    <img src="https://img.shields.io/badge/platform-Linux%20%2B%20Docker-lightgrey.svg" alt="平台：Linux + Docker">
    <img src="https://img.shields.io/badge/mode-personal%20self--hosted-blue.svg" alt="个人自部署">
  </p>
  <p><strong><a href="README.md">English</a> | <a href="README-CN.md">中文</a></strong></p>
</div>
<!-- markdownlint-enable MD033 MD041 -->

## 定位

这个 Fork 是一个**单管理员、个人使用**的自部署应用：登录后直接管理自己的订阅和配置。它不提供公共在线服务、用户共享、模板市场或配额体系。

界面采用尽量朴素的白底黑字设计，首页即订阅列表；编辑器保留快捷模式、高级模式和 YAML / 可视化预览。

## 功能

- 导入订阅链接、YAML 配置和节点链接，生成 Clash / Mihomo 订阅。
- 管理多个订阅：编辑、刷新、复制订阅链接、克隆和删除。
- 自动更新订阅，可选智能节点匹配。
- 高级配置：节点筛选、中转代理组、规则、DNS、监听端口等。
- 节点测速筛选：TCP / TLS / UDP 探测并按延迟选择输出节点。
- 按实际出口国家自动分组：探测节点真实出口 IP、本地 GeoIP 判定国家，并为勾选的国家生成自动测速组。
- 预设配置保留三个内置选项；不提供模板管理和共享功能。

## 按实际出口国家自动分组

节点名称经常和真实出口不一致：入口在香港、经日本中转的节点可能被叫做「香港 01」。国家自动分组不看名称，而是用节点实际访问外网时的出口 IP 判定国家，并为每个勾选的国家生成一个自动测速组，组名形如 `🇺🇸 美国自动`。这些组会加入 `🚀 节点选择`，也可以作为规则库和自定义规则的代理目标。

### 启用与选择国家

1. 打开订阅编辑器的高级模式，进入「分流代理组」。
2. 在「国家自动分组」里打开总开关。
3. 勾选需要的国家：可选 `us`、`hk`、`jp`、`sg`、`tw`、`kr`、`uk`、`de`、`fr`、`ca`、`au` 共 11 个，`other` 不能作为国家组。按钮上的数字是当前已确认属于该国的节点数。
4. 保存订阅。保存后立即在后台开始检测，面板会显示检测进度和最近检测时间。

需要更新结果时，可以点面板里的「重新检测」、节点管理里的「检测全部出口」，或在单个节点上点「重新检测」。

### 检测行为

- 探测通过节点自身的完整链路访问公网 IP 查询地址，配置了中转时走同一中转链路；每个节点使用独立的本地入站，并发探测之间不会共用可切换的选择器，也不会回落到直连。
- 默认先查询 IPv4 出口，IPv4 不可用时再查询 IPv6。默认地址是 `https://ipv4.icanhazip.com` 与 `https://ipv6.icanhazip.com`。
- 国家在本地判定，使用数据目录中的 DB-IP Lite 数据库（默认 `/data/geoip/dbip-country-lite.mmdb`）。数据库每月尝试更新一次，更新失败时继续使用上一版。
- 成功结果的有效期是 24 小时，有效期内的节点不会重复探测。
- 触发时机：保存订阅配置、手动刷新订阅、自动更新订阅，以及后台周期扫描（每 6 分钟一次，与订阅自动更新开关无关）。
- 结果过期又无法重测时，节点标为「未知」并退出国家组；检测失败但上次结果未过期时，继续沿用旧结果。
- 节点改名沿用已有结果；服务器地址、端口、凭据或中转链路变化后按新节点重新检测。
- 单次执行最多处理 200 个节点，并发 4 个，单次探测超时 8 秒。这些是服务端固定默认值，目前不提供环境变量调整。
- 检测在后台执行，不阻塞订阅链接访问，也不阻塞编辑其它设置。

### 生成结果

- 每个已选国家生成一个 `url-test` 组，沿用订阅现有的测速地址与间隔。
- 国家组保留该国全部合格节点，不受全局测速输出数量限制，因此输出节点总数可能超过全局上限。
- 国家组默认排在「自动选择」之后并加入「节点选择」成员；高级成员设置里可以排除或重排。
- 国家组没有成员时仍然是 `select` 组，且只包含 `REJECT`：流量会中断，而不会被改道到其它国家或直连。
- 出口未知、检测失败或不属于已选国家的节点照常留在「自动选择」里。
- 规则可以指向国家组。取消仍被规则引用的国家会被拦截，并提示引用位置；指向已停用国家的规则在生成时落到 `REJECT`，并在编辑器里标记为警告。

### 限制

- `proxy-providers` 来源的节点由客户端拉取，服务端拿不到节点定义，因此不参与出口检测，也不会出现在国家组里。
- 信息节点（流量、到期提示）不参与检测与分组。
- 结果反映探测时点的链路。节点在两次探测之间更换出口时，分组会滞后到下一次成功检测。
- 容器需要能访问 IP 查询地址；首次运行需要下载 GeoIP 数据库，下载失败时国家会判为未知，国家组也就没有成员。

### 环境变量

镜像已经写入可用默认值，只有需要替换时才设置以下变量：

| 变量 | 默认值 | 用途 |
| --- | --- | --- |
| `SUBBOOST_MIHOMO_PATH` | `/usr/local/bin/mihomo` | 镜像内置的 Mihomo 可执行文件路径 |
| `SUBBOOST_EGRESS_IPV4_ENDPOINT` | `https://ipv4.icanhazip.com` | IPv4 出口地址查询地址 |
| `SUBBOOST_EGRESS_IPV6_ENDPOINT` | `https://ipv6.icanhazip.com` | IPv6 出口地址查询地址 |
| `SUBBOOST_GEOIP_DB_PATH` | `<SUBBOOST_DATA_DIR>/geoip/dbip-country-lite.mmdb` | GeoIP 数据库路径 |
| `SUBBOOST_DATA_DIR` | 镜像内为 `/data` | 数据目录；数据库默认放在它的 `geoip` 子目录 |

自定义查询地址需要以纯文本或 JSON 形式返回公网 IP，支持空格、逗号或换行分隔的多个地址。

在 Compose 部署里，`SUBBOOST_DATA_DIR` 同时被用作宿主机上的数据目录（挂载到容器的 `/data`），所以不要把它改成容器内路径；容器内的数据目录固定是 `/data`。

### 数据来源署名

国家判定使用 [DB-IP Lite](https://db-ip.com) 数据库，由 DB-IP 提供，按 [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/) 授权。应用内的国家分组面板和节点管理的出口检测区域都保留了这条署名链接。

## 部署

需要 Docker、Docker Compose v2 和 Docker Buildx。数据默认保存在项目目录下的 `./data`。

```bash
git clone https://github.com/ddv12138/subboost.git
cd subboost/local
```

在 `local/.env` 中设置以下变量。请使用足够长的随机值；不要将此文件提交到 Git。

```dotenv
SUBBOOST_DATA_DIR=./data
DATABASE_URL=file:/data/subboost.db
ENCRYPTION_KEY=replace-with-a-long-random-secret
JWT_SECRET=replace-with-a-long-random-secret

# 可选：默认 http://localhost:3000
SUBBOOST_PORT=3000
APP_URL=https://subboost.example.com
```

首次启动前创建 SQLite 数据目录并交给容器使用的 `lk` UID/GID（1000:1000）：

```bash
mkdir -p data
sudo chown 1000:1000 data
```

构建并启动：

```bash
COMPOSE_BAKE=true docker compose up -d --build
```

已有 PostgreSQL 安装需要先迁移数据，再切换 `DATABASE_URL`；系统不会自动转换 PostgreSQL 数据。请按[迁移指南](docs/postgresql-to-sqlite.md)操作。

打开 `APP_URL`（或 `http://服务器地址:SUBBOOST_PORT`），按页面提示完成本地管理员初始化。

常用运维命令：

```bash
# 查看状态和日志
docker compose ps
docker compose logs -f app

# 更新到最新代码并重新构建
git pull
COMPOSE_BAKE=true docker compose up -d --build
```

首次构建需要下载 npm 依赖和基础镜像，耗时会更长。后续在 `package.json`、锁文件和 Dockerfile 未变化时，Docker 会复用依赖层缓存。

## 开发与校验

```bash
npm ci
npm run lint
npx vitest run
npm --prefix local run typecheck
```

发布前的国家分组手工验证清单和已执行过的校验记录见 [docs/release-verification.md](docs/release-verification.md)。

## 不包含的能力

- 公共在线版或多人共享。
- 模板上传、模板库及模板配额。
- 下载 YAML 文件按钮；请使用订阅链接在客户端中添加订阅。
- 单独的账户设置页；退出登录可直接通过右上角用户菜单完成。

## 许可证与免责声明

本项目以 [GNU Affero General Public License v3.0 only](./LICENSE) 发布。项目不提供代理服务，也不对第三方订阅内容的可用性或合法性作出保证。
