import { CSSProperties, MouseEvent, ReactNode, useEffect, useState } from "react";
import { readingUrl, resolvedBrowsingUrl, saveReadingPosition } from "./browsingMemory";
import { stopScrollRestoration } from "./scrollNavigation";
import { serviceForPath } from "./markets/catalog";
import { moversForContext, rememberMarket } from "./marketContext";

const makeEntry = () => `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 9)}`;
let activeUrl = readingUrl();
let activeEntry = window.history.state?.kstockEntry ?? makeEntry();
window.history.replaceState({ ...window.history.state, kstockEntry: activeEntry }, "");
window.history.scrollRestoration = "manual";
let returning = true;
let pushing = false;
let previousPath: string | null = null;

export function isPulseBoardPath(path: string) {
  return /^\/pulse-board(?:-2)?\/*$/.test(path);
}

// Auto ads belong to the document that loaded AdSense. Crossing into or out of
// the ad-free board starts a fresh document so ads cannot follow an SPA visit.
const boardDocument = isPulseBoardPath(window.location.pathname);
const needsDocument = (path: string) => isPulseBoardPath(path) !== boardDocument;

rememberMarket(window.location.href);
window.addEventListener("popstate", () => {
  rememberMarket(window.location.href);
  if (pushing) return;
  stopScrollRestoration();
  saveReadingPosition(activeUrl, activeEntry);
  try { previousPath = new URL(activeUrl, window.location.origin).pathname; } catch { previousPath = null; }
  activeUrl = readingUrl();
  activeEntry = window.history.state?.kstockEntry ?? makeEntry();
  if (needsDocument(window.location.pathname)) {
    window.location.reload();
    return;
  }
  window.history.replaceState({ ...window.history.state, kstockEntry: activeEntry }, "");
  returning = true;
});
window.addEventListener("pagehide", () => saveReadingPosition(readingUrl(), activeEntry));

/** The in-app page the last navigate() left, or null when this document opened directly. */
export function previousInternalPath(): string | null { return previousPath; }

export function navigationSnapshot() { return { url: activeUrl, entry: activeEntry, returning }; }

export function navigate(path: string): void {
  stopScrollRestoration();
  // Cancel an in-flight smooth scroll before saving the outgoing entry.
  window.scrollTo({ top: window.scrollY, left: window.scrollX, behavior: "instant" as ScrollBehavior });
  activeUrl = readingUrl();
  saveReadingPosition(activeUrl, activeEntry);
  path = resolvedBrowsingUrl(moversForContext(path, window.location.pathname));
  if (needsDocument(new URL(path, window.location.href).pathname)) {
    window.location.assign(path);
    return;
  }
  const entry = makeEntry();
  previousPath = window.location.pathname;
  window.history.pushState({ kstockEntry: entry }, "", path);
  // Update before the synthetic pop event so it cannot save the old scroll for
  // the newly created entry. Other route consumers still receive popstate.
  activeUrl = readingUrl();
  activeEntry = entry;
  returning = false;
  pushing = true;
  window.dispatchEvent(new PopStateEvent("popstate"));
  pushing = false;
}

export function useRoute(): string {
  const [route, setRoute] = useState(() => ({ path: window.location.pathname }));

  useEffect(() => {
    const onPopState = () => setRoute({ path: window.location.pathname });
    window.addEventListener("popstate", onPopState);
    return () => window.removeEventListener("popstate", onPopState);
  }, []);

  return route.path;
}

export function Link({
  to,
  className,
  children,
  style,
  "aria-label": ariaLabel,
  "aria-current": ariaCurrent,
  title,
  tabIndex,
  onClick,
  "data-quote": quote,
}: {
  to: string;
  className?: string;
  children: ReactNode;
  /** For the handful of callers whose link color is computed from data rather than
   * fixed in the stylesheet — an index tile tinted by whether it is up or down. */
  style?: CSSProperties;
  "aria-label"?: string;
  "aria-current"?: "page";
  title?: string;
  tabIndex?: number;
  /** Runs before navigation (analytics); it cannot cancel the navigation. */
  onClick?: () => void;
  /** Quote colour convention for what the link shows (see quoteTone.css). */
  "data-quote"?: "us" | "kr";
}) {
  // Another site (a menu entry such as WRECKFANG) opens in a new tab, outside the router.
  const external = /^https?:\/\//.test(to);
  const handleClick = (event: MouseEvent<HTMLAnchorElement>) => {
    onClick?.();
    if (external) return;
    if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
    event.preventDefault();
    navigate(to);
  };

  const base = to.split("?", 1)[0];
  const isViewState = to.includes("?") && (serviceForPath(base) || base === "/discussion-explorer"
    || ["/desk", "/global", "/community/kr", "/community/global", "/community/property"].includes(base));
  return (
    <a href={to} target={external ? "_blank" : undefined} rel={external ? "noopener noreferrer" : isViewState ? "nofollow" : undefined} className={className} style={style} aria-label={ariaLabel} aria-current={ariaCurrent} title={title} tabIndex={tabIndex} data-quote={quote} onClick={handleClick}>
      {children}
    </a>
  );
}
