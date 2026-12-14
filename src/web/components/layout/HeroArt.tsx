import { useId } from "react";

/** Decorative orbits behind the screen heading. */
export function HeroArt() {
  const thermal = useId();
  return (
    <div className="hero-art" aria-hidden="true">
      <svg viewBox="0 0 520 330" preserveAspectRatio="xMidYMid meet">
        <defs>
          <radialGradient id={thermal}>
            <stop offset="0" stopColor="#d78a50" stopOpacity=".72" />
            <stop offset=".36" stopColor="#9d5949" stopOpacity=".48" />
            <stop offset=".68" stopColor="#397c91" stopOpacity=".45" />
            <stop offset="1" stopColor="#173c54" stopOpacity="0" />
          </radialGradient>
        </defs>
        <circle className="thermal" fill={`url(#${thermal})`} cx="350" cy="110" r="175" />
        <circle className="orbit" cx="350" cy="110" r="130" />
        <circle className="orbit" cx="350" cy="110" r="182" />
        <ellipse className="orbit-dash" cx="350" cy="110" rx="230" ry="85" transform="rotate(-24 350 110)" />
        <path className="orbit" d="M82 270 C170 170 228 36 365 47 S475 140 510 175" />
        <path className="orbit-dash" d="M115 15 C210 100 300 230 490 270" />
        <circle className="node-hot" cx="228" cy="112" r="3.3" />
        <circle className="node" cx="365" cy="47" r="3" />
        <circle className="node" cx="490" cy="270" r="2.5" />
      </svg>
    </div>
  );
}
