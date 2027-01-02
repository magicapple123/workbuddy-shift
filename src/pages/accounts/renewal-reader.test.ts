import { describe, expect, it, vi } from "vitest";

import type {
  RenewalAccountOwnership,
  RenewalOwner,
  RenewalOwnershipSnapshot,
} from "@/lib/types";

import { RENEWAL_REFRESH_UNCHANGED_TEXT, type RenewalRefreshFeedback } from "./renewal-cluster";
import { createRenewalReader } from "./renewal-reader";

/**
 * 002｜读取续期状态的调度器（并发、过时响应、手动 / 后台的区分）。
 *
 * 这几条是「点刷新看起来没反应」与「后台轮询冒出手动成功提示」两类缺陷的根因，必须在
 * 纯逻辑层钉住（弹窗 / 按钮的交互在 node 环境里跑不了，但调度规则可以）：
 * 1. 轮询在飞时**手动刷新照样能发出**，且最后一次发出的响应生效；
 * 2. 过时的响应（被更新的请求取代）整份丢弃：不写快照、不写错误、不产生提示；
 * 3. 只有「手动 + 最后发出 + 成功」才产生提示；后台轮询与程序化重读永远静默；
 * 4. 手动刷新失败保留错误原因、不报成功；连点只发一次请求。
 */
const DEFAULTS: RenewalOwnershipSnapshot["defaults"] = {
  role: "primary",
  readonlyBlocksRefresh: true,
  readonlyBlocksCredentialWrites: true,
  unknownOwnerBlocksRefresh: true,
  manualBypass: false,
};

function entry(id: string, owner: RenewalOwner, allowed: boolean): RenewalAccountOwnership {
  return {
    accountId: id,
    owner,
    generation: 1,
    allowed,
    reason: allowed ? null : "owner_unknown",
    recovery: allowed ? null : "请重新登录。",
    updatedAt: null,
    updatedBy: null,
    rtJtiPrefix: null,
  };
}

function snapshot(accounts: RenewalAccountOwnership[]): RenewalOwnershipSnapshot {
  return { role: "primary", roleSource: "file", accounts, inflightCount: 0, defaults: DEFAULTS };
}

