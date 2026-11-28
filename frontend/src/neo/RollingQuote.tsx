import { useEffect, useRef, useState, type CSSProperties } from "react";

const ROLL_MS = 900;
const magnitude = (text: string) => Number(text.replace(/[^\d.]/g, "")) || 0;
const reducedMotion = () => typeof matchMedia === "function" && matchMedia("(prefers-reduced-motion: reduce)").matches;

type Roll = { from: string; to: string; up: boolean; tick: "up" | "down"; revision: number };

/** A quote that rolls only the digits that changed when a fresh price arrives.
 *  The first value, a hidden tab and reduced motion never roll. */
export default function RollingQuote({ text, tick }: { text: string; tick?: "up" | "down" }) {
  const previous = useRef(text);
  const revision = useRef(0);
  const [roll, setRoll] = useState<Roll | null>(null);
  const tickRef = useRef(tick);
  tickRef.current = tick;

  useEffect(() => {
    const from = previous.current;
    previous.current = text;
    if (from === text || !/\d/.test(from) || !/\d/.test(text) || document.hidden || reducedMotion()) {
      if (from !== text) setRoll(null);
      return;
    }
    const up = magnitude(text) >= magnitude(from);
    const id = ++revision.current;
    setRoll({ from, to: text, up, tick: tickRef.current === "down" || tickRef.current === "up" ? tickRef.current : up ? "up" : "down", revision: id });
    const timer = window.setTimeout(() => setRoll(current => current?.revision === id ? null : current), ROLL_MS + 260);
    return () => window.clearTimeout(timer);
  }, [text]);

  if (!roll || roll.to !== text) return <span className="rq">{text}</span>;

  const chars = Array.from(roll.to), old = Array.from(roll.from), offset = old.length - chars.length;
  return <span className={`rq rq--rolling rq--${roll.tick}`} key={roll.revision}>
    <span className="rq-text">{text}</span>
    <span className="rq-reel" aria-hidden="true">{chars.map((char, index) => {
      const before = old[index + offset];
      if (!/\d/.test(char)) return <span className="rq-char" key={index}>{char}</span>;
      if (before === char) return <span className="rq-char" key={index}>{char}</span>;
      const target = Number(char);
      let digits: string[];
      if (before == null || !/\d/.test(before)) digits = roll.up ? [" ", char] : [char, " "];
      else {
        const start = Number(before), steps = roll.up ? (target - start + 10) % 10 : (start - target + 10) % 10;
        const run = Array.from({ length: steps + 1 }, (_, step) => String((start + (roll.up ? step : -step) + 10) % 10));
        digits = roll.up ? run : run.reverse();
      }
      const travel = (digits.length - 1) / digits.length * 100;
      const style = {
        "--rq-from": roll.up ? "0%" : `-${travel}%`,
        "--rq-to": roll.up ? `-${travel}%` : "0%",
        "--rq-delay": `${index * 18}ms`,
      } as CSSProperties;
      return <span className="rq-char" key={index}>
        <span className="rq-ghost">{char}</span>
        <span className="rq-strip" style={style}>{digits.map((digit, row) => <span key={row}>{digit}</span>)}</span>
      </span>;
    })}</span>
  </span>;
}
