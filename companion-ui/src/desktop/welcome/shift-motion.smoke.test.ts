/**
 * Shift 键仔时间轴（任务 004）的纯函数测试。
 *
 * 断言的是「哪一秒画面必须已经到哪儿」：关键帧可重复、数值全部有限，脚掌在
 * 支撑期钉住不滑、整段只向前不回滑，7s 时角色消失而悬浮栏完全显示。
 */
import { describe, expect, it } from 'vitest';
import {
  buildWelcomeFrame,
  createWelcomeLayout,
  footPose,
  isWelcomeLayoutUsable,
  RAIL_REVEAL_START,
  STEP_TIMES,
  travel,
  WELCOME_DURATION,
  type WelcomeLayout,
} from './shift-motion.js';

/** 真实悬浮栏窗口里的空栏：368×600 的窗口，栏在 right:33px / top:24px，宽 64、高 100。 */
const EMPTY_RAIL = {x: 271, y: 24, width: 64, height: 100};
const LAYOUT: WelcomeLayout = createWelcomeLayout(368, 600, EMPTY_RAIL);
const frame = (t: number) => buildWelcomeFrame(t, LAYOUT);

function expectFiniteNumbers(value: unknown): void {
  if (typeof value === 'number') {
    expect(Number.isFinite(value)).toBe(true);
    return;
  }
  if (Array.isArray(value)) {
    for (const item of value) expectFiniteNumbers(item);
    return;
  }
  if (value && typeof value === 'object') {
    for (const item of Object.values(value)) expectFiniteNumbers(item);
  }
}

describe('按真实窗口比例摆放', () => {
  it('键座左缘与底对齐悬浮栏，角色整只留在窗内', () => {
    expect(isWelcomeLayoutUsable(LAYOUT)).toBe(true);
    expect(LAYOUT.scale).toBeGreaterThan(.5);
    expect(LAYOUT.scale).toBeLessThanOrEqual(1);
    // 设计坐标的键座左缘（332）与底（180）分别落在实测悬浮栏的左边与底边。
    expect(LAYOUT.originX + 332 * LAYOUT.scale).toBeCloseTo(EMPTY_RAIL.x, 6);
    expect(LAYOUT.originY + 180 * LAYOUT.scale).toBeCloseTo(EMPTY_RAIL.y + EMPTY_RAIL.height, 6);
    // 起步时最左（48-31=17）留出边距；停稳后键的右缘（292+30=322）停在栏左侧。
    expect(LAYOUT.originX + 17 * LAYOUT.scale).toBeGreaterThanOrEqual(5.999);
    expect(LAYOUT.originX + 322 * LAYOUT.scale).toBeLessThan(EMPTY_RAIL.x);
  });

  it('悬浮栏随会话变高时缩放不变、地面跟着底边下移', () => {
    const tall = createWelcomeLayout(368, 600, {x: 271, y: 24, width: 64, height: 400});
    expect(tall.scale).toBeCloseTo(LAYOUT.scale, 6);
    expect(tall.originY + 180 * tall.scale).toBeCloseTo(424, 6);
  });

  it('引线落在实测悬浮栏的底部正中，描边与该矩形同形', () => {
    const {thread} = frame(0);
    expect(thread.path).toBe('M237.35 102.97 C248.29 102.97 259.23 124 303 124');
    expect(thread.capsulePath).toBe('M303 124 A32 32 0 0 1 271 92 V56 A32 32 0 0 1 335 56 V92 A32 32 0 0 1 303 124 Z');
  });

  it('没有空间时判为不可用', () => {
    expect(isWelcomeLayoutUsable(createWelcomeLayout(0, 0, EMPTY_RAIL))).toBe(false);
    expect(isWelcomeLayoutUsable(createWelcomeLayout(368, 600, {x: 271, y: 24, width: 0, height: 100}))).toBe(false);
    expect(isWelcomeLayoutUsable(createWelcomeLayout(368, 600, {x: 0, y: 24, width: 64, height: 100}))).toBe(false);
  });
});

