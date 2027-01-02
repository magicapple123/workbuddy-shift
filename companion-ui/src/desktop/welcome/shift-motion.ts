/**
 * Shift 键仔开场动画的解析式时间轴（任务 004）。
 *
 * 设计稿坐标是一块 400×200 的「床」：地面 y=174，键仔从 x=48 走到 x=292，
 * 键座（悬浮栏）在右侧 x=332..384、y=20..180。真实欢迎窗口（368×600 的透明窗）
 * 与这块床不成比例，所以先用统一缩放把它摆进窗口：键座左缘对到真实悬浮栏左缘、
 * 键座底对到真实悬浮栏底。床里的一切（腿、脚、身体、键帽、眼睛、箭头、射线、
 * 引线）各自成组、各自运动，没有任何整张贴图的滑行。
 *
 * 所有姿态都是 t 的纯函数：没有累积积分、没有定时器、没有随机数，因此可以逐帧
 * 重放、可以在测试里断言关键时刻，也可以在动画被打断时一步跳到结束态。
 */

export interface Rect {
  x: number;
  y: number;
  width: number;
  height: number;
}

/** 0 = 左脚（画面左侧），1 = 右脚。 */
export type FootSide = 0 | 1;

export interface FootPose {
  /** 设计坐标里的鞋底中心；支撑期保持不动。 */
  x: number;
  y: number;
  /** 鞋体转角：正值翘起鞋尖，摆动末段小幅下压踩实。 */
  angle: number;
}

export interface WelcomeLayout {
  /** 覆盖层（SVG viewBox）的像素尺寸。 */
  width: number;
  height: number;
  /** 真实悬浮栏在窗口里的实测位置。 */
  rail: Rect;
  /** 设计坐标 → 窗口坐标的统一缩放。 */
  scale: number;
  /** 设计坐标原点在窗口里的位置。 */
  originX: number;
  originY: number;
}

export interface WelcomeFrame {
  t: number;
  /** 当前步态相位（步序 + 步内进度），用于循环节拍。 */
  phase: number;
  /** 走路强度 0..1：0.76s 启动、1.32s 全速、3.97s 停稳。 */
  walk: number;
  body: { x: number; y: number; angle: number };
  /** 键帽相对键座的下压位移（正值为按下）。 */
  cap: { shift: number };
  eyes: { x: number; y: number; blink: number };
  arrow: { lit: boolean };
  rays: { opacity: number; from: number; length: number };
  feet: [FootPose, FootPose];
  /** 两条腿的曲线（设计坐标），端点接在髋部与脚掌上。 */
  legs: [string, string];
  shadow: { x: number; y: number; rx: number; ry: number; opacity: number };
  /** 角色收束成引线时的整组变换（以键座底为轴）。 */
  character: { opacity: number; visible: boolean; scaleX: number; scaleY: number; pivotX: number; pivotY: number };
  thread: {
    visible: boolean;
    feed: number;
    reel: number;
    opacity: number;
    progress: number;
    capsuleOpacity: number;
    fade: number;
    /** 键座 → 悬浮栏底部的引线（窗口坐标）。 */
    path: string;
    /** 真实悬浮栏的胶囊描边（窗口坐标，与实测矩形同形）。 */
    capsulePath: string;
    /** pathLength=1 归一化后的描边样式。 */
    threadDash: string;
    threadOffset: number;
    railDash: string;
  };
  /** 真实悬浮栏本体的淡入透明度（0 → 1）。 */
  rail: { opacity: number };
}

/** 整段动画的时长（秒，实速）。 */
export const WELCOME_DURATION = 7;
/** 真实悬浮栏开始淡入的时刻（= 解除 `welcome-blocking` 的时刻）。 */
export const RAIL_REVEAL_START = 6.57;
const RAIL_REVEAL_END = 6.98;

/** 12 步的时刻表与落点（0.80s 起步、3.94s 收步，错步快走）。 */
export const STEP_TIMES: readonly number[] = [.80, 1.19, 1.49, 1.75, 2, 2.24, 2.48, 2.72, 2.97, 3.24, 3.55, 3.94];
export const STEP_XS: readonly number[] = [48, 61, 81, 105, 131, 157, 183, 209, 235, 259, 279, 292];

