<!-- markdownlint-disable MD033 MD041 -->
<div align="center">
  <h1>SubBoost</h1>
  <p>A personal, self-hosted Clash / Mihomo subscription manager and configuration generator.</p>
  <p>
    <img src="https://img.shields.io/badge/platform-Linux%20%2B%20Docker-lightgrey.svg" alt="Platform: Linux + Docker">
    <img src="https://img.shields.io/badge/mode-personal%20self--hosted-blue.svg" alt="Personal self-hosted">
  </p>
  <p><strong><a href="README.md">English</a> | <a href="README-CN.md">中文</a></strong></p>
</div>
<!-- markdownlint-enable MD033 MD041 -->

## Purpose

This fork is a **single-administrator, personal-use** deployment. After signing in, you manage your own subscriptions and generated configurations directly. It does not provide a public online service, shared users, a template marketplace, or quota management.

The interface intentionally uses a restrained light theme. The subscription list is the entry page, while the editor retains quick mode, advanced mode, and YAML / visual previews.

## Features

- Import subscription URLs, YAML configurations, and node links; generate Clash / Mihomo subscriptions.
- Manage subscriptions: edit, refresh, copy the subscription URL, clone, and delete.
- Scheduled subscription refresh with optional smart node matching.
- Advanced settings for node filtering, relay proxy groups, rules, DNS, and listener ports.
- Node speed testing using TCP / TLS / UDP probes and latency-based output filtering.
- Country auto groups built from each node's real egress IP, resolved locally through GeoIP lookup instead of node names.
- Three built-in presets are retained; template management and sharing are intentionally omitted.

## Country auto groups

Node names often disagree with the real egress: a node entering in Hong Kong and exiting through Japan may still be called "HK 01". Country auto groups ignore names. SubBoost probes each node's real egress IP, resolves the country locally, and emits one automatic speed-test group per selected country, named like `🇺🇸 美国自动`. Those groups join `🚀 节点选择` and can also be used as rule-library and custom-rule targets.

### Enabling and selecting countries

1. Open the subscription editor, switch to advanced mode, and open "Proxy groups".
2. Turn on the master switch in "国家自动分组" (country auto groups).
3. Select the countries you need: `us`, `hk`, `jp`, `sg`, `tw`, `kr`, `uk`, `de`, `fr`, `ca`, `au` are available; `other` cannot be a country group. The number on each button is how many nodes are currently confirmed in that country.
4. Save the subscription. Detection starts in the background immediately and the panel shows progress plus the last check time.

To refresh results later, use "重新检测" in the panel, "检测全部出口" in node management, or the per-node "重新检测" action.

### Detection behaviour

- The probe reaches the public IP lookup endpoint through the node's full chain, including its relay, and uses one dedicated local inbound per node. Concurrent probes never share a switchable selector and never fall back to direct traffic.
- IPv4 egress is queried first; IPv6 is used only when IPv4 is unavailable. Default endpoints are `https://ipv4.icanhazip.com` and `https://ipv6.icanhazip.com`.
- Country resolution happens locally with the DB-IP Lite database stored in the data directory (default `/data/geoip/dbip-country-lite.mmdb`). The database is refreshed monthly; a failed refresh keeps the previous copy.
- Successful results stay valid for 24 hours; nodes with a valid result are not re-probed.
- Detection is triggered when a subscription is saved, when it is refreshed manually, when it is updated by the scheduler, and by a background sweep every 6 minutes that runs regardless of the subscription auto-update switch.
- When a result expires and cannot be refreshed, the node becomes unknown and leaves its country group. When a check fails but the previous result is still within its TTL, the old result is kept.
- Renaming a node keeps its result; changing the server address, port, credentials, or relay chain makes it a new node and triggers a new check.
- A single run handles at most 200 nodes with 4 concurrent probes and an 8-second timeout per attempt. These are fixed server defaults and are not configurable through environment variables.
- Probes run in the background and never block subscription fetches or editing other settings.

### Generated output