/** 一个可以手动 resolve / reject 的请求（用来构造「乱序返回」的并发现场）。 */
function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (reason: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

interface Harness {
  reader: ReturnType<typeof createRenewalReader>;
  applied: RenewalOwnershipSnapshot[];
  failures: string[];
  notes: RenewalRefreshFeedback[];
  manualChanges: boolean[];
  read: ReturnType<typeof vi.fn>;
  state: { snapshot: RenewalOwnershipSnapshot | null; error: string | null };
}

function harness(pending: Array<Promise<RenewalOwnershipSnapshot>>): Harness {
  const queue = [...pending];
  const read = vi.fn(() => queue.shift() ?? Promise.reject(new Error("测试没有排更多的请求")));
  const applied: RenewalOwnershipSnapshot[] = [];
  const failures: string[] = [];
  const notes: RenewalRefreshFeedback[] = [];
  const manualChanges: boolean[] = [];
  const state: { snapshot: RenewalOwnershipSnapshot | null; error: string | null } = {
    snapshot: null,
    error: null,
  };
  const reader = createRenewalReader({
    read,
    apply: (next) => {
      applied.push(next);
      state.snapshot = next;
      state.error = null;
    },
    fail: (message) => {
      failures.push(message);
      state.error = message;
    },
    notify: (feedback) => notes.push(feedback),
    describeError: (error) => (error instanceof Error ? error.message : String(error)),
    baseline: () => ({ snapshot: state.snapshot, hadError: state.error !== null }),
    onManualChange: (refreshing) => manualChanges.push(refreshing),
    now: () => 1_700_000_000_000,
  });
  return { reader, applied, failures, notes, manualChanges, read, state };
}

describe("手动刷新：成功才给提示，失败保留原因", () => {
  it("状态没变 → 「已刷新，状态无变化」；按钮先转起来再停下", async () => {
    const same = snapshot([entry("a", "shift", true)]);
    const first = deferred<RenewalOwnershipSnapshot>();
    const second = deferred<RenewalOwnershipSnapshot>();
    const h = harness([first.promise, second.promise]);

    // 先有一次成功的（后台）读取作为基准。
    const polling = h.reader.background();
    first.resolve(same);
    await polling;
    expect(h.notes).toEqual([]); // 后台轮询静默

    const refresh = h.reader.manual();
    expect(h.manualChanges).toEqual([true]);
    second.resolve(snapshot([entry("a", "shift", true)]));
    await refresh;

    expect(h.notes).toEqual([{ text: RENEWAL_REFRESH_UNCHANGED_TEXT, changed: false }]);
    expect(h.manualChanges).toEqual([true, false]);
  });

  it("有真实变化 → 摘要报出前后值（待确认 1 → 0）", async () => {
    const before = deferred<RenewalOwnershipSnapshot>();
    const after = deferred<RenewalOwnershipSnapshot>();
    const h = harness([before.promise, after.promise]);

    const first = h.reader.manual();
    before.resolve(snapshot([entry("a", "unknown", false)]));
    await first;
    expect(h.notes[0]).toEqual({ text: RENEWAL_REFRESH_UNCHANGED_TEXT, changed: false });

    const second = h.reader.manual();
    after.resolve(snapshot([entry("a", "shift", true)]));
    await second;
    expect(h.notes[1]?.changed).toBe(true);
    expect(h.notes[1]?.text).toContain("待确认 1 → 0");
  });

  it("刷新失败：保留错误原因、不显示成功、按钮停止旋转", async () => {
    const failing = deferred<RenewalOwnershipSnapshot>();
    const h = harness([failing.promise]);

    const refresh = h.reader.manual();
    failing.reject(new Error("读取超时"));
    await refresh;

    expect(h.failures).toEqual(["读取超时"]);
    expect(h.state.error).toBe("读取超时");
    expect(h.notes).toEqual([]);
    expect(h.applied).toEqual([]);
    expect(h.manualChanges).toEqual([true, false]);
  });

  it("连点刷新只发一次请求（进行中再点无效）", async () => {
    const pending = deferred<RenewalOwnershipSnapshot>();
    const h = harness([pending.promise]);

    const first = h.reader.manual();
    const second = h.reader.manual();
    expect(h.read).toHaveBeenCalledTimes(1);

    pending.resolve(snapshot([]));
    await Promise.all([first, second]);
    expect(h.read).toHaveBeenCalledTimes(1);
    expect(h.notes).toHaveLength(1);
  });
});

describe("后台轮询：静默，且不抢手动刷新的结果", () => {
  it("后台轮询成功不产生任何提示（只有手动刷新才有「已刷新」）", async () => {
    const pending = deferred<RenewalOwnershipSnapshot>();
    const h = harness([pending.promise]);

    const poll = h.reader.background();
    pending.resolve(snapshot([entry("a", "shift", true)]));
    await poll;

    expect(h.applied).toHaveLength(1);
    expect(h.notes).toEqual([]);
    expect(h.manualChanges).toEqual([]); // 后台轮询不置「刷新中」
  });

  it("后台轮询失败也只写错误，不报成功", async () => {
    const pending = deferred<RenewalOwnershipSnapshot>();
    const h = harness([pending.promise]);

    const poll = h.reader.background();
    pending.reject(new Error("网络不可达"));
    await poll;

    expect(h.failures).toEqual(["网络不可达"]);
    expect(h.notes).toEqual([]);
  });

  it("手动刷新在进行时，这一轮轮询直接跳过（不抢序号、不发请求）", async () => {
    const manual = deferred<RenewalOwnershipSnapshot>();
    const h = harness([manual.promise]);

    const refreshing = h.reader.manual();
    await h.reader.background();
    expect(h.read).toHaveBeenCalledTimes(1);

    manual.resolve(snapshot([]));
    await refreshing;
    expect(h.notes).toHaveLength(1);
  });
});

describe("并发与过时响应", () => {
  it("轮询在飞时仍能发起手动刷新：两个请求都发出，最后一次发出的响应生效", async () => {
    const poll = deferred<RenewalOwnershipSnapshot>();
    const manual = deferred<RenewalOwnershipSnapshot>();
    const h = harness([poll.promise, manual.promise]);

    const polling = h.reader.background();
    // 后台轮询还没回来，用户点了刷新 —— 必须能发出（旧实现的 inFlight 会让它静默失效）。
    const refreshing = h.reader.manual();
    expect(h.read).toHaveBeenCalledTimes(2);

    const manualSnapshot = snapshot([entry("a", "shift", true)]);
    manual.resolve(manualSnapshot);
    await refreshing;

    // 更早发出的轮询后返回：整份丢弃，既不覆盖刚拿到的快照，也不产生提示。
    poll.resolve(snapshot([entry("a", "unknown", false)]));
    await polling;

    expect(h.applied).toEqual([manualSnapshot]);
    expect(h.state.snapshot).toBe(manualSnapshot);
    expect(h.notes).toHaveLength(1); // 只有手动那一次
    expect(h.notes[0]?.text).toBe(RENEWAL_REFRESH_UNCHANGED_TEXT);
  });

  it("手动刷新的响应被更新的请求取代（程序化重读抢先）→ 过时响应不产生「已刷新」", async () => {
    const manual = deferred<RenewalOwnershipSnapshot>();
    const reload = deferred<RenewalOwnershipSnapshot>();
    const h = harness([manual.promise, reload.promise]);

    const refreshing = h.reader.manual();
    // 期间发生了一次程序化重读（例如 OAuth 登录成功）→ 它才是最后一次发出的请求。
    const reloading = h.reader.reload();

    const fresh = snapshot([entry("a", "shift", true)]);
    reload.resolve(fresh);
    const result = await reloading;
    expect(result.snapshot).toBe(fresh);

    manual.resolve(snapshot([entry("a", "unknown", false)]));
    await refreshing;

    expect(h.applied).toEqual([fresh]); // 过时的那份没有写进来
    expect(h.notes).toEqual([]); // 也不能把过时响应当成手动结果报成功
  });

  it("两次读乱序返回：只认最后发出的那一次（旧结果不覆盖新结果）", async () => {
    const older = deferred<RenewalOwnershipSnapshot>();
    const newer = deferred<RenewalOwnershipSnapshot>();
    const h = harness([older.promise, newer.promise]);

    const first = h.reader.reload();
    const second = h.reader.reload();

    const newerSnapshot = snapshot([entry("a", "shift", true)]);
    newer.resolve(newerSnapshot);
    await second;
    older.resolve(snapshot([entry("a", "revoked", false)]));
    await first;

    expect(h.applied).toEqual([newerSnapshot]);
    expect(h.failures).toEqual([]);
  });
});

describe("程序化重读（交接 / 登录后）", () => {
  it("静默：不置刷新中、不产生提示，但返回读到的快照供调用方判定", async () => {
    const pending = deferred<RenewalOwnershipSnapshot>();
    const h = harness([pending.promise]);

    const result = h.reader.reload();
    pending.resolve(snapshot([entry("a", "shift", true)]));
    const read = await result;

    expect(read.snapshot?.accounts[0]?.owner).toBe("shift");
    expect(read.error).toBeNull();
    expect(h.notes).toEqual([]);
    expect(h.manualChanges).toEqual([]);
  });

  it("失败时把原因回给调用方（交接判定要用），并写进错误态", async () => {
    const pending = deferred<RenewalOwnershipSnapshot>();
    const h = harness([pending.promise]);

    const result = h.reader.reload();
    pending.reject(new Error("所有权状态文件不可读"));
    const read = await result;

    expect(read.snapshot).toBeNull();
    expect(read.error).toBe("所有权状态文件不可读");
    expect(h.failures).toEqual(["所有权状态文件不可读"]);
  });
});
