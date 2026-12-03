# 国家分组发布前验证清单

本文档对应 GitHub issue #10，覆盖「按实际出口国家自动分组」的发布前校验。文档分三部分：
已执行的自动检查、构建与镜像的检查方式，以及发布前必须由人工完成的功能验证清单。

English summary: this file records the automated checks for the country egress groups feature, how the
multi-architecture release image and its bundled Mihomo binary are checked, and the manual pre-release checklist
covering first enable, save-triggered detection, manual refresh, periodic re-probe, failure fallback, stale results,
empty group rejection, rule target removal guard, and preview consistency.

## 1. 已执行的自动检查

命令均在仓库根目录执行，`node_modules` 由 `npm ci` 从 `package-lock.json` 重建。

| 命令 | 结果 |
| --- | --- |
| `npm ci` | 通过 |
| `npm run lint`（`eslint local packages --max-warnings=0`） | 通过，无警告 |
| `npm run test:unit`（`vitest run`） | 通过 |
| `npm --prefix local run typecheck`（`prisma generate` + `tsc --noEmit`） | 通过 |
| `npm run check:local-app`（`next build`） | 通过，standalone 构建产物生成正常 |
| `docker compose -f local/docker-compose.yml config` | 通过，出口探测相关变量已正确透传（用占位密钥执行） |
| `docker compose -f local/docker-compose.image.yml config` | 通过，同上 |

工作流与部署文件的检查还包含静态阅读：`.github/workflows/release.yml` 的 `build-image` 矩阵覆盖
`linux/amd64` 与 `linux/arm64`，`publish-release` 至少在拿到两个架构的 digest 后才会组装多架构
manifest。

## 2. 构建与镜像检查

### 2.1 Dockerfile 静态检查结论

`local/Dockerfile` 的 `mihomo` 阶段按目标架构下载固定版本二进制：

- Buildx 通过 `TARGETARCH` 选择发布资产。`amd64` 或 `x86_64` 使用 `amd64-compatible`，以支持没有 x86-64-v3 指令集的宿主机。`arm64` 或 `aarch64` 使用 `arm64`。其他架构会使构建失败。
- 下载地址按 `mihomo-linux-<资产后缀>-<MIHOMO_VERSION>.gz` 拼接，`MIHOMO_VERSION` 固定为 `v1.19.34`。
- 下载后校验文件非空、解压、设置 `0755`，并以 `mihomo -v` 做一次启动自检，任一环节失败都会让构建失败。
- `runner` 阶段设置 `SUBBOOST_MIHOMO_PATH=/usr/local/bin/mihomo` 与 `SUBBOOST_DATA_DIR=/data`，创建
  `/data` 并交给 UID 1000；GeoIP 数据库就落在 `/data/geoip/` 下，能随数据卷持久化。

### 2.2 发布资产校验

在没有可用 Docker 守护进程的环境里，可以用下面的命令核对构建阶段实际下载的资产是否可用：

```bash
curl -fsSL -o m-amd64.gz "https://github.com/MetaCubeX/mihomo/releases/download/v1.19.34/mihomo-linux-amd64-compatible-v1.19.34.gz"
curl -fsSL -o m-arm64.gz "https://github.com/MetaCubeX/mihomo/releases/download/v1.19.34/mihomo-linux-arm64-v1.19.34.gz"
```

两个地址均返回 200，说明 `TARGETARCH` 映射出的资产名在固定版本下真实存在。解压后读取 ELF 头：amd64 的
`e_machine` 为 62，arm64 的 `e_machine` 为 183，与目标架构一致；两者都没有 `PT_INTERP`、没有动态段，
属于静态链接，因此可以直接在 Alpine 运行。两个二进制内都能找到版本串 `v1.19.34`。

结论：Dockerfile 的架构映射与资产地址已通过静态检查加真实资产校验；**跨架构镜像构建本身仍需在有 Docker
且支持目标架构模拟的机器或 tag 触发的 release workflow 上确认一次**（本次执行环境没有可用的 Docker 守护进程）。

### 2.3 发布工作流新增的守卫

`build-image` 任务在推送镜像后新增 “Verify bundled Mihomo binary” 步骤：读取 `local/Dockerfile` 中的
`MIHOMO_VERSION`，对刚推送的单架构镜像执行 `docker run --rm --platform <platform> <image>@<digest> mihomo -v`，
并断言输出包含该版本号。这样 amd64 与 arm64 两个镜像是否真的带了对应二进制，会在每次发布时被自动核对，
而不是只依赖构建日志。

## 3. 发布前手工验证清单

以下各项需要在真实部署（建议用 tag 构建出的多架构镜像）上执行一次，并在「结果」列记录实际表现。
未通过的项目不要发布。

### 3.1 首次启用

