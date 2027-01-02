/**
 * 账号页「续期状态」紧凑入口 + 详情浮层的**纯文案模型**（无 React、无网络）。
 *
 * 为什么单独一层：002 把顶部的大状态条压成与「国内版 / 国际版」同排的一个状态 chip +
 * 刷新按钮，坏掉它就是「要么没显示、要么显示错的结论」。判定与文案因此全部搬到这里，
 * 组件只负责渲染与开关浮层，能在 node 环境的 Vitest 里逐状态钉住。
 *
 * 两个作用域**不能混**（这是本轮最容易搞错的一处）：
 * - `counts` / `detail` / `note` 是**全部档位**的结论（来自 `renewalBannerModel`）；
 * - `actionable` 只数**当前档位**需要用户动手的账号（`renewalActionQueue(...).length`）。
 *   全库还有待处理账号、而当前档位没有时，只能说「当前档位没有要动手的」，不能把全库
 *   计数当成当前档位的队列，也不能因为没有队列就不提示异常。
 */

import type { RenewalOwner, RenewalOwnershipSnapshot } from "@/lib/types";
import type { RenewalTone } from "./renewal-ownership";
import { renewalBannerModel } from "./renewal-ownership";

/** 「设置 → 续期主机与只读」的深链（003 的重排保留了这个锚点）。 */
export const RENEWAL_SETTINGS_HREF = "/settings#settings-renewal-role";

/** 手动刷新成功提示的存活时间（约 3.5 秒后自动消退）。 */
export const RENEWAL_REFRESH_FEEDBACK_MS = 3_500;

/** 紧凑入口 + 详情浮层要显示的一份模型。 */
export interface RenewalClusterModel {
  /** 语气（决定 chip 的颜色与图标）。 */
  tone: RenewalTone;
  /** 紧凑入口上的一句话结论（只给结论，不堆计数）。 */
  summary: string;
  /** 详情浮层里的结论句。 */
  detail: string;
  /** 详情浮层里的一句说明 / 下一步。 */
  note: string;
  /** **全部档位**的状态计数（只列非 0 项）。 */
  counts: Array<{ label: string; count: number }>;
}

export interface RenewalClusterInput {
  snapshot: RenewalOwnershipSnapshot | null;
  /** 读取失败原因；有值时 chip 必须变成「续期状态读取失败」（fail closed 不静默）。 */
  error: string | null;
  /** **当前档位**需要用户动手的账号数（只数当前档位）。 */
  actionable: number;
}

/**
 * 按 owner 计数。
 *
 * 只用于**展示层的差量**（「待确认 1 → 0」这类摘要）：结论口径（tone / detail / counts）
 * 仍然只由 `renewalBannerModel` 产出，这里不参与任何「能不能续期」的判定。
 */
function ownerCounts(snapshot: RenewalOwnershipSnapshot): Map<RenewalOwner, number> {
  const counts = new Map<RenewalOwner, number>();
  for (const account of snapshot.accounts) {
    counts.set(account.owner, (counts.get(account.owner) ?? 0) + 1);
  }
  return counts;
}

/**
 * 紧凑状态入口的模型。
 *
 * 状态优先级（自上而下，先命中先说）：
 * 1. 读取失败 → `danger`：续期入口已按 fail-closed 暂停（原因写在浮层里）；
 * 2. 还没读到过快照 → `muted`：正在读取；
 * 3. 本机只读副机 → `muted`：不会发出续期请求；
 * 4. **当前档位**有需要动手的账号 → `warning`（结论本身是危险态时保持 `danger`）；
 * 5. 上次续期结果未知 / 需重新登录 → `danger`；
 * 6. 有账号不会自动续期（迁移期 / 交接处理中）→ `warning`；
 * 7. 官方客户端持有（切号后的正常状态）→ `muted`；
 * 8. 其余 → `success`：续期状态正常。
 */
