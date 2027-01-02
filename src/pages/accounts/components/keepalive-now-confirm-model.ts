/**
 * 「确认批量续期」确认框的**纯文案模型**（无 React、无网络）。
 *
 * 为什么单独一层：确认框是整库里唯一「点一下就轮换所有 refresh token」的入口，
 * 它的文案必须能被单测逐句钉住（标题 / 蓝字范围 / 橙色风险 / 其他档位为 0 时隐藏 /
 * 取消不发请求），而不是靠渲染结果反推。组件只按模型渲染。
 *
 * 两条不能越界的语义：
 * 1. **范围 ≠ 成功数**：蓝色那句只说「本轮检查哪一档的多少个账号」，绝不承诺这些都能续期
 *    （需重登 / 被排除 / 后台处理中的账号会被跳过，由结果面板逐账号说明）；
 * 2. **零副作用**：本文件只生成文案；「打开」与「取消」都不产生任何请求或账号改动。
 */

import type { AccountMeta, WbVariant } from "@/lib/types";
import { accountVariant, variantLabel } from "@/lib/variant";

/** 确认框标题（固定文案：用户点的是「续期」，问的是「确认批量续期？」）。 */
export const KEEPALIVE_NOW_CONFIRM_TITLE = "确认批量续期？";

/** 底部左侧的取消说明：明确「取消 = 零副作用」。 */
export const KEEPALIVE_NOW_CONFIRM_CANCEL_NOTE = "取消不会发送请求或改动账号。";

export const KEEPALIVE_NOW_CONFIRM_CANCEL_LABEL = "取消";
export const KEEPALIVE_NOW_CONFIRM_CONFIRM_LABEL = "开始续期";

/** 蓝色强调的范围句：`本轮检查` + **`国内版的 12 个账号`** + `，仅为符合条件的账号续期。` */
export interface KeepaliveNowConfirmScope {
  prefix: string;
  /** 蓝字强调部分：档位名 + 账号数（**范围**，不是成功数）。 */
  emphasis: string;
  suffix: string;
}

/** 橙色风险区（登录凭据会更新、刷新令牌轮换、旧凭据立即失效、不可撤销）。 */
export interface KeepaliveNowConfirmRisk {
  title: string;
  body: string;
}

/** 分行说明（自动跳过 / 其他档位 / 处理时间）；「其他档位」为 0 时整行不出现。 */
export interface KeepaliveNowConfirmLine {
  key: "skip" | "others" | "time";
  label: string;
  body: string;
}

export interface KeepaliveNowConfirmModel {
  title: string;
  scope: KeepaliveNowConfirmScope;
  risk: KeepaliveNowConfirmRisk;
  lines: KeepaliveNowConfirmLine[];
  cancelNote: string;
  cancelLabel: string;
  confirmLabel: string;
  /** 本轮范围内的账号数（= 当前档位的账号数）。 */
  total: number;
  /** 其他档位的账号数（`0` = 不渲染「其他档位」那一行）。 */
  others: number;
}

/** 另一档的展示名：只有两个 WorkBuddy 档位，`variant` 之外的另一个就是「其他档位」。 */
function otherVariantLabel(variant: WbVariant): string {
  return variantLabel(variant === "ai" ? "cn" : "ai");
}

/**
 * 确认框文案模型。
 *
 * @param accounts 账号库全量（本轮范围要在这里按档位筛出来）。
 * @param variant 当前档位：本轮**只续这一档**，与用户看得见的列表同源（Q19）。
 */
export function keepaliveNowConfirmModel(
  accounts: readonly AccountMeta[],
  variant: WbVariant,
): KeepaliveNowConfirmModel {
  const total = accounts.filter((account) => accountVariant(account) === variant).length;
  const others = Math.max(0, accounts.length - total);
  const label = variantLabel(variant);
  const otherLabel = otherVariantLabel(variant);

  const lines: KeepaliveNowConfirmLine[] = [
    {
      key: "skip",
      label: "自动跳过",
      body:
        "需要重新登录、已在保活名单里被排除、或后台轮次正在处理的账号都不会发出续期请求；" +
        "结果里会逐个说明跳过原因。",
    },
    {
      key: "time",
      label: "处理时间",
      body:
        "账号会逐个串行处理，可能需要几分钟。请勿关闭窗口；完成前无法再次发起续期。",
    },
  ];
  // 其他档位为 0 时整行隐藏：写「另有 0 个账号不受影响」只会让人以为漏了什么。
  if (others > 0) {
    lines.splice(1, 0, {
      key: "others",
      label: "其他档位",
      body: `另有 ${others} 个${otherLabel}账号不受影响；需要续期时请先切到${otherLabel}。`,
    });
  }

  return {
    title: KEEPALIVE_NOW_CONFIRM_TITLE,
    scope: {
      prefix: "本轮检查",
      emphasis: `${label}的 ${total} 个账号`,
      suffix: "，仅为符合条件的账号续期。",
    },
    risk: {
      title: "旧凭据将立即失效，操作无法撤销",
      body: "续期会更新登录凭据，并轮换刷新令牌（refresh token）。",
    },
    lines,
    cancelNote: KEEPALIVE_NOW_CONFIRM_CANCEL_NOTE,
    cancelLabel: KEEPALIVE_NOW_CONFIRM_CANCEL_LABEL,
    confirmLabel: KEEPALIVE_NOW_CONFIRM_CONFIRM_LABEL,
    total,
    others,
  };
}

/** 一次性闸门：`run` 只生效一次，之后再调都成了空操作。 */
export interface OnceGate {
  /** 执行一次 `action`；重复调用被忽略。 */
  run: (action: () => void) => void;
  /** 是否已经分派过。 */
  readonly fired: boolean;
}

/**
 * 建一个「一次打开只分派一次」的闸门。
 *
 * 确认框的「开始续期」是全库凭据轮换的唯一入口：连点 / 连按回车不能分派出第二轮。
 * 闸门的生命周期 = 一次「打开 → 关闭」：调用方在每次打开时新建一个（见组件里的 `useMemo`），
 * 于是「取消 → 再打开」仍然可以正常确认一次。
 */
export function createOnceGate(): OnceGate {
  let fired = false;
  return {
    run(action: () => void): void {
      if (fired) return;
      fired = true;
      action();
    },
    get fired(): boolean {
      return fired;
    },
  };
}