- 操作：新建或打开一条订阅，进入高级模式 →「分流代理组」→「国家自动分组」，打开总开关并勾选 `jp`、`us`，保存。
- 预期：保存后后台立即开始检测，面板显示「检测中 x/y」，节点管理里出现出口状态标签；国家组面板的
  每个国家按钮显示已确认节点数。
- 结果：

### 3.2 保存触发检测

- 操作：修改订阅设置（例如测速地址或节点顺序）后保存。
- 预期：不需要额外操作就会再次检测；已完成且在有效期内的节点不重复探测。
- 结果：

### 3.3 手动刷新与重新检测

- 操作：分别点击国家分组面板的「重新检测」、节点管理的「检测全部出口」，以及单个节点的「重新检测」；
  再执行一次订阅链接的手动刷新。
- 预期：三种入口都走同一条检测路径，进度与最近检测时间会更新；手动刷新后新增节点会被补测，已有有效
  结果的节点不重复探测。
- 结果：

### 3.4 周期复测

- 操作：保持订阅的自动更新关闭，等待 6 分钟以上的周期扫描（或调小 `SUBBOOST_EGRESS_RESULT_TTL_HOURS`
  后等待）。
- 预期：后台扫描仍然执行，过期结果被重测；日志出现 `[local-scheduler] egress sweep completed`。同时确认
  周期扫描期间订阅自动更新仍按自己的间隔运行，没有被拖慢。
- 结果：

### 3.5 失败回退

- 操作：断开某个节点依赖的中转或封锁其服务器地址，触发重新检测。
- 预期：该节点显示「检测失败」和失败原因；如果上一次成功结果仍在有效期内，节点继续留在原国家组，不会
  从组里消失。
- 结果：

### 3.6 过期结果

- 操作：让节点持续不可用并超过有效期后再触发检测。
- 预期：节点状态变为「未知」/未测到出口，退出国家组；如果该国家因此没有成员，国家组变为只含 `REJECT`。
- 结果：

### 3.7 空组拒绝流量

- 操作：选择一个当前没有任何确认节点的国家并保存，然后在客户端订阅里查看该组。
- 预期：组名保留（如 `🇺🇸 美国自动`），类型为 `select` 且成员只有 `REJECT`；不会回退到「自动选择」
  或 `DIRECT`。
- 结果：

### 3.8 规则目标移除保护

- 操作：先建一条目标为该国家组的自定义规则（例如 `DOMAIN-SUFFIX,netflix.com` → 日本组），再回到国家分组里取消勾选日本。
- 预期：界面里取消被阻止，提示中给出引用该国家组的规则位置；直接调用接口提交删除同样被拒绝。先删除或
  改掉规则后即可取消。把规则目标改成未启用的国家时，生成的配置里该规则落到 `REJECT`，编辑器将该目标标为警告。
- 结果：

### 3.9 预览一致性

- 操作：同一份配置分别查看 YAML 预览、可视化预览和分组成员面板；再用只含 `proxy-providers` 来源的订阅
  查看一次可视化预览。
- 预期：三者显示同一份最终结果；国家组成员数与客户端实际拉取到的订阅一致，且不受全局测速输出上限影响。
  只有 `proxy-providers` 来源时，可视化预览虽然内联节点列表为空，仍会展示生成出来的代理组。
- 结果：

### 3.10 运行环境与署名

- 操作：检查容器内 `/data/geoip/` 是否生成数据库文件，确认面板与节点管理区域能看到 DB-IP Lite 署名链接；
  按 [deployment.md](deployment.md) 修改 `SUBBOOST_EGRESS_RESULT_TTL_HOURS` 等变量后重启容器，确认生效。
- 预期：数据库文件存在；界面显示 `https://db-ip.com` 链接；断网重建容器时旧数据库仍可用；调整后的有效期、
  超时与并发确实作用到检测与生成结果。
- 结果：

## 4. 已知风险与未覆盖项

- 跨架构镜像构建未在当前环境验证（没有可用的 Docker 守护进程），只完成了资产与静态检查；发布工作流新增的
  版本校验步骤会在 tag 发布时补上最终确认。
- 出口探测依赖容器能访问 IP 查询地址，也依赖首次能下载 GeoIP 数据库；数据库缺失时国家判为未知，国家组
  会为空并拒绝流量。
- 结果有效期、单次探测超时、并发数与单次节点上限已通过环境变量暴露（见 [deployment.md](deployment.md)），
  但编辑器预览始终按内置的 24 小时有效期计算，部署把有效期调大时预览可能与实际订阅存在差异。
- 结果反映探测时点的链路，节点更换出口后分组会滞后到下一次成功检测。
- 单容器镜像体积和 Mihomo 探测进程的生命周期管理是主要运行风险，需要在真实部署里观察内存与连接数。
