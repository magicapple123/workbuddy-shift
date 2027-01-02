/**
 * 积分消耗趋势图的**空态判定与文案**（纯逻辑，Node 环境可单测）。
 *
 * 背景（任务 009）：趋势图原先把「请求中 / 读取失败 / 没有明细 / 官方全零 / 本地无下降」
 * 全部压在同一个 `chartData.length === 0` 与 `chartData.some(total > 0)` 上，于是
 * 「日期有点但全为零」会画出一整套空坐标轴、虚线、零高柱和无意义图例；而「请求中」
 * 与「读取失败」又都可能落进「已加载 / 暂无消耗」的结论里，把**缺失**说成了 **0**。
 *
 * 这里把状态判定与文案从 JSX 里拆出来：
 * - 判定顺序即优先级（见 {@link deriveTrendState}），调用方只喂真实事实，不拼文案；
 * - 每种状态都有「标题 / 原因说明 / 底部状态 / 语义色 / 是否可重试 / 是否可重置筛选」；
 * - 时间文案只来自真实字段（{@link trendDateText}），一个可信字段都没有就**不显示**，
 *   绝不补「刚刚」；
 * - 数据来源文案（{@link trendSourceText}）区分官方与本地积分快照，本地**不**冒充官方。
 *
 * 七个由产品场景对应的状态 + 一个「部分账号未同步」的派生状态：
 * 1. `official-zero`：官方口径可用（complete）且范围内有点、消耗合计为 0；
 * 2. `no-detail`：有数据源但当前范围内没有任何逐日点；
 * 3. `local-no-drop`：只有本地快照，有点但连续快照间没有余额下降；
 * 4. `no-snapshot`：既无官方可用数据也没有本地快照；
 * 5. `loading`：正在取数（切窗口 / 重试），**不得**显示 0 或空态结论；
 * 6. `error`：读取失败，**不得**显示 0、**不得**标「已加载」；
 * 7. `usage`：范围内确有消耗（非零），照常画图；
 * 8. `official-partial-zero`：官方 `partial`（部分账号失败）且已同步部分为 0——
 *    这种情况**不能**写成「官方已返回明细，合计为 0 积分」（失败账号没被计入）。
 *
 * 处于 3 / 5 / 6 / 7 时官方口径不可用是「回退本地快照」，不是错误：沿用页面既有
 * 的 `isOfficialUsageAvailable` 判定，本模块不改数据来源口径。
 */

import { formatAmount, formatDate, formatDateTime } from "@/lib/format";
import type { CreditOfficialUsageStatus } from "@/lib/types";

import { normalizeUpdatedAt } from "./updated-at";

/** 趋势卡当前展示的状态（互斥，由真实数据与页面状态推导）。 */
export type TrendViewState =
  | "loading"
  | "error"
  | "usage"
  | "official-zero"
  | "official-partial-zero"
  | "no-detail"
  | "local-no-drop"
  | "no-snapshot";

/** 底部状态文字的语义色（对应 `--success` / `--danger` / `--warning` / 中性）。 */
export type TrendStatusTone = "ok" | "muted" | "danger" | "warning";

/** 推导状态所需的**真实事实**（全部来自既有 props / stats，不做任何猜测）。 */
export interface TrendStateFacts {
  /** 正在取数（切取数窗口 / 重试）：只显示读取中，不显示 0 或空态结论。 */
  loading: boolean;
  /** 页面级取数失败原因（原始文案）；非空时不得把旧数据当成「已加载」。 */
  error: string | null;
  /** 可用官方口径的状态；`null` = 没有可用官方数据（`unavailable` 或缺省）。 */
  officialStatus: CreditOfficialUsageStatus | null;
  /** 是否存在本地快照覆盖（`stats.coverageStartAt` 非空）。 */
  hasSnapshot: boolean;
  /** 当前范围内可画的逐日点数量（与图上的柱子同一份数据）。 */
  pointCount: number;
  /** 当前范围内是否有非零消耗（按逐日点判定，与图上的柱子同一份数据）。 */
  hasUsage: boolean;
}

/**
 * 由真实事实推导趋势图状态。
 *
 * 优先级（先判「还不知道」再判「知道且没有」）：
 * 1. `loading` —— 请求中即使手里还有旧数字/旧错误，也只显示读取中；
 * 2. `error` —— 读取失败不得被后面任何分支写成 0 或空态结论；
 * 3. 没有任何可用数据源（官方不可用 + 没有本地快照）→ `no-snapshot`：沿用改造前
 *    `!hasDataSource` 的判定，手里即使还剩旧逐日点也不画图、不冒充观察值；
 * 4. `usage` —— 有点且有非零消耗：照常画图（官方 / 本地都走这一支）；
 * 5. 没有点 → `no-detail`（有数据源但该范围没有任何记录，不写成 0）；
 * 6. 有点但全零：官方 `complete` → `official-zero`；官方 `partial` →
 *    `official-partial-zero`（部分失败不冒充全 0）；否则本地快照 → `local-no-drop`。
 */