export function renewalClusterModel({
  snapshot,
  error,
  actionable,
}: RenewalClusterInput): RenewalClusterModel {
  if (error) {
    return {
      tone: "danger",
      summary: "续期状态读取失败",
      detail: "续期状态读取失败",
      note: `续期入口已按 fail-closed 暂停，不会发出任何刷新令牌请求。原因：${error}`,
      counts: [],
    };
  }
  if (!snapshot) {
    return {
      tone: "muted",
      summary: "正在读取续期状态…",
      detail: "正在读取续期状态",
      note: "读取完成前不会发出续期请求（fail closed）；读取失败会在这里给出原因与重试。",
      counts: [],
    };
  }

  const base = renewalBannerModel(snapshot, actionable);
  const detail = base?.title ?? "";
  const note = base?.body ?? "";
  const counts = base?.items ?? [];
  const tone = base?.tone ?? "muted";

  if (snapshot.role === "readonly") {
    return { tone: "muted", summary: "只读副机：不会发出续期请求", detail, note, counts };
  }

  const owners = ownerCounts(snapshot);
  const pending = owners.get("unknown") ?? 0;
  const clientHeld = owners.get("official_client") ?? 0;
  const relogin = (owners.get("revoked") ?? 0) + (owners.get("response_unknown") ?? 0);

  if (actionable > 0) {
    return {
      tone: tone === "danger" ? "danger" : "warning",
      summary: `当前档位 ${actionable} 个账号需处理`,
      detail,
      note,
      counts,
    };
  }
  if (snapshot.inflightCount > 0) {
    return {
      tone: "danger",
      summary: `${snapshot.inflightCount} 个账号续期结果未知`,
      detail,
      note,
      counts,
    };
  }
  if (relogin > 0) {
    return { tone: "danger", summary: `${relogin} 个账号需重新登录`, detail, note, counts };
  }
  if (pending > 0) {
    return { tone: "warning", summary: `${pending} 个账号不会自动续期`, detail, note, counts };
  }
  if (clientHeld > 0) {
    return { tone: "muted", summary: `${clientHeld} 个账号由官方客户端持有`, detail, note, counts };
  }
  if (tone === "warning" || tone === "danger") {
    // 兜底：banner 判成警告/危险但没有落进上面任何一档（例如只剩 `handoff_pending`），
    // 这时不能落回「续期状态正常」——那会让「有账号不会自动续期」被说成一切正常。
    const blocked = snapshot.accounts.filter((account) => !account.allowed).length;
    if (blocked > 0) {
      return { tone, summary: `${blocked} 个账号不会自动续期`, detail, note, counts };
    }
  }
  return { tone, summary: "续期状态正常", detail, note, counts };
}

/**
 * 「上次成功检查」的本地时刻：`HH:mm:ss`；从未成功读过返回 `null`。
 *
 * 返回 `null` 时界面必须写「尚未成功读取过」之类的实话，不能编一个 00:00 或当前时间。
 */
export function formatRenewalCheckedAt(ts: number | null): string | null {
  if (typeof ts !== "number" || !Number.isFinite(ts) || ts <= 0) return null;
  const date = new Date(ts);
  const pad = (value: number) => String(value).padStart(2, "0");
  return `${pad(date.getHours())}:${pad(date.getMinutes())}:${pad(date.getSeconds())}`;
}

/** 手动刷新成功后的提示（约 3.5 秒后消退）。 */
export interface RenewalRefreshFeedback {
  /** 一句话：无变化是「已刷新，状态无变化」，有变化是真实变化摘要。 */
  text: string;
  /** 是否有**真实变化**；决定提示语气（变化 → 成功色，无变化 → 中性色）。 */
  changed: boolean;
}

/** 无变化时的固定文案。 */
export const RENEWAL_REFRESH_UNCHANGED_TEXT = "已刷新，状态无变化";

/**
 * 手动刷新成功后的提示文案 —— **只比较真实字段**，不写「看起来变了」的废话。
 *
 * 入参 `previous` 是「上一次成功读到的快照」（从未成功过为 `null`），`recoveredFromError`
 * 表示这次之前界面正处于读取失败态：那种情况下的恢复本身就是要说的事。
 *
 * 任何一处对不上都会给出变化摘要（角色 / 待确认 / 官方客户端持有 / 结果未知 / 账号数）；
 * 全都没变才是「已刷新，状态无变化」。
 */
export function renewalRefreshFeedback(
  previous: RenewalOwnershipSnapshot | null,
  next: RenewalOwnershipSnapshot,
  options: { recoveredFromError?: boolean } = {},
): RenewalRefreshFeedback {
  if (previous === null) {
    return options.recoveredFromError
      ? { text: "已恢复读取续期状态", changed: true }
      : { text: RENEWAL_REFRESH_UNCHANGED_TEXT, changed: false };
  }

  const changes: string[] = [];
  if (previous.role !== next.role) {
    changes.push(next.role === "readonly" ? "已切换为只读副机" : "已切换为续期主机");
  }
  const before = ownerCounts(previous);
  const after = ownerCounts(next);
  const pendingBefore = before.get("unknown") ?? 0;
  const pendingAfter = after.get("unknown") ?? 0;
  if (pendingBefore !== pendingAfter) {
    changes.push(`待确认 ${pendingBefore} → ${pendingAfter}`);
  }
  const clientBefore = before.get("official_client") ?? 0;
  const clientAfter = after.get("official_client") ?? 0;
  if (clientBefore !== clientAfter) {
    changes.push(`官方客户端持有 ${clientBefore} → ${clientAfter}`);
  }
  if (previous.inflightCount !== next.inflightCount) {
    changes.push(`结果未知 ${previous.inflightCount} → ${next.inflightCount}`);
  }
  if (previous.accounts.length !== next.accounts.length) {
    changes.push(`账号数 ${previous.accounts.length} → ${next.accounts.length}`);
  }

  if (changes.length === 0) return { text: RENEWAL_REFRESH_UNCHANGED_TEXT, changed: false };
  return { text: `已刷新：${changes.join("，")}`, changed: true };
}
