import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

import type { AccountMeta } from "@/lib/types";

import { EMPTY_KEEPALIVE_NOW_STATE, runKeepaliveNowAttempt } from "../keepalive-now-result";
import {
  createOnceGate,
  KEEPALIVE_NOW_CONFIRM_TITLE,
  keepaliveNowConfirmModel,
} from "./keepalive-now-confirm-model";
import { KeepaliveNowConfirmDetails } from "./keepalive-now-confirm";

/**
 * 010｜批量续期确认框。
 *
 * 这个确认框守的是「整库 refresh token 集体轮换」的唯一一次人工拦截，所以这里钉住的
 * 全是**用户看到的那几句话**与**零副作用**：
 * - 蓝字说的是本轮**检查范围**（档位 + 账号数），不能说成成功数；
 * - 橙色区域必须同时交代凭据更新、refresh token 轮换、旧凭据立即失效、不可撤销；
 * - 其他档位为 0 时整行隐藏；
 * - 取消 / 关闭不发请求（只有 `confirmed: true` 才可能发，见 keepalive-now-result）；
 * - 一次打开只分派一次。
 */
function account(id: string, variant: "cn" | "ai"): AccountMeta {
  return {
    id,
    uid: `uid-${id}`,
    email: null,
    nickname: id,
    enterpriseName: null,
    expiresAt: null,
    refreshExpiresAt: null,
    refreshedAt: null,
    createdAt: null,
    needsRelogin: false,
    needsReloginReason: null,
    variant,
  } as AccountMeta;
}

const buckets = (cn: number, ai: number): AccountMeta[] => [
  ...Array.from({ length: cn }, (_, index) => account(`cn-${index + 1}`, "cn")),
  ...Array.from({ length: ai }, (_, index) => account(`ai-${index + 1}`, "ai")),
];

function renderDetails(cn: number, ai: number, variant: "cn" | "ai" = "cn"): string {
  const model = keepaliveNowConfirmModel(buckets(cn, ai), variant);
  return renderToStaticMarkup(createElement(KeepaliveNowConfirmDetails, { model }));
}

describe("keepaliveNowConfirmModel：标题与范围", () => {
  it("标题固定为「确认批量续期？」", () => {
    const model = keepaliveNowConfirmModel(buckets(3, 1), "cn");
    expect(model.title).toBe("确认批量续期？");
    expect(KEEPALIVE_NOW_CONFIRM_TITLE).toBe("确认批量续期？");
  });

  it("蓝字强调本档位名称与账号数，说的是「本轮检查」而不是「都会续期」", () => {
    const model = keepaliveNowConfirmModel(buckets(2, 5), "ai");
    expect(model.scope.emphasis).toBe("国际版的 5 个账号");
    expect(model.scope.prefix).toBe("本轮检查");
    // 只承诺「符合条件的账号」才续期 —— 不能把范围数说成成功数。
    expect(model.scope.suffix).toContain("仅为符合条件的账号续期");
    expect(model.total).toBe(5);
  });

  it("橙色风险区写全四件事：凭据更新、刷新令牌轮换、旧凭据立即失效、不可撤销", () => {
    const model = keepaliveNowConfirmModel(buckets(1, 0), "cn");
    expect(model.risk.title).toContain("旧凭据将立即失效");
    expect(model.risk.title).toContain("无法撤销");
    expect(model.risk.body).toContain("更新登录凭据");
    expect(model.risk.body).toContain("轮换刷新令牌");
    expect(model.risk.body).toContain("refresh token");
  });
});

