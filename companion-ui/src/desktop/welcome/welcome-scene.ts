/**
 * Shift 键仔的 SVG 场景（任务 004）。
 *
 * 只在这里组装 / 更新 DOM：每个部位各自成组（影子、收束组、左右腿、左右鞋、
 * 身体、键帽、眼睛、箭头、射线、引线、悬浮栏描边），所以每帧只写属性、
 * 不重建节点、也不重排整张图。
 *
 * 颜色与线宽都在 welcome.css 的 `.wk-*` 规则里（跟随 `html.dark` 换一套高对比
 * 配色），这里只负责几何。
 */
import { buildWelcomeFrame, type WelcomeFrame, type WelcomeLayout } from './shift-motion.js';

const SVG_NS = 'http://www.w3.org/2000/svg';

/** 静态形状：键座外壳、键帽顶面、Shift 箭头、横眼、小鞋。 */
const SHELL_PATH = 'M-25 -19Q-24 -24 -17 -24H16Q23 -24 24 -17L29 10Q30 18 21 18H-22Q-31 18 -30 10Z';
const CAP_PATH = 'M-24 -18Q-24 -26 -16 -26H16Q24 -26 24 -18L26 2Q27 10 19 10H-19Q-27 10 -26 2Z';
const ARROW_PATH = 'M-8 -14L0 -21L8 -14H4V-10H-4V-14Z';
const EYES_PATH = 'M-8 0h4M4 0h4';
const SHOE_PATH = 'M-5 0Q-5 -4 0 -3L6 -2Q11 -1 10 3Q9 5 4 5H-5Q-7 3 -5 0Z';
const RAY_ANGLES: readonly number[] = [-36, 0, 36];

/** 两位小数的属性值：够用且避免逐帧抖动。 */
const num = (value: number): string => String(Math.round(value * 100) / 100);

function node<K extends keyof SVGElementTagNameMap>(
  tag: K,
  attributes: Record<string, string> = {},
): SVGElementTagNameMap[K] {
  const element = document.createElementNS(SVG_NS, tag);
  for (const [name, value] of Object.entries(attributes)) element.setAttribute(name, value);
  return element;
}

export interface WelcomeScene {
  /** 把场景推进到时刻 t（秒）。返回该帧姿态，调用方不需要再算一遍。 */
  render: (t: number) => WelcomeFrame;
  /** 摘掉场景节点；之后 render 只算不写。 */
  dispose: () => void;
}