const START_X = STEP_XS[0];
const STOP_X = STEP_XS[STEP_XS.length - 1];
const WALK_END = STEP_TIMES[STEP_TIMES.length - 1];
/** 设计坐标里的地面与脚掌高度（鞋底中心）。 */
const DESIGN_GROUND = 174;
const FOOT_Y = DESIGN_GROUND - 5;
/** 键座（悬浮栏示意）在设计坐标里的位置。 */
const DESIGN_CAPSULE_LEFT = 332;
const DESIGN_CAPSULE_BOTTOM = 180;
/** 引线的起点：键座底部正中（与停稳后的身体 x 对齐，y 取静止时的键座底）。 */
const THREAD_START = { x: 292, y: 155 } as const;
/** 键仔（含影子与射线）在设计坐标里的包围范围，用来把整块床塞进窗口。 */
const CHARACTER_LEFT = 17;
const CHARACTER_TOP = 96;
const SIDE_MARGIN = 6;
const MIN_SCALE = 0.25;
const MAX_SCALE = 1;

const clamp = (value: number): number => Math.max(0, Math.min(1, value));
/** 平滑阶跃 0..1。 */
const ramp = (value: number): number => { const x = clamp(value); return x * x * (3 - 2 * x); };
/** 五次平滑阶跃 0..1（更柔和的加减速）。 */
const ease = (value: number): number => { const x = clamp(value); return x * x * x * (10 + x * (-15 + 6 * x)); };
/** t 在 [a, b] 上从 0 平滑升到 1。 */
const segment = (t: number, a: number, b: number): number => ease((t - a) / (b - a));
/** t 依次经过 a → b → c：升上去再落回 0。 */
const pulse = (t: number, a: number, b: number, c: number): number => segment(t, a, b) - segment(t, b, c);
/** 固定两位小数的短数字，避免属性串逐帧抖动。 */
const f = (value: number): string => String(Math.round(value * 100) / 100);

/**
 * 把 400×200 的设计床摆进真实窗口。
 *
 * 横向：键座左缘（设计 332）对齐实测悬浮栏左缘，所以键仔一定停在栏的左侧；
 * 纵向：键座底（设计 180）对齐实测悬浮栏底，地面据此落位。
 * 只有统一缩放，因此角色不会变形；缩放到最小边距为止（`MIN_SCALE` 以下判为
 * 没空间，播放器会直接跳过动画、显示真实悬浮栏）。
 */
export function createWelcomeLayout(width: number, height: number, rail: Rect): WelcomeLayout {
  const bottom = rail.y + rail.height;
  const fitX = (rail.x - SIDE_MARGIN) / (DESIGN_CAPSULE_LEFT - CHARACTER_LEFT);
  const fitY = (bottom - SIDE_MARGIN) / (DESIGN_CAPSULE_BOTTOM - CHARACTER_TOP);
  const scale = Math.min(MAX_SCALE, fitX, fitY);
  return {
    width,
    height,
    rail,
    scale,
    originX: rail.x - DESIGN_CAPSULE_LEFT * scale,
    originY: bottom - DESIGN_CAPSULE_BOTTOM * scale,
  };
}

/** 布局是否可用：窗口、悬浮栏都有尺寸，且缩放后角色仍能完整放进窗口。 */
export function isWelcomeLayoutUsable(layout: WelcomeLayout): boolean {
  return Number.isFinite(layout.scale)
    && layout.scale >= MIN_SCALE
    && layout.width > 0
    && layout.height > 0
    && layout.rail.width > 0
    && layout.rail.height > 0;
}

/** t 所在的步（0..10）：`STEP_TIMES[step] <= t < STEP_TIMES[step + 1]`。 */
function beatIndex(t: number): number {
  const next = STEP_TIMES.findIndex(edge => edge > t);
  const last = STEP_TIMES.length - 2;
  if (next < 0) return last;
  return Math.max(0, next - 1);
}

/**
 * 位移曲线：三次 Hermite 插值，端点速度为 0、中段速度取相邻落点的中心差分。
 * 于是起步没有突兀的冲量、收步不会急停，走的过程中也不会回滑。
 */
