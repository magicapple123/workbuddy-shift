import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";

import type { AccountMeta } from "@/lib/types";

import { LinkedAccountGrid, accountInitial } from "./add-linked-account-grid";

/**
 * 账号网格（006 三步向导的步骤一 / 步骤二）。
 *
 * 钉住三件事：
 * 1. 双列 + 窄屏单列（`grid-cols-1 sm:grid-cols-2`）；
 * 2. 两种模式的选中语义不同：来源是整卡按钮（`aria-pressed`，单选替换），
 *    目标是卡片里的复选框（可为多选，开关由弹窗按客户端决定）；
 * 3. 卡片带账号名与档位标签（与既有下拉项「名 · 档位」等价）。
 */

function account(id: string, nickname: string): AccountMeta {
  return {
    id,
    uid: `uid-${id}`,
    email: null,
    nickname,
    enterpriseName: null,
    expiresAt: null,
    refreshExpiresAt: null,
    refreshedAt: null,
    createdAt: null,
    needsRelogin: false,
    needsReloginReason: null,
  };
}

const ACCOUNTS = [account("a", "工作账号"), account("b", "设计工作室")];

describe("账号网格布局", () => {
  it("双列，窄屏单列", () => {
    const html = renderToStaticMarkup(
      <LinkedAccountGrid accounts={ACCOUNTS} selectedIds={[]} mode="source" onPick={() => {}} />,
    );
    expect(html).toContain("grid-cols-1");
    expect(html).toContain("sm:grid-cols-2");
    expect(html).toContain('data-slot="linked-account-grid"');
  });

  it("每张卡都带账号名与档位标签", () => {
    const html = renderToStaticMarkup(
      <LinkedAccountGrid accounts={ACCOUNTS} selectedIds={[]} mode="source" onPick={() => {}} />,
    );
    expect(html).toContain("工作账号");
    expect(html).toContain("设计工作室");
    // 头像取显示名首字符。
    expect(accountInitial("工作账号")).toBe("工");
    expect(accountInitial("  设计工作室 ")).toBe("设");
    expect(accountInitial("")).toBe("?");
  });
});

describe("来源模式：整卡按钮 + aria-pressed", () => {
  it("当前来源标成按下态，其余不是", () => {
    const html = renderToStaticMarkup(
      <LinkedAccountGrid accounts={ACCOUNTS} selectedIds={["a"]} mode="source" onPick={() => {}} />,
    );
    const buttons = html.split("<button").slice(1);
    expect(buttons).toHaveLength(2);
    expect(buttons[0]).toContain('aria-pressed="true"');
    expect(buttons[1]).toContain('aria-pressed="false"');
    // 来源是单选替换，不用复选框。
    expect(html).not.toContain('role="checkbox"');
  });

  it("忙碌时卡片按钮禁用", () => {
    const html = renderToStaticMarkup(
      <LinkedAccountGrid accounts={ACCOUNTS} selectedIds={[]} mode="source" disabled onPick={() => {}} />,
    );
    expect(html.split("<button").slice(1).every((item) => item.includes('disabled=""'))).toBe(true);
  });
});

describe("目标模式：卡片内复选框", () => {
  it("勾选态来自传入的已选集合，无障碍名指明是目标选择", () => {
    const html = renderToStaticMarkup(
      <LinkedAccountGrid accounts={ACCOUNTS} selectedIds={["b"]} mode="target" onPick={() => {}} />,
    );
    expect(html).toContain('aria-label="选择目标 工作账号"');
    expect(html).toContain('aria-label="选择目标 设计工作室"');
    expect(html).toContain('aria-checked="true"');
    expect(html).toContain('aria-checked="false"');
    expect(html).toContain('data-mode="target"');
  });
});
