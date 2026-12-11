/**
 * Endless decorative CSS animations (twinkles, pulses, sheens) keep Chrome producing a
 * main-thread frame 60 times a second even when the element is scrolled far out of
 * view: an animation with no visible change is not composited, so it is ticked, styled
 * and painted on the main thread for nothing. This pauses each endless CSS animation
 * while its element is outside the viewport (plus a margin) and resumes it, from the
 * same point, when it comes back. Nothing visible ever changes.
 */
const MARGIN = "160px";
const SCAN_MS = 1500;

export function installOffscreenAnimations() {
  if (typeof IntersectionObserver === "undefined" || typeof document.getAnimations !== "function") return () => {};
  const byTarget = new Map<Element, Set<Animation>>();
  const pausedByUs = new WeakSet<Animation>();
  const visible = new WeakMap<Element, boolean>();
  const observer = new IntersectionObserver(entries => {
    for (const entry of entries) {
      visible.set(entry.target, entry.isIntersecting);
      apply(entry.target);
    }
  }, { rootMargin: MARGIN });

  function apply(target: Element) {
    const set = byTarget.get(target);
    if (!set) return;
    const seen = visible.get(target);
    for (const animation of set) {
      if (seen === false && animation.playState === "running") { animation.pause(); pausedByUs.add(animation); }
      else if (seen && pausedByUs.has(animation)) { pausedByUs.delete(animation); if (animation.playState === "paused") animation.play(); }
    }
  }

  function scan() {
    const live = new Set<Animation>();
    for (const animation of document.getAnimations()) {
      // Only declarative CSS loops; script-driven animations manage themselves.
      if (!(animation instanceof CSSAnimation)) continue;
      const effect = animation.effect as KeyframeEffect | null;
      if (!effect?.target || effect.getTiming().iterations !== Infinity) continue;
      live.add(animation);
      let set = byTarget.get(effect.target);
      if (!set) { set = new Set(); byTarget.set(effect.target, set); observer.observe(effect.target); }
      if (!set.has(animation)) { set.add(animation); if (visible.has(effect.target)) apply(effect.target); }
    }
    // Forget animations that ended or whose element left the page.
    for (const [target, set] of byTarget) {
      for (const animation of set) if (!live.has(animation) && !pausedByUs.has(animation)) set.delete(animation);
      if (!target.isConnected || !set.size) { observer.unobserve(target); byTarget.delete(target); }
    }
  }

  let timer = 0;
  const tick = () => { timer = 0; if (!document.hidden) scan(); timer = window.setTimeout(tick, SCAN_MS); };
  tick();
  return () => {
    clearTimeout(timer); observer.disconnect();
    for (const set of byTarget.values()) for (const animation of set) if (pausedByUs.has(animation)) animation.play();
    byTarget.clear();
  };
}