describe("keepaliveNowConfirmModel：分行说明", () => {
  it("三行的顺序固定：自动跳过 → 其他档位 → 处理时间", () => {
    const model = keepaliveNowConfirmModel(buckets(2, 1), "cn");
    expect(model.lines.map((line) => line.key)).toEqual(["skip", "others", "time"]);
    expect(model.lines.map((line) => line.label)).toEqual(["自动跳过", "其他档位", "处理时间"]);
  });

  it("自动跳过：需重登 / 被排除 / 后台处理中都不发请求，并说明结果会写原因", () => {
    const model = keepaliveNowConfirmModel(buckets(1, 0), "cn");
    const skip = model.lines.find((line) => line.key === "skip");
    expect(skip?.body).toContain("需要重新登录");
    expect(skip?.body).toContain("排除");
    expect(skip?.body).toContain("后台");
    expect(skip?.body).toContain("不会发出续期请求");
    expect(skip?.body).toContain("跳过原因");
  });

  it("处理时间：逐个串行、可能几分钟、请勿关窗、完成前不能再次发起", () => {
    const model = keepaliveNowConfirmModel(buckets(1, 0), "cn");
    const time = model.lines.find((line) => line.key === "time");
    expect(time?.body).toContain("逐个串行");
    expect(time?.body).toContain("几分钟");
    expect(time?.body).toContain("请勿关闭窗口");
    expect(time?.body).toContain("无法再次发起");
  });

  it("其他档位有账号：给数量 + 不受影响 + 需要时切档（另一档位名）", () => {
    const model = keepaliveNowConfirmModel(buckets(2, 3), "cn");
    const others = model.lines.find((line) => line.key === "others");
    expect(model.others).toBe(3);
    expect(others?.body).toContain("3 个国际版账号");
    expect(others?.body).toContain("不受影响");
    expect(others?.body).toContain("切到国际版");

    const fromAi = keepaliveNowConfirmModel(buckets(2, 3), "ai");
    expect(fromAi.lines.find((line) => line.key === "others")?.body).toContain("2 个国内版账号");
  });

  it("其他档位为 0：整行不出现（不写「另有 0 个账号不受影响」）", () => {
    const model = keepaliveNowConfirmModel(buckets(3, 0), "cn");
    expect(model.others).toBe(0);
    expect(model.lines.map((line) => line.key)).toEqual(["skip", "time"]);
    expect(renderDetails(3, 0)).not.toContain("其他档位");
  });

  it("取消说明靠左下角的语义固定写明零副作用", () => {
    const model = keepaliveNowConfirmModel(buckets(1, 0), "cn");
    expect(model.cancelNote).toBe("取消不会发送请求或改动账号。");
    expect(model.cancelLabel).toBe("取消");
    expect(model.confirmLabel).toBe("开始续期");
  });
});

describe("KeepaliveNowConfirmDetails：静态渲染", () => {
  it("蓝字范围用主色 span 包住；风险区用 warning 语义 token；三行说明都在", () => {
    const html = renderDetails(12, 1);
    expect(html).toContain("本轮检查");
    expect(html).toContain("国内版的 12 个账号");
    expect(html).toContain('class="font-semibold text-primary"');
    expect(html).toContain("border-warning-border");
    expect(html).toContain("bg-warning-soft");
    expect(html).toContain("旧凭据将立即失效，操作无法撤销");
    expect(html).toContain("自动跳过");
    expect(html).toContain("其他档位");
    expect(html).toContain("处理时间");
    // 不把范围数说成成功数：渲染结果里不出现「都会续期 / 全部续期」这类许诺。
    expect(html).not.toContain("都会续期");
  });

  it("其他档位为 0 时渲染结果里没有「其他档位」这一行", () => {
    const html = renderDetails(4, 0);
    expect(html).toContain("国内版的 4 个账号");
    expect(html).not.toContain("其他档位");
    expect(html).toContain("自动跳过");
    expect(html).toContain("处理时间");
  });
});

describe("一次打开只分派一次（绿灯前的一次性闸门）", () => {
  it("连点两次「开始续期」只分派一次", () => {
    const dispatch = vi.fn();
    const gate = createOnceGate();
    gate.run(dispatch);
    gate.run(dispatch);
    gate.run(dispatch);
    expect(dispatch).toHaveBeenCalledTimes(1);
    expect(gate.fired).toBe(true);
  });

  it("重新打开确认框是一个新闸门：可以再确认一次", () => {
    const dispatch = vi.fn();
    const first = createOnceGate();
    first.run(dispatch);
    first.run(dispatch);
    const second = createOnceGate();
    second.run(dispatch);
    expect(dispatch).toHaveBeenCalledTimes(2);
    expect(second.fired).toBe(true);
  });

  it("取消（从未确认）走不到请求入口：confirmed 恒为 false 时一个请求都不发", async () => {
    const runner = vi.fn();
    await runKeepaliveNowAttempt({
      state: EMPTY_KEEPALIVE_NOW_STATE,
      // 确认框被取消 / 关闭 = 用户没点「开始续期」→ 控制器不会以 confirmed=true 调请求入口。
      confirmed: false,
      runner: runner as unknown as () => Promise<never>,
      publish: vi.fn(),
    });
    expect(runner).not.toHaveBeenCalled();
  });

  it("确认只分派一次：闸门放行的第一次之后，第二次点击不再触发 confirm", () => {
    // 这里的 confirm 就是 controller.confirm（唯一会发请求的动作）的替身。
    const confirm = vi.fn();
    const gate = createOnceGate();
    const onClick = () => gate.run(confirm);
    onClick();
    onClick();
    expect(confirm).toHaveBeenCalledTimes(1);
  });
});
