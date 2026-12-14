import { useState } from "react";
import type { ImgHTMLAttributes } from "react";

/** <img> that never leaves a blank box: if the URL is missing or fails to load it shows a soft placeholder with the alt text. */
export default function SafeImg({ src, alt = "", className = "", fallbackClass = "", ...rest }: ImgHTMLAttributes<HTMLImageElement> & { fallbackClass?: string }) {
  const [bad, setBad] = useState(false);
  if (!src || bad) return <div role="img" aria-label={alt || "Image unavailable"} data-testid="img-fallback" className={`flex items-center justify-center bg-gradient-to-br from-slate-100 to-slate-200 p-1 text-center text-[10px] font-semibold text-slate-500 ${className} ${fallbackClass}`}>{alt ? alt.slice(0, 40) : "Photo unavailable"}</div>;
  return <img src={src} alt={alt} className={className} loading="lazy" decoding="async" onError={() => setBad(true)} {...rest} />;
}
