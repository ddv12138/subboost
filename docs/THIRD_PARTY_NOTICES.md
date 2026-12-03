# Third-Party Notices

SubBoost uses open-source dependencies and external data sources. This file is a
human-readable summary, not a full dependency license inventory.

## npm Dependencies

The app depends on packages from the npm ecosystem, including Next.js, React,
Prisma, Radix UI, lucide-react, js-yaml, Peggy, Tailwind CSS, Zustand, and
related build/test tools. Their individual licenses are recorded in
`package-lock.json` and distributed with the package registry metadata.

## UI Components

Some shared UI primitives follow common shadcn/ui-style composition patterns and
wrap Radix UI primitives. shadcn/ui is MIT licensed, and Radix UI primitives are
MIT licensed.

lucide-react icons are provided by the Lucide project.

## Proxy and Rule Ecosystem

SubBoost generates and parses Clash/Mihomo-compatible configuration data and
links to external ecosystem resources.

- Mihomo core: https://github.com/MetaCubeX/mihomo (GPL-3.0). The container image
  downloads a pinned release binary at build time; the source is not vendored.
- MetaCubeX rule data: https://github.com/MetaCubeX/meta-rules-dat

The public source includes rule catalog identifiers and URLs for discovery and
configuration. It does not vendor the complete upstream rule dataset.

## GeoIP Data

Country lookup for the country egress groups uses the DB-IP Lite country
database, downloaded at runtime from https://db-ip.com and stored in the data
directory.

- DB-IP Lite: https://db-ip.com (CC BY 4.0)
- MMDB reader: the `maxmind` npm package (MIT), which wraps `mmdb-lib` (MIT)

The attribution link is shown in the country group panel and in the node management egress area,
and repeated in the README, so the CC BY 4.0 requirement is visible where the results are used.

## Compatibility Research

Parser compatibility fixtures and notes may reference external open-source
projects for behavior comparison. When importing compatibility knowledge, keep
source attribution, commit/license notes, and avoid vendoring third-party raw
fixture files wholesale.