export function deriveTrendState(facts: TrendStateFacts): TrendViewState {
  if (facts.loading) return "loading";
  if (facts.error !== null && facts.error.trim() !== "") return "error";
  const officialUsable =
    facts.officialStatus === "complete" || facts.officialStatus === "partial";
  if (!officialUsable && !facts.hasSnapshot) return "no-snapshot";
  if (facts.pointCount > 0 && facts.hasUsage) return "usage";
  if (facts.pointCount === 0) return "no-detail";
  if (facts.officialStatus === "complete") return "official-zero";
  if (facts.officialStatus === "partial") return "official-partial-zero";
  return facts.hasSnapshot ? "local-no-drop" : "no-snapshot";
}

/** 一种状态的展示文案与交互开关。 */
export interface TrendStateCopy {
  /** 空态标题；`usage` 态不渲染空态体（图表即内容），该字段留空。 */
  title: string;
  /** 原因 / 口径说明；空串表示该状态没有说明行。 */
  description: string;
  /** 底部左侧状态标签；`usage` 态由合计文案替代（见 {@link trendTotalText}）。 */
  statusLabel: string;
  tone: TrendStatusTone;
  /** 居中线条图标（数据为空 / 为零的状态才有：读取中与失败另有转圈与文字）。 */
  icon: boolean;
  /** 转圈（读取中）。 */
  spinner: boolean;
  /** 显示「重新加载」按钮（调用方需要提供 `onRetry`；未提供则不渲染按钮）。 */
  retry: boolean;
  /** 允许「查看所有账号」（仅在真的开着账号筛选时由调用方决定是否渲染）。 */
  allowsResetFilter: boolean;
}

/**
 * 每种状态的全部文案。
 *
 * 措辞边界（必须守住）：
 * - 「已加载」只属于 `official-zero`（官方确实返回了明细且合计可信）；
 * - 本地快照只写「暂未观察到积分消耗」/「连续快照之间未观察到余额下降」，
 *   **不得**写成官方零消耗；
 * - `official-partial-zero` 不写「合计为 0」，因为失败账号没有计入；
 * - `error` / `loading` 不出现任何 `0` 或「暂无消耗」的结论。
 */
export const TREND_STATE_COPY: Record<TrendViewState, TrendStateCopy> = {
  loading: {
    title: "正在读取积分用量…",
    description: "",
    statusLabel: "读取中",
    tone: "muted",
    icon: false,
    spinner: true,
    retry: false,
    allowsResetFilter: false,
  },
  error: {
    title: "暂时无法读取积分用量",
    description: "请检查网络连接后重试。",
    statusLabel: "读取失败",
    tone: "danger",
    icon: false,
    spinner: false,
    retry: true,
    allowsResetFilter: false,
  },
  /** 「有消耗」态由图表承载，以下文案字段不会被渲染（`tone` 用于底部合计）。 */
  usage: {
    title: "",
    description: "",
    statusLabel: "",
    tone: "ok",
    icon: false,
    spinner: false,
    retry: false,
    allowsResetFilter: false,
  },
  "official-zero": {
    title: "当前范围暂无积分消耗",
    description: "官方已返回明细，所选范围内的消耗合计为 0 积分。",
    statusLabel: "已加载",
    tone: "ok",
    icon: true,
    spinner: false,
    retry: false,
    allowsResetFilter: true,
  },
  "official-partial-zero": {
    title: "部分账号的用量尚未同步",
    description: "已同步的账号在当前范围内没有积分消耗；失败账号未计入，不能当作全部账号的合计。",
    statusLabel: "部分未同步",
    tone: "warning",
    icon: true,
    spinner: false,
    retry: false,
    allowsResetFilter: true,
  },
  "no-detail": {
    title: "暂无可用明细",
    description: "当前筛选范围内没有可展示的用量记录。",
    statusLabel: "暂无明细",
    tone: "muted",
    icon: true,
    spinner: false,
    retry: false,
    allowsResetFilter: true,
  },
  "local-no-drop": {
    title: "暂未观察到积分消耗",
    description: "已采集本地快照，连续快照之间未观察到余额下降。",
    statusLabel: "已采集快照",
    tone: "ok",
    icon: true,
    spinner: false,
    retry: false,
    allowsResetFilter: true,
  },
  "no-snapshot": {
    title: "尚无积分快照",
    description: "首次成功采集后，将从该时刻开始统计。",
    statusLabel: "等待首次采集",
    tone: "muted",
    icon: true,
    spinner: false,
    retry: false,
    allowsResetFilter: false,
  },
};