export function createWelcomeScene(svg: SVGSVGElement, layout: WelcomeLayout): WelcomeScene {
  const opening = buildWelcomeFrame(0, layout);
  svg.setAttribute('viewBox', `0 0 ${num(layout.width)} ${num(layout.height)}`);

  const root = node('g', { class: 'wk-frame' });
  const bed = node('g', {
    id: 'welcome-bed',
    transform: `translate(${num(layout.originX)} ${num(layout.originY)}) scale(${num(layout.scale)})`,
  });
  const shadow = node('ellipse', { id: 'welcome-shadow', class: 'wk-shadow' });
  const collapse = node('g', { id: 'welcome-collapse' });

  const legs: [SVGPathElement, SVGPathElement] = [
    node('path', { id: 'welcome-leg-0', class: 'wk-leg' }),
    node('path', { id: 'welcome-leg-1', class: 'wk-leg' }),
  ];
  const shoes: [SVGGElement, SVGGElement] = [
    node('g', { id: 'welcome-shoe-0' }),
    node('g', { id: 'welcome-shoe-1' }),
  ];
  for (const shoe of shoes) shoe.append(node('path', { class: 'wk-shoe', d: SHOE_PATH }));

  const body = node('g', { id: 'welcome-body' });
  const shell = node('path', { id: 'welcome-shell', class: 'wk-shell', d: SHELL_PATH });
  const cap = node('g', { id: 'welcome-cap' });
  const capShape = node('path', { id: 'welcome-cap-shape', class: 'wk-cap', d: CAP_PATH });
  const arrow = node('path', { id: 'welcome-arrow', class: 'wk-arrow', d: ARROW_PATH, 'data-lit': 'false' });
  const eyes = node('g', { id: 'welcome-eyes' });
  const eyeLines = node('path', { class: 'wk-eye', d: EYES_PATH });

  const rays = node('g', { id: 'welcome-rays' });
  const rayGroups: SVGGElement[] = RAY_ANGLES.map(() => node('g', { class: 'wk-ray' }));
  const rayLines: SVGPathElement[] = RAY_ANGLES.map(() => node('path', { class: 'wk-ray-line' }));
  rayGroups.forEach((group, i) => {
    group.append(rayLines[i]);
    rays.append(group);
  });

  const thread = node('g', { id: 'welcome-thread' });
  const feedLine = node('path', {
    id: 'welcome-feed',
    class: 'wk-feed',
    d: opening.thread.path,
    pathLength: '1',
  });
  const railLine = node('path', {
    id: 'welcome-rail-line',
    class: 'wk-rail-line',
    d: opening.thread.capsulePath,
    pathLength: '1',
  });
  thread.append(feedLine, railLine);

  eyes.append(eyeLines);
  cap.append(capShape, arrow, eyes);
  body.append(shell, cap);
  collapse.append(legs[0], shoes[0], legs[1], shoes[1], body, rays);
  bed.append(shadow, collapse);
  root.append(bed, thread);
  svg.replaceChildren(root);

  let disposed = false;

  function render(t: number): WelcomeFrame {
    const pose = buildWelcomeFrame(t, layout);
    if (disposed) return pose;
    const { body: bodyPose, cap: capPose, eyes: eyePose, arrow: arrowPose, rays: rayPose, feet, shadow: shadowPose, character } = pose;

    shadow.setAttribute('cx', num(shadowPose.x));
    shadow.setAttribute('cy', num(shadowPose.y));
    shadow.setAttribute('rx', num(shadowPose.rx));
    shadow.setAttribute('ry', num(shadowPose.ry));
    shadow.setAttribute('opacity', num(shadowPose.opacity));

    collapse.setAttribute(
      'transform',
      `translate(${num(character.pivotX)} ${num(character.pivotY)}) scale(${num(character.scaleX)} ${num(character.scaleY)}) translate(${num(-character.pivotX)} ${num(-character.pivotY)})`,
    );
    collapse.setAttribute('opacity', num(character.opacity));
    collapse.setAttribute('visibility', character.visible ? 'visible' : 'hidden');

    body.setAttribute('transform', `translate(${num(bodyPose.x)} ${num(bodyPose.y)}) rotate(${num(bodyPose.angle)})`);
    cap.setAttribute('transform', `translate(0 ${num(capPose.shift)})`);
    arrow.setAttribute('data-lit', arrowPose.lit ? 'true' : 'false');
    eyes.setAttribute('transform', `translate(${num(eyePose.x)} ${num(eyePose.y)}) scale(1 ${num(eyePose.blink)})`);

    for (const side of [0, 1] as const) {
      const foot = feet[side];
      legs[side].setAttribute('d', pose.legs[side]);
      shoes[side].setAttribute('transform', `translate(${num(foot.x)} ${num(foot.y)}) rotate(${num(foot.angle)})`);
    }

    rayGroups.forEach((group, i) => {
      group.setAttribute('transform', `translate(${num(bodyPose.x)} ${num(bodyPose.y)}) rotate(${RAY_ANGLES[i]})`);
      group.setAttribute('opacity', num(rayPose.opacity));
      rayLines[i].setAttribute('d', `M0 ${num(rayPose.from)} v${num(-rayPose.length)}`);
    });

    feedLine.setAttribute('stroke-dasharray', pose.thread.threadDash);
    feedLine.setAttribute('stroke-dashoffset', String(pose.thread.threadOffset));
    feedLine.setAttribute('opacity', num(pose.thread.opacity));
    railLine.setAttribute('stroke-dasharray', pose.thread.railDash);
    railLine.setAttribute('opacity', num(pose.thread.capsuleOpacity));

    // 诊断属性：实机取证时用来核对时间轴（与 rail-controller 的 data-welcome* 同一风格）。
    svg.setAttribute('data-time', num(pose.t));
    svg.setAttribute('data-feed', num(pose.thread.feed));
    svg.setAttribute('data-progress', num(pose.thread.progress));
    svg.setAttribute('data-rail', num(pose.rail.opacity));
    return pose;
  }

  return {
    render,
    dispose() {
      disposed = true;
      root.remove();
    },
  };
}