export function travel(t: number): number {
  if (t <= STEP_TIMES[0]) return START_X;
  if (t >= WALK_END) return STOP_X;
  const index = beatIndex(t);
  const span = STEP_TIMES[index + 1] - STEP_TIMES[index];
  const q = (t - STEP_TIMES[index]) / span;
  const speed = (k: number): number => (k <= 0 || k >= STEP_TIMES.length - 1)
    ? 0
    : (STEP_XS[k + 1] - STEP_XS[k - 1]) / (STEP_TIMES[k + 1] - STEP_TIMES[k - 1]);
  const slope = span * q * (1 - q) * ((1 - q) * speed(index) - q * speed(index + 1));
  return STEP_XS[index] + (STEP_XS[index + 1] - STEP_XS[index]) * ramp(q) + slope;
}

/**
 * 一只脚的落点与鞋体姿态。
 *
 * 左右脚错开半步：右脚在偶数步、左脚在奇数步迈出。落点取「身体在支撑期中点
 * 会走到的位置」，所以支撑期间脚掌在画面里原地不动（不滑），身体从它上方走过；
 * 摆动期间抬脚（sin^2 抬起）并先翘鞋尖、后压回踩实。
 */
export function footPose(t: number, side: FootSide): FootPose {
  const offset = side === 1 ? 8 : -9;
  const stride = side === 1 ? 4 : -4;
  let x = START_X + offset;
  let y = FOOT_Y;
  let angle = 0;
  for (let i = side === 1 ? 0 : 1; i < STEP_TIMES.length - 1; i += 2) {
    const from = STEP_TIMES[i];
    const to = STEP_TIMES[i + 1];
    if (t < from) break;
    const target = i >= 9 ? STOP_X + offset : travel((to + STEP_TIMES[i + 2]) / 2) + stride;
    if (t >= to) { x = target; y = FOOT_Y; angle = 0; continue; }
    const u = (t - from) / (to - from);
    x += (target - x) * ease(u);
    const lift = i === 10 ? 7 : i === 0 ? 9 : 12;
    y = FOOT_Y - lift * Math.sin(Math.PI * u) ** 2;
    angle = 19 * pulse(u, 0, .27, .65) - 14 * pulse(u, .41, .78, 1);
  }
  return { x, y, angle };
}

/** 悬浮栏胶囊描边：从底部正中起笔，沿左侧上行绕顶再回到起点（与原型同形）。 */
export function capsulePath(rail: Rect): string {
  const radius = Math.min(rail.width / 2, rail.height / 2);
  const centreX = rail.x + rail.width / 2;
  const bottom = rail.y + rail.height;
  const top = rail.y;
  const left = rail.x;
  const right = rail.x + rail.width;
  return [
    `M${f(centreX)} ${f(bottom)}`,
    `A${f(radius)} ${f(radius)} 0 0 1 ${f(left)} ${f(bottom - radius)}`,
    `V${f(top + radius)}`,
    `A${f(radius)} ${f(radius)} 0 0 1 ${f(right)} ${f(top + radius)}`,
    `V${f(bottom - radius)}`,
    `A${f(radius)} ${f(radius)} 0 0 1 ${f(centreX)} ${f(bottom)}`,
    'Z',
  ].join(' ');
}

/** 键座到悬浮栏底部的引线：起点在床里，终点在实测悬浮栏底部正中。 */
function threadGeometry(layout: WelcomeLayout): { path: string; capsule: string } {
  const startX = layout.originX + THREAD_START.x * layout.scale;
  const startY = layout.originY + THREAD_START.y * layout.scale;
  const endX = layout.rail.x + layout.rail.width / 2;
  const endY = layout.rail.y + layout.rail.height;
  const dx = endX - startX;
  const path = [
    `M${f(startX)} ${f(startY)}`,
    `C${f(startX + dx / 6)} ${f(startY)} ${f(startX + dx / 3)} ${f(endY)} ${f(endX)} ${f(endY)}`,
  ].join(' ');
  return { path, capsule: capsulePath(layout.rail) };
}

