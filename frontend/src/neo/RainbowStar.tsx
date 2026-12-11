import { useId } from "react";

const STAR = "M12 2.6c.4 0 .75.23.92.6l2.2 4.63 5.05.66c.82.1 1.15 1.12.55 1.69l-3.7 3.5.93 5.02c.15.81-.71 1.43-1.43 1.03L12 17.3l-4.52 2.43c-.72.4-1.58-.22-1.43-1.03l.93-5.02-3.7-3.5c-.6-.57-.27-1.59.55-1.69l5.05-.66 2.2-4.63c.17-.37.52-.6.92-.6Z";

/** KOSPIMAP's emblem for featured menu labels.
 * Three stacked layers (an HTML span around each SVG, since Chrome never composites SVG elements) (breathing body, still gloss, glint) inside one span: the
 * moving parts are whole layers, so their transform/opacity and the span's hue cycle
 * run on the compositor instead (the static glow sits on an inner span so the outer
 * span animates only hue-rotate, which Chrome can composite; drop-shadow cannot be) of re-laying out the SVG on every frame. */
export default function RainbowStar() {
  const id = useId().replace(/:/g, "");
  return (
    <span className="ng-rainbow-star" aria-hidden="true"><span className="ng-rainbow-star__glow">
      <span className="ng-rainbow-star__body"><svg viewBox="0 0 24 24" focusable="false">
        <defs>
          <linearGradient id={`rs-fill-${id}`} x1="3" y1="3" x2="21" y2="21" gradientUnits="userSpaceOnUse">
            <stop offset="0" stopColor="var(--star-red, #ff5f7e)" />
            <stop offset=".18" stopColor="var(--star-orange, #ffa04d)" />
            <stop offset=".36" stopColor="var(--star-yellow, #ffe066)" />
            <stop offset=".54" stopColor="var(--star-green, #5fe3a1)" />
            <stop offset=".72" stopColor="var(--star-blue, #4cb8ff)" />
            <stop offset=".88" stopColor="var(--star-violet, #8b7bff)" />
            <stop offset="1" stopColor="var(--star-pink, #e879f9)" />
          </linearGradient>
        </defs>
        <path fill={`url(#rs-fill-${id})`} d={STAR} />
      </svg></span>
      <span className="ng-rainbow-star__gloss"><svg viewBox="0 0 24 24" focusable="false">
        <defs>
          <radialGradient id={`rs-gloss-${id}`} cx="9" cy="8" r="9" gradientUnits="userSpaceOnUse">
            <stop offset="0" stopColor="#fff" stopOpacity=".75" />
            <stop offset=".55" stopColor="#fff" stopOpacity=".12" />
            <stop offset="1" stopColor="#fff" stopOpacity="0" />
          </radialGradient>
        </defs>
        <path fill={`url(#rs-gloss-${id})`} d={STAR} />
      </svg></span>
      <span className="ng-rainbow-star__glint"><svg viewBox="0 0 24 24" focusable="false">
        <path fill="#fff" d="M18.6 1.4l.5 1.5 1.5.5-1.5.5-.5 1.5-.5-1.5-1.5-.5 1.5-.5Z" />
      </svg></span>
    </span></span>
  );
}