describe('时间轴关键帧', () => {
  it('0、0.4、0.85、2.11、3.96、4.56、5.05、5.98、7 秒的整帧可重复且全部是有限数', () => {
    for (const t of [0, .4, .85, 2.11, 3.96, 4.56, 5.05, 5.98, 7]) {
      const first = frame(t);
      expect(frame(t)).toEqual(first);
      expectFiniteNumbers(first);
    }
  });

  it('0–0.85s：看向右侧目标、眨眼、重心后移，还没迈步', () => {
    const start = frame(0);
    expect(start.body.x).toBeCloseTo(48, 6);
    expect(start.walk).toBe(0);
    expect(start.arrow.lit).toBe(false);
    expect(start.thread.opacity).toBe(0);
    expect(start.rail.opacity).toBe(0);
    expect(start.character.opacity).toBe(1);

    const glance = frame(.4);
    expect(glance.body.x).toBeLessThan(start.body.x);
    expect(glance.eyes.x).toBeGreaterThan(3);
    expect(glance.eyes.blink).toBeLessThan(.95);
    expect(glance.eyes.blink).toBeGreaterThan(.4);
    expect(travel(.4)).toBeCloseTo(48, 6);
  });

  it('0.85s：迈出第一步，12 步时刻表开始推进', () => {
    expect(STEP_TIMES).toHaveLength(12);
    expect(travel(.8)).toBeCloseTo(48, 6);
    expect(travel(.85)).toBeGreaterThan(48);
    expect(travel(.85)).toBeLessThan(49);
    const f = frame(.85);
    expect(f.walk).toBeGreaterThan(0);
    expect(f.walk).toBeLessThan(.2);
  });

  it('2.11s：全速行走，支撑脚不滑、摆动脚离地、位移在相邻落点之间', () => {
    const f = frame(2.11);
    expect(f.walk).toBe(1);
    expect(travel(2.11)).toBeGreaterThan(131);
    expect(travel(2.11)).toBeLessThan(157);
    // 左脚在 2.00–2.24 的支撑期里钉在落点上
    expect(f.feet[0].y).toBeCloseTo(169, 6);
    expect(footPose(2, 0).x).toBeCloseTo(footPose(2.24, 0).x, 6);
    // 右脚正在摆动：离地，且随相位向前
    expect(f.feet[1].y).toBeLessThan(169);
    expect(footPose(2.2, 1).x).toBeGreaterThan(footPose(2.05, 1).x);
  });

  it('3.96s：停在键上，行走强度归零，箭头还没亮', () => {
    expect(travel(3.96)).toBeCloseTo(292, 6);
    const f = frame(3.96);
    expect(f.walk).toBeLessThan(.01);
    expect(f.body.x).toBeGreaterThan(292);
    expect(f.body.x).toBeLessThan(296);
    expect(f.arrow.lit).toBe(false);
    expect(Math.abs(f.cap.shift)).toBeLessThan(.01);
    expect(f.feet[0].x).toBeCloseTo(283, 6);
    expect(f.feet[1].x).toBeCloseTo(300, 6);
  });

  it('4.56s：按下键帽，Shift 箭头点亮，蓝色射线出现', () => {
    const f = frame(4.56);
    expect(f.arrow.lit).toBe(true);
    expect(f.cap.shift).toBeGreaterThan(6);
    expect(f.body.y).toBeGreaterThan(139);
    expect(f.shadow.rx).toBeGreaterThan(30);
    expect(f.rays.opacity).toBeGreaterThan(0);
    expect(f.rays.length).toBeGreaterThan(0);
    expect(f.rail.opacity).toBe(0);
  });

  it('5.05s：开始收束，引线从键座牵出，悬浮栏描边还没开始', () => {
    const f = frame(5.05);
    expect(f.cap.shift).toBeGreaterThan(.3);
    expect(f.cap.shift).toBeLessThan(1);
    expect(f.character.scaleX).toBeLessThan(1);
    expect(f.character.scaleX).toBeGreaterThan(.8);
    expect(f.character.visible).toBe(true);
    expect(f.thread.feed).toBeGreaterThan(0);
    expect(f.thread.progress).toBe(0);
    expect(f.thread.capsuleOpacity).toBe(0);
    expect(f.rail.opacity).toBe(0);
  });

  it('5.98s：角色消失，蓝线接着描出悬浮栏，真实悬浮栏还没出现', () => {
    const f = frame(5.98);
    expect(f.character.opacity).toBe(0);
    expect(f.character.visible).toBe(false);
    expect(f.thread.feed).toBeCloseTo(1, 6);
    expect(f.thread.opacity).toBeLessThan(.1);
    expect(f.thread.progress).toBeGreaterThan(.4);
    expect(f.thread.progress).toBeLessThan(.5);
    expect(f.thread.capsuleOpacity).toBe(1);
    expect(f.rail.opacity).toBe(0);
  });

  it('交还时刻：悬浮栏从 RAIL_REVEAL_START 起淡入', () => {
    expect(RAIL_REVEAL_START).toBeGreaterThan(6.5);
    expect(frame(RAIL_REVEAL_START - .01).rail.opacity).toBe(0);
    expect(frame(6.8).rail.opacity).toBeGreaterThan(.5);
    expect(frame(6.8).rail.opacity).toBeLessThan(1);
  });

  it('7s：角色消失，悬浮栏完全显示，描边与引线退场', () => {
    const f = frame(WELCOME_DURATION);
    expect(f.t).toBe(7);
    expect(f.character.opacity).toBe(0);
    expect(f.character.visible).toBe(false);
    expect(f.rail.opacity).toBe(1);
    expect(f.thread.progress).toBe(1);
    expect(f.thread.capsuleOpacity).toBe(0);
    expect(f.thread.opacity).toBe(0);
    // 越界的 t 被收在结束态，不会产生额外动作
    expect(frame(9)).toEqual(f);
    expect(frame(-1)).toEqual(frame(0));
  });
});

