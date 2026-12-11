/** Gold label of a featured menu link: a static glow copy underneath (holds the blur,
 * drawn once) and the moving gradient text on top, so a sheen frame no longer
 * re-renders two drop-shadow blurs. */
export default function GoldLabel({ text }: { text: string }) {
  return <span className="ng-gold-text"><span className="ng-gold-glow" aria-hidden="true">{text}</span><span className="ng-gold-face">{text}</span></span>;
}
