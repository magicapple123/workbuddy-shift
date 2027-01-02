/**
 * 「读取续期所有权快照」的调度器（纯逻辑：无 React、无网络、可注入时钟）。
 *
 * 为什么要单独一层：002 要求「点刷新立刻能看到真实结果」，而页面同时有 60 秒后台轮询、
 * 安全交接后的重读、OAuth 登录后的重读。原来的实现用一把 `inFlight` 布尔把并发请求直接
 * 挡掉 —— 轮询正在飞时点刷新会**什么也不发生**（用户看到按钮没反应、也不知道是不是没生效），
 * 而且成功/失败的提示、以及「哪一次响应才算数」全混在组件状态里，测不动。
 *
 * 这里把规则收敛成三条，都能在 node 环境的 Vitest 里直接跑：
 *
 * 1. **序号说话**：每次读取拿一个自增序号，只有「最后发出」的那次响应可以写界面状态
 *    （快照 / 错误），过时的响应整份丢弃 —— 一个更早发出的轮询后返回，不能把刚交接成功的
 *    结果盖回去。
 * 2. **手动刷新不被轮询挡住**：轮询进行中仍然可以发起手动刷新；反过来，手动刷新在飞时
 *    这一轮轮询直接跳过（不让轮询抢走高序号，把用户刚要的手动结果变成「过时响应」）。
 * 3. **只有手动刷新产生提示**：后台轮询与程序化重读永远静默；手动刷新重试时若被更新的
 *    请求抢先（过时），也不报「已刷新」——不能把过时响应当成手动结果。
 *
 * 本模块只读 `getRenewalOwnership` 那一路的数据（由调用方注入 `read`），**不碰任何
 * keepalive / refresh token 接口**：刷新状态永远不触发续期。
 */

import type { RenewalOwnershipSnapshot } from "@/lib/types";

import { renewalRefreshFeedback, type RenewalRefreshFeedback } from "./renewal-cluster";

/** 读一次续期所有权快照（生产传 `getRenewalOwnership`；单测传桩）。 */
export type RenewalSnapshotReader = () => Promise<RenewalOwnershipSnapshot>;

/** 一次读取的结果：`snapshot` 与 `error` 至多一个非空（过时响应两者都是空）。 */
export interface RenewalReadResult {
  snapshot: RenewalOwnershipSnapshot | null;
  /** 这次读的失败原因；成功、或这次读数已过时（被更新的请求取代）时为 `null`。 */
  error: string | null;
}

export interface RenewalReaderDeps {
  /** 真正发请求的函数。 */
  read: RenewalSnapshotReader;
  /** 应用一份新快照：**只有「最后发出」的那次读数**才会进来。 */
  apply: (next: RenewalOwnershipSnapshot, at: number) => void;
  /** 写入读取失败原因：同样只有「最后发出」的那次。 */
  fail: (message: string) => void;
  /** 手动刷新的结果提示：只有「手动 + 最后发出 + 成功」三者同时成立才会进来。 */
  notify: (feedback: RenewalRefreshFeedback) => void;
  /** 异常 → 一行中文原因（生产传 `asError`）。 */
  describeError: (error: unknown) => string;
  /**
   * 这次读**之前**界面上的状态：上一次成功的快照 + 当时是否处于读取失败。
   * 用来算「真实变化摘要」与「已恢复读取」。
   */
  baseline: () => { snapshot: RenewalOwnershipSnapshot | null; hadError: boolean };
  /** 手动刷新开关（生产传 `setManualRefreshing`），用于按钮旋转 / 禁用。 */
  onManualChange?: (refreshing: boolean) => void;
  /** 时钟（单测可注入；默认 `Date.now`）。 */
  now?: () => number;
}

export interface RenewalReader {
  /**
   * 手动刷新（入口上的「刷新状态 / 重试」）：置「刷新中…」、成功后给真实提示、
   * 失败保留错误原因；进行中再点无效（防重复）。
   */
  manual(): Promise<void>;
  /** 后台轮询：单飞、**静默**；手动刷新在飞时跳过这一轮。 */
  background(): Promise<void>;
  /**
   * 程序化重读（安全交接后 / OAuth 登录后）：静默、不置「刷新中…」，返回这次读的结果
   * 供调用方判定交接是否成功。
   */
  reload(): Promise<RenewalReadResult>;
  /** 手动刷新是否正在进行。 */
  readonly manualBusy: boolean;
}

export function createRenewalReader(deps: RenewalReaderDeps): RenewalReader {
  const clock = deps.now ?? Date.now;
  /** 请求序号：只允许「最后发出」的那次写界面状态。 */
  let seq = 0;
  /** 轮询单飞（避免一个挂住的轮询每次 tick 都再叠一个请求）。 */
  let polling = false;
  let manualBusy = false;

  async function run(ticket: number, kind: "manual" | "background" | "reload"): Promise<RenewalReadResult> {
    try {
      const next = await deps.read();
      // 过时响应：期间又发出了更新的请求 —— 整份丢弃，连错误都不写。
      if (ticket !== seq) return { snapshot: null, error: null };
      const baseline = kind === "manual" ? deps.baseline() : null;
      deps.apply(next, clock());
      if (baseline) {
        deps.notify(
          renewalRefreshFeedback(baseline.snapshot, next, {
            recoveredFromError: baseline.hadError,
          }),
        );
      }
      return { snapshot: next, error: null };
    } catch (caught) {
      const message = deps.describeError(caught);
      if (ticket === seq) deps.fail(message);
      return { snapshot: null, error: message };
    }
  }

  return {
    get manualBusy() {
      return manualBusy;
    },
    async manual() {
      if (manualBusy) return;
      manualBusy = true;
      deps.onManualChange?.(true);
      const ticket = ++seq;
      try {
        await run(ticket, "manual");
      } finally {
        manualBusy = false;
        deps.onManualChange?.(false);
      }
    },
    async background() {
      // 手动刷新在飞时跳过这一轮：否则轮询会抢走更大的序号，把用户刚要的手动结果判成
      // 过时响应（按钮转完一圈却什么都不显示）。下一轮最多 60 秒后再来。
      if (polling || manualBusy) return;
      polling = true;
      const ticket = ++seq;
      try {
        await run(ticket, "background");
      } finally {
        polling = false;
      }
    },
    async reload() {
      const ticket = ++seq;
      return run(ticket, "reload");
    },
  };
}
