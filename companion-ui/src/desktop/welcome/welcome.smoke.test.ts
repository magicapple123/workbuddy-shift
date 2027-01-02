/**
 * 开场动画播放器的行为测试（任务 004）。
 *
 * 覆盖的是「不由画面本身证明」的部分：减少动效直接跳到结束态、渲染抛错时立刻把
 * 悬浮栏交还、隐藏窗口会中断、交还发生在 6.57s 并把真实悬浮栏淡入、7s 收尾后
 * 不再留 rAF。帧与时钟都是手工驱动，所以每一步都在断言确定的时间点。
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createRailWelcome, type RailWelcome, type RailWelcomeState } from './index.js';

const SVG_NS = 'http://www.w3.org/2000/svg';
const REDUCED_QUERY = '(prefers-reduced-motion: reduce)';

interface ReducedMotionStub {
  list: MediaQueryList;
  set: (matches: boolean) => void;
}

/** 可手动切换的 `prefers-reduced-motion`，并像浏览器一样通知 change 监听器。 */
function stubReducedMotion(initial: boolean): ReducedMotionStub {
  let matches = initial;
  const listeners = new Set<EventListenerOrEventListenerObject>();
  const list: MediaQueryList = {
    get matches() { return matches; },
    media: REDUCED_QUERY,
    onchange: null,
    addListener: () => {},
    removeListener: () => {},
    addEventListener: (_type: string, listener: EventListenerOrEventListenerObject | null) => { if (listener) listeners.add(listener); },
    removeEventListener: (_type: string, listener: EventListenerOrEventListenerObject | null) => { if (listener) listeners.delete(listener); },
    dispatchEvent: () => false,
  };
  vi.stubGlobal('matchMedia', () => list);
  return {
    list,
    set(next: boolean) {
      matches = next;
      for (const listener of listeners) {
        const event = new Event('change');
        if (typeof listener === 'function') listener(event);
        else listener.handleEvent(event);
      }
    },
  };
}

function rect(x: number, y: number, width: number, height: number): DOMRect {
  const box = { x, y, width, height, top: y, left: x, right: x + width, bottom: y + height };
  return {...box, toJSON: () => box} as DOMRect;
}

/** 只实现播放器用到的两个 API 的悬浮栏替身。 */
function createRail(bounds: DOMRect): HTMLElement {
  const element = document.createElement('div');
  document.body.append(element);
  element.getBoundingClientRect = () => bounds;
  Object.defineProperty(element, 'getAnimations', { value: () => [], configurable: true });
  return element;
}

const EMPTY_RAIL = rect(271, 24, 64, 100);

