import { switchAccountSummary } from "@/lib/switch-account-summary";

/**
 * 切号弹窗页脚摘要的纯逻辑（展示层专用，不改 `switch-account-summary` 的对外文案）。
 *
 * 从弹窗组件里抽出来的原因：摘要分「主句 / 次句 / 待处理提示」三档，主句独占一行，
 * 句与句之间的分工（什么时候该显示项目名、什么时候该提示先预览）必须能被断言，
 * 而弹窗本体走 Radix Portal，在无 DOM 的测试里渲染不出来。
 */

/** 随本次切换处理的项目（只需要名字，不把整份执行计划拖进展示层）。 */
export type SwitchFooterPlanItems = readonly { readonly projectName: string }[];

/** 项目随本次切换处理的摘要句：单项目直接点名，多项目列前三个。 */
export function projectPlanSummary(items: SwitchFooterPlanItems): string {
  if (items.length === 0) return "";
  if (items.length === 1) return `项目「${items[0].projectName}」随本次切换处理`;
  const names = items.slice(0, 3).map((item) => item.projectName).join("、");
  const tail = items.length > 3 ? " 等" : "";
  return `${items.length} 个项目随本次切换处理（${names}${tail}）`;
}

export interface SwitchFooterSummaryInput {
  /** 勾选要复制的会话数。 */
  copyCount: number;
  /** 勾选要同步的关联会话数。 */
  syncCount: number;
  /** 其中会覆盖目标账号完整内容的同步项数。 */
  overwriteCount: number;
  /** 已预览、可随本次切换同步的项目；空数组表示没有项目计划。 */
  planItems: SwitchFooterPlanItems;
  /** 已勾选项目但还没点「预览项目」：确认按钮被禁用，页脚必须说明原因。 */
  projectPending: boolean;
}

export interface SwitchFooterSummary {
  /** 主摘要：独占一行，数字会被强调。 */
  primary: string;
  /** 次摘要句（覆盖风险、未选择说明、项目计划下的会话数量）。 */
  details: string[];
  /** 需要用户先处理才会生效的提示。 */
  warnings: string[];
}

/**
 * 组装页脚摘要。
 *
 * 文案口径完全来自 `switchAccountSummary`（与 VS Code / IDE 弹窗同一份），这里只决定
 * 「哪句当主句、哪句退到次行」：有项目计划时项目名当主句，会话数量退到次行，避免把
 * 「项目随本次切换处理」和「将复制 N 个会话」拼成一句读不懂的话。
 */
export function switchFooterSummary({
  copyCount,
  syncCount,
  overwriteCount,
  planItems,
  projectPending,
}: SwitchFooterSummaryInput): SwitchFooterSummary {
  const { main, sub } = switchAccountSummary({ copyCount, syncCount, overwriteCount });
  const plan = projectPlanSummary(planItems);
  const details: string[] = [];
  if (plan && (copyCount > 0 || syncCount > 0)) details.push(main);
  if (sub) details.push(sub);
  const warnings = projectPending && !plan
    ? ["项目已选择，请先在「项目复制/同步」里点「预览项目」"]
    : [];
  return { primary: plan || main, details, warnings };
}