/** 在时刻 t 的整帧姿态。t 会被收在 [0, 7] 内，越界值不产生额外动作。 */
export function buildWelcomeFrame(t: number, layout: WelcomeLayout): WelcomeFrame {
  const time = Math.max(0, Math.min(WELCOME_DURATION, t));
  const distance = travel(time);
  const index = beatIndex(time);
  const phase = index + clamp((time - STEP_TIMES[index]) / (STEP_TIMES[index + 1] - STEP_TIMES[index]));
  const beat = phase * Math.PI;

  // 走路强度包络：0.76s 启动、1.32s 全速；3.37s 开始减速、3.97s 完全停稳。
  const walk = segment(time, .76, 1.32) - segment(time, 3.37, 3.97);
  const ready = pulse(time, .36, .69, 1.02);      // 后仰蓄势
  const brake = pulse(time, 3.44, 3.87, 4.21);    // 减速前倾
  const press = pulse(time, 4.26, 4.58, 4.79);    // 按下键帽
  const spring = pulse(time, 4.58, 4.79, 5.02);   // 回弹
  const settle = pulse(time, 4.79, 5.02, 5.23);   // 落定

  const x = distance - 3.5 * ready + 2 * brake + walk * 1.1 * Math.sin(beat - .4);
  const y = 136
    + .74 * Math.sin(time * 4) * (1 - walk)                          // 站立时的呼吸
    + walk * (2.6 * Math.cos(2 * beat - .65) - 1.5)                  // 行走时上下起伏
    + 3 * ready + 2.4 * brake + 5 * press - 3 * spring + settle;
  const angle = -4 * (1 - segment(time, .18, .74))
    + 5 * ready
    + walk * (4.3 * Math.sin(beat - .7) + 3)
    - 5 * brake - 4 * pulse(time, 3.91, 4.17, 4.46) + 1.6 * spring;
  const baseY = y + 18;
  // 收束：5.05s 前后角色被键座「吃」进去，只剩下引线。横向线性、纵向平滑。
  const collapse = segment(time, 4.92, 5.52);
  const shift = 6.5 * press - 1.6 * spring + .42 * settle + .58 * walk * Math.sin(2 * beat - .97);

  const glance = 2.8 * segment(time, .17, .42) - 2.3 * segment(time, 3.85, 4.19) + 2.3 * segment(time, 4.66, 4.98);
  const blink = 1 - .91 * (
    pulse(time, .38, .45, .56)     // 起步前的眨眼
    + pulse(time, 2.66, 2.72, 2.81) // 行走中的眨眼
    + pulse(time, 4.38, 4.55, 4.73) // 按下时的眨眼
  );
  const eyeLift = .9 * pulse(time, 3.8, 4.1, 4.39);

  const ping = pulse(time, 4.5, 4.7, 4.98);
  const rays = { opacity: ping, from: -28 - 9 * segment(time, 4.5, 4.98), length: 6 * ping };

  const feet: [FootPose, FootPose] = [footPose(time, 0), footPose(time, 1)];
  const legPath = (side: FootSide): string => {
    const foot = feet[side];
    const hipX = x + (side === 1 ? 10 : -10);
    const hipY = y + 12;
    const kneeX = (hipX + foot.x) / 2 + 3 + (FOOT_Y - foot.y) * .37;
    return `M${f(hipX)} ${f(hipY)} Q${f(kneeX)} ${f((hipY + foot.y) / 2)} ${f(foot.x)} ${f(foot.y)}`;
  };

  const threadVisible = time > 4.9;
  const feed = segment(time, 4.9, 5.55);
  const reel = segment(time, 5.55, 6.05);
  const fade = 1 - segment(time, 6.63, WELCOME_DURATION);
  const progress = segment(time, 5.28, 6.77);
  const geometry = threadGeometry(layout);

  return {
    t: time,
    phase,
    walk,
    body: { x, y, angle },
    cap: { shift },
    eyes: { x: 1 + glance, y: -1 - eyeLift, blink },
    arrow: { lit: time >= 4.45 },
    rays,
    feet,
    legs: [legPath(0), legPath(1)],
    shadow: { x, y: DESIGN_GROUND, rx: 29 + 2 * press, ry: 2.2, opacity: .16 * (1 - collapse) },
    character: {
      opacity: 1 - collapse * collapse,
      visible: collapse < 1,
      scaleX: 1 - collapse,
      scaleY: 1 - ease(collapse),
      pivotX: x,
      pivotY: baseY,
    },
    thread: {
      visible: threadVisible,
      feed,
      reel,
      opacity: threadVisible ? 1 - reel : 0,
      progress,
      capsuleOpacity: progress > 0 ? fade : 0,
      fade,
      path: geometry.path,
      capsulePath: geometry.capsule,
      threadDash: `${feed - reel} 2`,
      threadOffset: -reel,
      railDash: `${progress} 2`,
    },
    rail: { opacity: segment(time, RAIL_REVEAL_START, RAIL_REVEAL_END) },
  };
}
