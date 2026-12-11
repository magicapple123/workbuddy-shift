import { describe, expect, it } from "vitest";

import { createCreditLoadingHolders } from "./credit-loading-holders";

/**
 * 持有计数的语义只有三条，锁住它们就等于锁住「灯什么时候该熄」：
 * 1. 同一账号被两批非静默刷新覆盖时，先结束的那批不能熄灯；
 * 2. 最后一个持有者离开才熄灯；
 * 3. 缺省计数当作最后一个持有者（宁可多熄一次，也不能让灯留着）。
 */
describe("createCreditLoadingHolders", () => {
  it("两批重叠时，先结束的那批不熄灯，后一批结束才熄", () => {
    const holders = createCreditLoadingHolders();
    // 签到补刷与主批同时覆盖 a（两批都是非静默）。
    holders.acquire(["a"]);
    holders.acquire(["a"]);

    expect(holders.release("a")).toBe(false);
    expect(holders.release("a")).toBe(true);
  });

  it("不同账号互不影响", () => {
    const holders = createCreditLoadingHolders();
    holders.acquire(["a", "b"]);

    expect(holders.release("a")).toBe(true);
    // a 归零不该把 b 的账一起清掉。
    expect(holders.release("b")).toBe(true);
  });

  it("未知 id 的归还当作最后一个持有者（漏账时宁可多熄一次灯）", () => {
    const holders = createCreditLoadingHolders();
    // 账号在请求返回前被删掉、或上一轮已归零：不能因为「查不到计数」就把灯留在原地。
    expect(holders.release("ghost")).toBe(true);
  });

  it("归还到 0 之后计数被清掉，下一批重新从 1 开始", () => {
    const holders = createCreditLoadingHolders();
    holders.acquire(["a"]);
    expect(holders.release("a")).toBe(true);

    holders.acquire(["a"]);
    // 若上一轮的计数没被清掉，这里会拿到 2 → 返回 false，灯就熄不掉了。
    expect(holders.release("a")).toBe(true);
  });
});