/** 数据来源名称（原型与需求指定的两个固定词，不允许改写）。 */
export const OFFICIAL_SOURCE_LABEL = "WorkBuddy 官方请求用量";
export const LOCAL_SOURCE_LABEL = "本地积分快照";

/** 本地口径的既有解释（原先是趋势卡的常驻副标题，现在收进 `title` 提示与折叠说明）。 */
export const LOCAL_CALIBER_NOTE =
  "只统计连续快照中余额下降的正差值；官方用量暂不可用时保留此口径。";

/** 来源说明行需要的真实字段。 */
export interface TrendSourceInfo {
  /** true = 当前口径来自官方（可用），false = 本地积分快照。 */
  official: boolean;
  /** 官方窗口起止（`official.rangeStart` / `rangeEnd`）。 */
  rangeStart?: string | null;
  rangeEnd?: string | null;
  /** 本地快照覆盖起止（毫秒时间戳）。 */
  coverageStartAt?: number | null;
  coverageEndAt?: number | null;
}

/**
 * 卡片副标题：`<数据来源> · <日期范围>`。
 *
 * 官方缺 rangeStart/rangeEnd（账本没有该字段）时只写来源名；本地没有任何快照时
 * 也只写来源名——**不**用投影时间伪造一个范围。
 */
export function trendSourceText(info: TrendSourceInfo): string {
  if (info.official) {
    const start = (info.rangeStart ?? "").trim();
    const end = (info.rangeEnd ?? "").trim();
    return start && end ? `${OFFICIAL_SOURCE_LABEL} · ${start} 至 ${end}` : OFFICIAL_SOURCE_LABEL;
  }
  const start = normalizeUpdatedAt(info.coverageStartAt);
  const end = normalizeUpdatedAt(info.coverageEndAt) ?? start;
  if (start === null || end === null) return LOCAL_SOURCE_LABEL;
  return `${LOCAL_SOURCE_LABEL} · ${formatDate(start)} 至 ${formatDate(end)}`;
}

/** 卡片标题：官方口径与本地回退口径分开表述，口径本身不变。 */
export function trendTitle(official: boolean): string {
  return official ? "官方积分消耗" : "本地观察积分消耗";
}

/** 「有消耗」态底部左侧的合计文案（与既有实现逐字一致）。 */
export function trendTotalText(total: number): string {
  return `当前口径合计 ${formatAmount(total)} 积分`;
}

/** 底部日期文案的来源字段（全部是真实字段，缺省即不显示）。 */
export interface TrendDateSources {
  /** 当前口径是否来自官方：决定写「数据更新于」还是「数据覆盖至」。 */
  official: boolean;
  /** 页面唯一权威时间（`resolvePageUpdatedAt` 的结果，可能为 `null`）。 */
  updatedAt?: number | null;
  /** 官方响应自带的采集时刻（`official.collectedAt`）。 */
  officialCollectedAt?: number | null;
  /** 统计投影时刻（`stats.generatedAt`），纯本地口径的兜底。 */
  generatedAt?: number | null;
  /** 本地快照覆盖终点（`coverage.endAt` / `stats.coverageEndAt`）。 */
  coverageEndAt?: number | null;
}

/**
 * 底部右侧的日期文案。
 *
 * - `loading` / `error` / `no-snapshot` 一律不显示：这三个状态下没有任何「已成功拿到」
 *   的时间可以拿出来说，写了就是伪造；
 * - 官方口径：`数据更新于 <MM/DD HH:mm>`，依次取权威时间 → 官方采集时刻 → 投影时刻
 *   （与改造前的回退链一致，三个字段都是真实数据）；
 * - 本地口径：`数据覆盖至 <YYYY/MM/DD>`，取快照覆盖终点 → 投影时刻。
 *
 * 非法值（`NaN` / `<= 0` 等）由 `normalizeUpdatedAt` 当缺失处理；一个合法字段都没有
 * 时返回 `null`，调用方不渲染该节点。
 */
export function trendDateText(state: TrendViewState, sources: TrendDateSources): string | null {
  if (state === "loading" || state === "error" || state === "no-snapshot") return null;
  if (sources.official) {
    const ts =
      normalizeUpdatedAt(sources.updatedAt) ??
      normalizeUpdatedAt(sources.officialCollectedAt) ??
      normalizeUpdatedAt(sources.generatedAt);
    return ts === null ? null : `数据更新于 ${formatDateTime(ts)}`;
  }
  const ts = normalizeUpdatedAt(sources.coverageEndAt) ?? normalizeUpdatedAt(sources.generatedAt);
  return ts === null ? null : `数据覆盖至 ${formatDate(ts)}`;
}