- Each selected country becomes a `url-test` group that reuses the subscription's existing test URL and interval.
- A country group keeps every qualifying node of that country and is not limited by the global speed-test output cap, so the total number of output nodes can exceed that cap.
- Country groups are placed right after "自动选择" and added to the `🚀 节点选择` members by default; advanced member settings can exclude or reorder them.
- A country group with no members stays a `select` group containing only `REJECT`: traffic is dropped instead of being rerouted to another country or to `DIRECT`.
- Nodes with unknown egress, failed checks, or a country you did not select stay in "自动选择" as usual.
- Rules can target a country group. Removing a country that is still referenced by a rule is blocked with the referencing location listed; a rule pointing at a disabled or missing country group resolves to `REJECT` when generating and is flagged in the editor.

### Limitations

- Nodes from `proxy-providers` are fetched by the client, so the server never sees their definitions. They are not probed and never appear in a country group.
- Informational nodes (traffic and expiry notices) are excluded from probing and grouping.
- Results describe the path at probe time. If a node changes its egress between probes, the grouping lags until the next successful check.
- The container needs outbound access to the IP lookup endpoints. The first run also downloads the GeoIP database; while it is unavailable, countries resolve as unknown and country groups stay empty.

### Environment variables

The image already ships working defaults. Set these only when you need to replace them:

| Variable | Default | Purpose |
| --- | --- | --- |
| `SUBBOOST_MIHOMO_PATH` | `/usr/local/bin/mihomo` | Mihomo binary bundled in the image |
| `SUBBOOST_EGRESS_IPV4_ENDPOINT` | `https://ipv4.icanhazip.com` | IPv4 egress lookup endpoint |
| `SUBBOOST_EGRESS_IPV6_ENDPOINT` | `https://ipv6.icanhazip.com` | IPv6 egress lookup endpoint |
| `SUBBOOST_GEOIP_DB_PATH` | `<SUBBOOST_DATA_DIR>/geoip/dbip-country-lite.mmdb` | GeoIP database path |
| `SUBBOOST_DATA_DIR` | `/data` inside the image | Data directory; the database lives in its `geoip` subdirectory |

A custom lookup endpoint must return the public IP as plain text or JSON, with addresses separated by spaces, commas, or newlines.

With Docker Compose, `SUBBOOST_DATA_DIR` is also the host directory mounted at `/data`, so do not point it at an in-container path; the in-container data directory is always `/data`.

### Data attribution

Country lookup uses the [DB-IP Lite](https://db-ip.com) database provided by DB-IP under [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/). The country group panel and the egress section in node management both keep this attribution link.

## Deployment

Docker, Docker Compose v2, and Docker Buildx are required. The included Compose stack stores data in a SQLite file under `./data`.

```bash
git clone https://github.com/ddv12138/subboost.git
cd subboost/local
```

Create `local/.env` with the following values. Use long random secrets and do not commit this file.

```dotenv
SUBBOOST_DATA_DIR=./data
DATABASE_URL=file:/data/subboost.db
ENCRYPTION_KEY=replace-with-a-long-random-secret
JWT_SECRET=replace-with-a-long-random-secret

# Optional; default is http://localhost:3000
SUBBOOST_PORT=3000
APP_URL=https://subboost.example.com
```

Build and start the stack:

```bash
mkdir -p data
sudo chown 1000:1000 data
COMPOSE_BAKE=true docker compose up -d --build
```

Existing PostgreSQL installations must migrate their records before changing `DATABASE_URL`; follow [the migration guide](docs/postgresql-to-sqlite.md). The original PostgreSQL files are not converted automatically.

Open `APP_URL` (or `http://server-address:SUBBOOST_PORT`) and complete local administrator setup when prompted.

Useful operations:

```bash
# Inspect status and application logs
docker compose ps
docker compose logs -f app

# Update source and rebuild
git pull
COMPOSE_BAKE=true docker compose up -d --build
```

The first build downloads base images and npm dependencies, so it naturally takes longer. Later builds reuse Docker's dependency layer as long as package manifests and the Dockerfile do not change.

## Development and verification

```bash
npm ci
npm run lint
npx vitest run
npm --prefix local run typecheck
```

The pre-release manual checklist for country groups and the checks already executed are recorded in [docs/release-verification.md](docs/release-verification.md).

## Intentionally excluded

- Public online hosting and multi-user sharing.
- Template upload, template library, and template quotas.
- YAML download actions; add the subscription URL to your client instead.
- A separate account settings page; log out from the user menu directly.

## License and disclaimer

The project is licensed under [GNU Affero General Public License v3.0 only](./LICENSE). It does not provide any proxy service and makes no guarantees about the availability or legality of third-party subscription content.
