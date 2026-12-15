import { useState } from "react";
import type { ImgHTMLAttributes } from "react";

/** <img> that never leaves a blank box: if the URL is missing or fails to load it shows a soft placeholder with the alt text. */
export default function SafeImg({ src, alt = "", className = "", fallbackClass = "", fallbacks = [], ...rest }: ImgHTMLAttributes<HTMLImageElement> & { fallbackClass?: string; /** tried in order if `src` fails (e.g. Hotelbeds xl -> bigger -> standard) */ fallbacks?: string[] }) {
  const [bad, setBad] = useState(false); const [n, setN] = useState(0); const chain = [src, ...fallbacks].filter(Boolean) as string[]; const cur = chain[n];
  if (!cur || bad) return <div role="img" aria-label={alt || "Image unavailable"} data-testid="img-fallback" className={`flex items-center justify-center bg-gradient-to-br from-slate-100 to-slate-200 p-1 text-center text-[10px] font-semibold text-slate-500 ${className} ${fallbackClass}`}>{alt ? alt.slice(0, 40) : "Photo unavailable"}</div>;
  return <img src={cur} alt={alt} className={className} loading="lazy" decoding="async" onError={() => (n + 1 < chain.length ? setN(n + 1) : setBad(true))} {...rest} />;
}
