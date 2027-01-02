/**
 * 「账号信息」弹窗 · 详细信息页签（007）：企业名、UID、内部 ID 与创建时间，逐项可复制。
 */
import { formatFullDateTime } from "@/lib/format";
import type { AccountMeta } from "@/lib/types";

import { CopyButton } from "./sections";

export function DetailsTab({ account }: { account: AccountMeta }) {
  return (
    <div className="space-y-4">
      <section className="space-y-1.5">
        <p className="text-[11px] font-medium text-muted-foreground">账号资料</p>
        <dl className="divide-y divide-border/70 rounded-lg border text-xs">
          <div className="flex items-center gap-3 px-3 py-2.5">
            <dt className="w-[4.5rem] shrink-0 text-muted-foreground">企业名</dt>
            <dd className="min-w-0 flex-1 truncate font-medium" title={account.enterpriseName ?? ""}>
              {account.enterpriseName || "—"}
            </dd>
          </div>
          <div className="flex items-center gap-3 px-3 py-2.5">
            <dt className="w-[4.5rem] shrink-0 text-muted-foreground">UID</dt>
            <dd
              className="min-w-0 flex-1 truncate font-mono text-[11px] text-muted-foreground"
              title={account.uid ?? ""}
            >
              {account.uid ?? "—"}
            </dd>
            {account.uid && <CopyButton value={account.uid} label="复制 UID" />}
          </div>
        </dl>
      </section>

      <section className="space-y-1.5">
        <p className="text-[11px] font-medium text-muted-foreground">诊断信息</p>
        <dl className="divide-y divide-border/70 rounded-lg border text-xs">
          <div className="flex items-center gap-3 px-3 py-2.5">
            <dt className="w-[4.5rem] shrink-0 text-muted-foreground">内部 ID</dt>
            <dd
              className="min-w-0 flex-1 truncate font-mono text-[11px] text-muted-foreground"
              title={account.id}
            >
              {account.id}
            </dd>
            <CopyButton value={account.id} label="复制内部 ID" />
          </div>
          <div className="flex items-center gap-3 px-3 py-2.5">
            <dt className="w-[4.5rem] shrink-0 text-muted-foreground">创建时间</dt>
            <dd className="min-w-0 flex-1 tabular-nums">
              {formatFullDateTime(account.createdAt, "未知")}
            </dd>
          </div>
        </dl>
      </section>

      <p className="text-[11px] leading-4 text-muted-foreground">
        反馈问题时可单独复制所需标识。请勿公开分享账号信息。
      </p>
    </div>
  );
}
