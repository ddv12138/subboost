"use client";

/**
 * DB-IP Lite 署名（CC BY 4.0）。
 *
 * 国家判定结果全部来自 DB-IP Lite 数据库，按许可要求必须在使用结果的页面上保留
 * 署名与链接。展示出口国家的地方统一复用这个组件，避免署名只出现在第三方声明里。
 */

import { cn } from "@subboost/ui/lib/utils";

export const GEOIP_ATTRIBUTION_URL = "https://db-ip.com";
export const GEOIP_ATTRIBUTION_LICENSE_URL = "https://creativecommons.org/licenses/by/4.0/";

export function GeoIpAttribution({ className }: { className?: string }) {
  return (
    <p className={cn("text-[10px] leading-4 text-white/35", className)}>
      国家判定使用{" "}
      <a
        href={GEOIP_ATTRIBUTION_URL}
        target="_blank"
        rel="noreferrer noopener"
        className="underline decoration-white/20 underline-offset-2 hover:text-white/60"
      >
        DB-IP Lite
      </a>{" "}
      数据库（
      <a
        href={GEOIP_ATTRIBUTION_LICENSE_URL}
        target="_blank"
        rel="noreferrer noopener"
        className="underline decoration-white/20 underline-offset-2 hover:text-white/60"
      >
        CC BY 4.0
      </a>
      ）。
    </p>
  );
}