describe('脚掌支撑', () => {
  it('整段只向前不回滑，摆动期离地不离谱', () => {
    for (const side of [0, 1] as const) {
      let previous = Number.NEGATIVE_INFINITY;
      for (let tick = 0; tick <= 700; tick++) {
        const pose = footPose(tick / 100, side);
        expect(pose.x).toBeGreaterThanOrEqual(previous - 1e-9);
        expect(pose.y).toBeLessThanOrEqual(169 + 1e-9);
        expect(pose.y).toBeGreaterThanOrEqual(157 - 1e-6);
        previous = pose.x;
      }
    }
    // 收尾位置：左脚 292-9、右脚 292+8。
    expect(footPose(7, 0).x).toBeCloseTo(283, 6);
    expect(footPose(7, 1).x).toBeCloseTo(300, 6);
  });

  it('支撑期位置恒定（脚掌不滑），摆动期才移动', () => {
    for (const side of [0, 1] as const) {
      const steps = side === 1 ? [0, 2, 4, 6, 8, 10] : [1, 3, 5, 7, 9];
      for (const index of steps) {
        const land = STEP_TIMES[index + 1];
        const lift = index + 2 <= STEP_TIMES.length - 1 ? STEP_TIMES[index + 2] : WELCOME_DURATION;
        const anchor = footPose(land + .02, side).x;
        for (let t = land + .02; t <= lift - .02; t += .02) {
          expect(footPose(t, side).x).toBeCloseTo(anchor, 6);
          expect(footPose(t, side).y).toBeCloseTo(169, 6);
        }
      }
    }
  });

  it('摆动期翘鞋尖、落地前压回，抬脚高度随步型变化', () => {
    // 右脚第一步（i=0，抬 9）：中段抬到最高、鞋尖先翘后压。
    expect(footPose(.85, 1).angle).toBeGreaterThan(0);
    expect(footPose(1.19 - .02, 1).angle).toBeLessThan(0);
    const mid = footPose(1.0, 1);
    expect(mid.y).toBeLessThan(169 - 5);
    // 支撑期鞋体角归零（鞋底贴地）：右脚的支撑段是 1.19–1.49 与 2.24–2.48。
    expect(footPose(1.35, 1).angle).toBe(0);
    expect(footPose(2.36, 1).angle).toBe(0);
  });
});
