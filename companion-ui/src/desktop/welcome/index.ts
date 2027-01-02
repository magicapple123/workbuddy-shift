import { createWelcomeScene, type WelcomeScene } from './welcome-scene.js';
import {
  createWelcomeLayout,
  isWelcomeLayoutUsable,
  RAIL_REVEAL_START,
  WELCOME_DURATION,
  type WelcomeLayout,
} from './shift-motion.js';
import './welcome.css';

/**
 * 开场动画的播放器（任务 004）：启动时跑一次 7 秒的 Shift 键仔，然后把悬浮栏交还。
 *
 * 这里只管「什么时候播、播到哪、什么时候停」：每一帧的姿态是 shift-motion.ts 的
 * 纯函数，DOM 由 welcome-scene.ts 组装和更新。所有提前退出的路径（没有空间、用户
 * 关了动画、系统要求减少动效、窗口隐藏/失活/改尺寸、渲染抛错、超时）都会走同一个
 * finish()，它清掉 blocking —— 所以悬浮栏永远是最终可见、可操作的那个状态。
 *
 * The overlay element itself is rendered by React, which is what keeps the
 * blocking contract honest: `.welcome-blocking > :not(.desktop-welcome)` hides
 * every other direct child of the rail container, so the overlay has to be one.
 * This module fills that element and empties it again; it never creates,
 * removes or re-parents it, and it never writes a `className` or a child that
 * React also declares.
 */
export interface RailWelcomeState {
  /** `pending` before the first play, then `preparing` / `running` / a finish reason. */
  phase: string;
  blocking: boolean;
  running: boolean;
}

export interface RailWelcomeOptions {
  /** The strip, measured for the stage the mascot walks on and the rail it hands over to. */
  rail: () => HTMLElement | null;
  auto?: boolean;
  /** Phase changes only; the per-frame elapsed value has its own channel. */
  onStateChange: (state: RailWelcomeState) => void;
  onElapsed: (seconds: number) => void;
}

export interface RailWelcome {
  readonly blocking: boolean;
  readonly running: boolean;
  /** Called by React when the overlay element mounts or unmounts. */
  attach: (host: SVGSVGElement | null) => void;
  play: () => boolean;
  setPreferences: (value: {animation?: boolean} | null) => void;
  update: (hasUrgentSession: boolean) => void;
  setActive: (value: boolean) => void;
  dispose: () => void;
}