describe('Shift 键仔开场动画播放器', () => {
  let frames: Map<number, FrameRequestCallback>;
  let nextFrameId: number;
  let clock: number;
  let rail: HTMLElement;
  let controllers: RailWelcome[];

  beforeEach(() => {
    frames = new Map();
    nextFrameId = 1;
    clock = 1000;
    controllers = [];
    vi.stubGlobal('requestAnimationFrame', (callback: FrameRequestCallback) => {
      const id = nextFrameId++;
      frames.set(id, callback);
      return id;
    });
    vi.stubGlobal('cancelAnimationFrame', (id: number) => { frames.delete(id); });
    vi.spyOn(performance, 'now').mockImplementation(() => clock);
    rail = createRail(EMPTY_RAIL);
  });

  afterEach(() => {
    for (const controller of controllers) controller.dispose();
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
    document.body.innerHTML = '';
  });

  /** 跑掉当前排队的帧，并把时钟拨到 now（毫秒）。 */
  function advance(now: number) {
    clock = now;
    const queued = [...frames.entries()];
    frames.clear();
    for (const [, callback] of queued) callback(now);
  }

  function setup(bounds?: DOMRect) {
    const element = bounds ? createRail(bounds) : rail;
    const states: RailWelcomeState[] = [];
    const elapsed: number[] = [];
    const welcome = createRailWelcome({
      rail: () => element,
      auto: false,
      onStateChange: state => { states.push(state); },
      onElapsed: seconds => { elapsed.push(seconds); },
    });
    controllers.push(welcome);
    return { welcome, states, elapsed };
  }

  it('prefers-reduced-motion：直接到结束态，悬浮栏始终可见', () => {
    const motion = stubReducedMotion(true);
    const { welcome, states } = setup();
    welcome.setPreferences({animation: true});

    expect(welcome.play()).toBe(false);
    expect(welcome.blocking).toBe(false);
    expect(welcome.running).toBe(false);

    const svg = document.createElementNS(SVG_NS, 'svg');
    welcome.attach(svg);
    expect(svg.childElementCount).toBe(0);
    expect(rail.style.opacity).toBe('');
    expect(states.at(-1)).toEqual({phase: 'skipped', blocking: false, running: false});
    expect(frames.size).toBe(0);
    expect(motion.list.matches).toBe(true);
  });

  it('渲染失败（场景搭建就抛错）：立刻收尾，悬浮栏可操作', () => {
    stubReducedMotion(false);
    const { welcome, states } = setup();
    welcome.setPreferences({animation: true});
    expect(welcome.play()).toBe(true);
    expect(welcome.blocking).toBe(true);
    expect(welcome.running).toBe(true);

    const svg = document.createElementNS(SVG_NS, 'svg');
    svg.setAttribute = () => { throw new Error('svg unavailable'); };
    welcome.attach(svg);

    expect(welcome.blocking).toBe(false);
    expect(welcome.running).toBe(false);
    expect(states.at(-1)).toEqual({phase: 'render-error', blocking: false, running: false});
    expect(rail.style.opacity).toBe('');
    expect(svg.childElementCount).toBe(0);
    expect(frames.size).toBe(0);
  });

  it('动画中途抛错：当帧收尾，不再排下一帧', () => {
    stubReducedMotion(false);
    const { welcome, states } = setup();
    welcome.setPreferences({animation: true});
    expect(welcome.play()).toBe(true);

    const svg = document.createElementNS(SVG_NS, 'svg');
    welcome.attach(svg);
    advance(1000);
    expect(welcome.running).toBe(true);
    expect(frames.size).toBe(1);

    const body = svg.querySelector('#welcome-body');
    expect(body).not.toBeNull();
    body!.setAttribute = () => { throw new Error('paint failed'); };
    advance(3000);

    expect(states.at(-1)).toEqual({phase: 'render-error', blocking: false, running: false});
    expect(welcome.blocking).toBe(false);
    expect(welcome.running).toBe(false);
    expect(svg.childElementCount).toBe(0);
    expect(rail.style.opacity).toBe('');
    expect(frames.size).toBe(0);
  });

  it('完整播放：6.57s 交还并淡入真实悬浮栏，7s 收尾且不留 rAF', () => {
    stubReducedMotion(false);
    const { welcome, states, elapsed } = setup();
    welcome.setPreferences({animation: true});
    expect(welcome.play()).toBe(true);

    const svg = document.createElementNS(SVG_NS, 'svg');
    welcome.attach(svg);
    expect(svg.getAttribute('viewBox')).toBe(`0 0 ${innerWidth} ${innerHeight}`);
    for (const id of ['welcome-shadow', 'welcome-collapse', 'welcome-leg-0', 'welcome-leg-1',
      'welcome-shoe-0', 'welcome-shoe-1', 'welcome-body', 'welcome-shell', 'welcome-cap',
      'welcome-arrow', 'welcome-eyes', 'welcome-rays', 'welcome-feed', 'welcome-rail-line']) {
      expect(svg.querySelector(`#${id}`), id).not.toBeNull();
    }

    advance(1000);
    advance(3000);
    expect(welcome.blocking).toBe(true);
    expect(welcome.running).toBe(true);
    expect(rail.style.opacity).toBe('');

    advance(7560);
    expect(welcome.blocking).toBe(true);
    expect(rail.style.opacity).toBe('');

    advance(7800);
    expect(welcome.blocking).toBe(false);
    expect(welcome.running).toBe(true);
    expect(states.some(state => state.phase === 'running' && !state.blocking)).toBe(true);
    const fading = Number(rail.style.opacity);
    expect(fading).toBeGreaterThan(.3);
    expect(fading).toBeLessThan(1);

    advance(8000);
    expect(welcome.running).toBe(false);
    expect(welcome.blocking).toBe(false);
    expect(states.at(-1)).toEqual({phase: 'settled', blocking: false, running: false});
    expect(rail.style.opacity).toBe('');
    expect(svg.childElementCount).toBe(0);
    expect(frames.size).toBe(0);
    expect(elapsed.at(-1)).toBe(7);
  });

  it('React 内联 ref 的重挂不会打断正在播放的动画', () => {
    stubReducedMotion(false);
    const { welcome } = setup();
    welcome.setPreferences({animation: true});
    expect(welcome.play()).toBe(true);

    const svg = document.createElementNS(SVG_NS, 'svg');
    welcome.attach(svg);
    advance(1500);
    welcome.attach(null);
    welcome.attach(svg);

    expect(welcome.running).toBe(true);
    expect(frames.size).toBe(1);
    advance(3000);
    expect(welcome.running).toBe(true);
  });

  it('播放中系统要求减少动效：立即停在结束态', () => {
    const motion = stubReducedMotion(false);
    const { welcome, states } = setup();
    welcome.setPreferences({animation: true});
    welcome.play();

    const svg = document.createElementNS(SVG_NS, 'svg');
    welcome.attach(svg);
    advance(1500);
    expect(welcome.blocking).toBe(true);

    motion.set(true);
    expect(welcome.blocking).toBe(false);
    expect(welcome.running).toBe(false);
    expect(states.at(-1)).toEqual({phase: 'reduced-motion', blocking: false, running: false});
    expect(svg.childElementCount).toBe(0);
    expect(frames.size).toBe(0);
  });

  it('窗口隐藏（visibilitychange）会中断播放并把悬浮栏交还', () => {
    stubReducedMotion(false);
    const { welcome, states } = setup();
    welcome.setPreferences({animation: true});
    welcome.play();

    const svg = document.createElementNS(SVG_NS, 'svg');
    welcome.attach(svg);
    advance(1500);

    const owned = Object.prototype.hasOwnProperty.call(document, 'hidden');
    const previous = owned ? Object.getOwnPropertyDescriptor(document, 'hidden') : undefined;
    Object.defineProperty(document, 'hidden', {configurable: true, get: () => true});
    try {
      document.dispatchEvent(new Event('visibilitychange'));
      expect(states.at(-1)).toEqual({phase: 'hidden', blocking: false, running: false});
      expect(welcome.running).toBe(false);
      expect(rail.style.opacity).toBe('');
      expect(frames.size).toBe(0);
    } finally {
      if (owned && previous) Object.defineProperty(document, 'hidden', previous);
      else Reflect.deleteProperty(document, 'hidden');
    }
  });

  it('没有空间时跳过动画：直接可用，不排帧', () => {
    stubReducedMotion(false);
    const { welcome, states } = setup(rect(0, 0, 0, 0));
    welcome.setPreferences({animation: true});

    expect(welcome.play()).toBe(false);
    expect(welcome.blocking).toBe(false);
    expect(states.at(-1)).toEqual({phase: 'no-room', blocking: false, running: false});
    expect(frames.size).toBe(0);
  });
});