// One bounded animation in the existing transparent rail WebView. No extra window,
// synthetic sessions, collector traffic, timers or RAF survive completion.
export function createRailWelcome({ rail, auto = false, onStateChange, onElapsed }: RailWelcomeOptions): RailWelcome {
  const reduced = matchMedia('(prefers-reduced-motion: reduce)');
  let preferences: {animation?: boolean} | null = null;
  let urgent = false, disposed = false, host: SVGSVGElement | null = null, scene: WelcomeScene | null = null;
  let frame = 0, timer: ReturnType<typeof setTimeout> | undefined, timeout: ReturnType<typeof setTimeout> | undefined;
  let active = true, started = 0, elapsed = 0, bounds: DOMRect | null = null, consumed = false;
  let blocking = false, running = false, phase = 'idle';
  /** The real strip the animation hands over to; its inline opacity is ours until finish(). */
  let veil: HTMLElement | null = null;
  let pendingPlay: {layout: WelcomeLayout; strip: HTMLElement} | null = null;
  // Each new rail controller is a new launch; previous launches must not suppress it.
  let pending = auto && !reduced.matches;

  function publish(next: Partial<RailWelcomeState>) {
    const beforeBlocking = blocking;
    if (next.phase !== undefined) phase = next.phase;
    if (next.blocking !== undefined) blocking = next.blocking;
    if (next.running !== undefined) running = next.running;
    if (blocking !== beforeBlocking || next.running !== undefined || next.phase !== undefined) onStateChange({phase, blocking, running});
  }

  publish({phase: pending ? 'pending' : 'idle', blocking: pending, running: false});

  /** Give the strip its own opacity back, whatever state the animation stopped in. */
  function handOver() {
    if (veil) veil.style.opacity = '';
    veil = null;
  }

  function finish(reason = 'complete') {
    clearTimeout(timer); clearTimeout(timeout); cancelAnimationFrame(frame); frame = 0;
    pending = false;
    pendingPlay = null;
    if (scene) { scene.dispose(); scene = null; }
    if (host) host.replaceChildren();
    // Clear the inline opacity even when the overlay node is already detached: a
    // failed run must never leave the real rail transparent.
    handOver();
    bounds = null;
    publish({phase: reason === 'complete' ? 'settled' : reason, blocking: false, running: false});
  }
  function eligible() {
    return !disposed && active && !document.hidden && !reduced.matches && preferences?.animation !== false && preferences !== null && !urgent;
  }
  function play(): boolean {
    if (!eligible()) { finish('skipped'); return false; }
    finish('preparing');
    const strip = rail();
    if (!strip) { finish('no-room'); return false; }
    strip.getAnimations().forEach(animation => animation.cancel());
    bounds = strip.getBoundingClientRect();
    // The 400×200 design bed is fitted to the real window: the key's base lands on
    // the real rail's left/bottom edge, so the mascot always stops beside the
    // actual strip and the drawn capsule traces that strip's own rectangle.
    const layout = createWelcomeLayout(innerWidth, innerHeight, {
      x: bounds.x, y: bounds.y, width: bounds.width, height: bounds.height,
    });
    if (!isWelcomeLayoutUsable(layout)) { finish('no-room'); return false; }
    veil = strip;
    // React mounts the overlay from this state change; the animation itself
    // starts in attach(), once there is an element to draw into.
    pendingPlay = {layout, strip};
    publish({phase: 'running', blocking: true, running: true});
    return true;
  }

  function start() {
    if (!pendingPlay || !host) return;
    const {layout, strip} = pendingPlay;
    pendingPlay = null;
    elapsed = 0; consumed = true;
    started = performance.now();
    try {
      scene = createWelcomeScene(host, layout);
      scene.render(0);
    } catch { return finish('render-error'); }
    onElapsed(0);
    const tick = (now: number) => {
      if (!eligible() || !scene) return finish('interrupted');
      elapsed = Math.min(WELCOME_DURATION, Math.max(0, (now - started) / 1000));
      try {
        const pose = scene.render(elapsed);
        if (elapsed >= RAIL_REVEAL_START) {
          // Hand over while the drawn outline is still fading out: put the strip
          // on the same opacity curve first, then drop blocking so any re-render
          // it triggers already sees the faded-in value.
          strip.style.opacity = String(Number(pose.rail.opacity.toFixed(3)));
          if (blocking) publish({blocking: false});
        }
        onElapsed(elapsed);
      } catch { return finish('render-error'); }
      if (elapsed >= WELCOME_DURATION) return finish();
      frame = requestAnimationFrame(tick);
    };
    frame = requestAnimationFrame(tick);
    // Fail open if a suspended renderer does not reach its last frame.
    timeout = setTimeout(() => finish('timeout'), 9000);
  }

  const layout = new ResizeObserver(() => {
    const strip = rail();
    if (!running || !bounds || !strip) return;
    const next = strip.getBoundingClientRect();
    if (Math.abs(next.height - bounds.height) > 1 || Math.abs(next.x - bounds.x) > 1 || Math.abs(next.y - bounds.y) > 1) finish('layout-change');
  });
  const visibility = () => { if (document.hidden) finish('hidden'); };
  const motion = () => { if (reduced.matches) finish('reduced-motion'); };
  const resize = () => { if (running) finish('resize'); };
  document.addEventListener('visibilitychange', visibility);
  reduced.addEventListener('change', motion);
  window.addEventListener('resize', resize);
  // Settings failures cannot leave the actual rail hidden.
  if (pending) timeout = setTimeout(() => finish('settings-timeout'), 1800);

  return {
    get blocking() { return blocking; },
    get running() { return running; },
    attach(next) {
      host = next;
      if (!next) return;
      const strip = rail();
      if (strip) layout.observe(strip);
      start();
    },
    play,
    setPreferences(value) {
      preferences = value;
      if (!value || !value.animation || reduced.matches) { if (pending || running) finish('disabled'); return; }
      if (pending && !consumed) { clearTimeout(timer); timer = setTimeout(play, 400); }
    },
    update(hasUrgentSession) { urgent = hasUrgentSession; if (urgent && (pending || running)) finish('urgent-session'); },
    setActive(value) { active = value; if (!active && (pending || running)) finish('hidden'); },
    dispose() {
      disposed = true; finish('disposed'); layout.disconnect();
      document.removeEventListener('visibilitychange', visibility);
      reduced.removeEventListener('change', motion); window.removeEventListener('resize', resize);
    },
  };
}
