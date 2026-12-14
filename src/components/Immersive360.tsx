import { useCallback, useEffect, useRef, useState } from "react";
import { Glasses, Smartphone, Orbit, X, Compass, Film } from "lucide-react";
import TripReel, { type Shot } from "./TripReel";

/**
 * "Try It Before Use" viewer. No third-party 3D library: one WebGL shader draws an equirectangular texture.
 *  - 360° Look : mouse drag, touch drag, wheel / pinch zoom, optional device-motion (gyroscope) steering, hotspots that fly to each view.
 *  - AR View   : the rear camera is the background and the photo hangs in the room like a window; turn your phone and it stays put (device-motion AR preview).
 *  - VR View   : side-by-side stereoscopic split-screen for a cardboard-style headset, steered by head motion.
 * If the property or place has a real equirectangular panorama we use it. Otherwise the supplied photos are laid out on a ring around you (one photo per direction),
 * and the viewer says so: that is a preview built from photos, not a 360° capture.
 */
export interface ImmersiveProps { title: string; photos: string[]; labels?: string[]; panorama?: string; onClose: () => void; kind?: "room" | "place" }
type Mode = "look" | "ar" | "vr";
const W = 4096, H = 2048, D2R = Math.PI / 180;

const VS = "attribute vec2 p;varying vec2 uv;void main(){uv=p*.5+.5;gl_Position=vec4(p,0.,1.);}";
const FS = `precision highp float;varying vec2 uv;uniform sampler2D tex;uniform float yaw,pitch,fov,aspect;uniform float ar;
void main(){vec2 q=uv*2.-1.;q.x*=aspect;float f=tan(fov*.5);vec3 d=normalize(vec3(q.x*f,q.y*f,-1.));
float cp=cos(pitch),sp=sin(pitch);d=vec3(d.x,d.y*cp-d.z*sp,d.y*sp+d.z*cp);
float cy=cos(yaw),sy=sin(yaw);d=vec3(d.x*cy+d.z*sy,d.y,-d.x*sy+d.z*cy);
float lon=atan(d.x,-d.z),lat=asin(clamp(d.y,-1.,1.));vec2 t=vec2(lon/6.2831853+.5,.5-lat/3.1415927);vec4 c=texture2D(tex,t);
if(ar>.5){float inside=step(abs(lon),.62)*step(abs(lat),.42);gl_FragColor=vec4(c.rgb*inside,inside);}else gl_FragColor=vec4(c.rgb,1.);}`;

function loadImage(src: string): Promise<HTMLImageElement> {
  return new Promise((res, rej) => { const i = new Image(); i.crossOrigin = "anonymous"; i.onload = () => res(i); i.onerror = () => rej(new Error("image failed")); i.src = src; });
}
/** photos on a ring (or the panorama as is) -> one equirectangular canvas / image */
async function buildEquirect(photos: string[], panorama?: string): Promise<{ src: TexImageSource; real: boolean; yaws: number[] }> {
  if (panorama) { try { return { src: await loadImage(panorama), real: true, yaws: [] }; } catch { /* fall through to the photo ring */ } }
  const imgs: HTMLImageElement[] = []; for (const p of photos) { try { imgs.push(await loadImage(p)); } catch { /* skip photos that do not load */ } if (imgs.length >= 6) break; }
  if (!imgs.length) throw new Error("No photo could be loaded for the preview.");
  const cv = document.createElement("canvas"); cv.width = W; cv.height = H; const g = cv.getContext("2d")!;
  const bg = imgs[0]; const sc = Math.max(W / bg.width, H / bg.height);
  try { (g as CanvasRenderingContext2D & { filter: string }).filter = "blur(28px) brightness(.55)"; } catch { /* old Safari: no canvas filter */ }
  g.drawImage(bg, (W - bg.width * sc) / 2, (H - bg.height * sc) / 2, bg.width * sc, bg.height * sc);
  (g as CanvasRenderingContext2D & { filter: string }).filter = "none"; g.fillStyle = "rgba(0,0,0,.25)"; g.fillRect(0, 0, W, H);
  const n = imgs.length; const yaws: number[] = []; const pw = Math.min(W * 0.26, (W / n) * 0.94);
  imgs.forEach((im, k) => {
    const yaw = (360 / n) * k; yaws.push(yaw); const cx = ((yaw / 360 + 0.5) % 1) * W; const ph = Math.min(H * 0.62, pw * (im.height / im.width)); const w = ph * (im.width / im.height);
    for (const off of [0, -W, W]) g.drawImage(im, cx - w / 2 + off, H / 2 - ph / 2, w, ph);
  });
  return { src: cv, real: false, yaws };
}

export default function Immersive360({ title, photos, labels = [], panorama, onClose, kind = "room" }: ImmersiveProps) {
  const cv = useRef<HTMLCanvasElement>(null); const video = useRef<HTMLVideoElement>(null); const wrap = useRef<HTMLDivElement>(null);
  const st = useRef({ yaw: 0, pitch: 0, fov: 85 * D2R, mode: "look" as Mode, motion: false, base: null as null | { a: number; b: number; g: number }, off: { yaw: 0, pitch: 0 }, target: null as number | null });
  const spots = useRef<(HTMLButtonElement | null)[]>([]); const yawsRef = useRef<number[]>([]);
  const [tour, setTour] = useState(false); const [mode, setMode] = useState<Mode>("look"); const [err, setErr] = useState(""); const [ready, setReady] = useState(false); const [real, setReal] = useState(false); const [yaws, setYaws] = useState<number[]>([]);
  const [motion, setMotion] = useState(false); const [motionMsg, setMotionMsg] = useState(""); const [camErr, setCamErr] = useState(""); const [xr, setXr] = useState(false);
  st.current.mode = mode;

  useEffect(() => { try { (navigator as Navigator & { xr?: { isSessionSupported(m: string): Promise<boolean> } }).xr?.isSessionSupported("immersive-vr").then(setXr).catch(() => setXr(false)); } catch { /* no WebXR */ } }, []);

  useEffect(() => {
    let dead = false; let raf = 0; const canvas = cv.current; if (!canvas) return; setErr(""); setReady(false);
    const gl = (canvas.getContext("webgl", { premultipliedAlpha: true, alpha: true }) || canvas.getContext("experimental-webgl")) as WebGLRenderingContext | null;
    if (!gl) { setErr("This browser can't draw the 3D view (WebGL is off). The photo gallery still works."); return; }
    const sh = (t: number, s: string) => { const o = gl.createShader(t)!; gl.shaderSource(o, s); gl.compileShader(o); return o; };
    const pr = gl.createProgram()!; gl.attachShader(pr, sh(gl.VERTEX_SHADER, VS)); gl.attachShader(pr, sh(gl.FRAGMENT_SHADER, FS)); gl.linkProgram(pr); gl.useProgram(pr);
    const buf = gl.createBuffer(); gl.bindBuffer(gl.ARRAY_BUFFER, buf); gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]), gl.STATIC_DRAW);
    const loc = gl.getAttribLocation(pr, "p"); gl.enableVertexAttribArray(loc); gl.vertexAttribPointer(loc, 2, gl.FLOAT, false, 0, 0);
    const U = (n: string) => gl.getUniformLocation(pr, n);
    const tex = gl.createTexture(); gl.bindTexture(gl.TEXTURE_2D, tex);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    let loaded = false;
    buildEquirect(photos, panorama).then((r) => {
      if (dead) return;
      try { gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false); gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, r.src); loaded = true; setReal(r.real); yawsRef.current = r.yaws; setYaws(r.yaws); setReady(true); }
      catch { setErr("This photo host doesn't allow 3D viewing in your browser (cross-origin). Use the photo gallery instead."); }
    }).catch((e) => !dead && setErr(e instanceof Error ? e.message : "Could not load the preview."));

    const draw = () => {
      raf = requestAnimationFrame(draw); const s = st.current; const dpr = Math.min(2, window.devicePixelRatio || 1);
      const w = Math.floor(canvas.clientWidth * dpr), h = Math.floor(canvas.clientHeight * dpr); if (canvas.width !== w || canvas.height !== h) { canvas.width = w; canvas.height = h; }
      if (s.target != null) { let dy = s.target - s.yaw; dy = Math.atan2(Math.sin(dy), Math.cos(dy)); s.yaw += dy * 0.12; if (Math.abs(dy) < 0.002) s.target = null; }
      const yaw = s.yaw + (s.motion ? s.off.yaw : 0), pitch = Math.max(-1.4, Math.min(1.4, s.pitch + (s.motion ? s.off.pitch : 0)));
      gl.clearColor(0, 0, 0, 0); gl.clear(gl.COLOR_BUFFER_BIT); if (!loaded) return;
      gl.uniform1f(U("ar"), s.mode === "ar" ? 1 : 0); gl.uniform1f(U("yaw"), yaw); gl.uniform1f(U("pitch"), pitch); gl.uniform1f(U("fov"), s.fov);
      if (s.mode === "vr") { const half = Math.floor(w / 2); for (const [k, x] of [[-1, 0], [1, half]] as const) { gl.viewport(x, 0, half, h); gl.uniform1f(U("aspect"), half / h); gl.uniform1f(U("yaw"), yaw + k * 0.035); gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4); } }
      else { gl.viewport(0, 0, w, h); gl.uniform1f(U("aspect"), w / h); gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4); }
      /* hotspot labels follow their direction on screen (lat 0, lon = ring yaw) */
      const f = Math.tan(s.fov / 2); const asp = canvas.clientWidth / Math.max(1, canvas.clientHeight); const cp = Math.cos(pitch), sp = Math.sin(pitch);
      spots.current.forEach((el, i) => {
        if (!el) return; const lon = (yawsRef.current[i] ?? 0) * D2R + yaw; const cx = Math.sin(lon), cz = -Math.cos(lon);
        const camY = cz * sp, camZ = cz * cp; const vis = s.mode === "look" && camZ < -0.05;
        const nx = vis ? cx / -camZ / (f * asp) : 9; const ny = vis ? camY / -camZ / f : 9;
        el.style.display = vis && Math.abs(nx) < 1.05 && Math.abs(ny) < 1.05 ? "block" : "none"; el.style.left = `${50 + nx * 50}%`; el.style.top = `${50 - ny * 50}%`;
      });
    };
    draw();
    return () => { dead = true; cancelAnimationFrame(raf); try { gl.deleteTexture(tex); } catch { /* context lost */ } };
  }, [photos.join("|"), panorama]); // eslint-disable-line react-hooks/exhaustive-deps

  /* drag, wheel, pinch */
  useEffect(() => {
    const el = wrap.current; if (!el) return; const s = st.current; const ptr = new Map<number, { x: number; y: number }>(); let pinch = 0;
    const down = (e: PointerEvent) => { if ((e.target as HTMLElement).closest("button")) return; el.setPointerCapture?.(e.pointerId); ptr.set(e.pointerId, { x: e.clientX, y: e.clientY }); s.target = null; };
    const move = (e: PointerEvent) => {
      const p = ptr.get(e.pointerId); if (!p) return; const dx = e.clientX - p.x, dy = e.clientY - p.y; p.x = e.clientX; p.y = e.clientY;
      if (ptr.size === 2) { const [a, b] = [...ptr.values()]; const d = Math.hypot(a.x - b.x, a.y - b.y); if (pinch) s.fov = Math.max(35 * D2R, Math.min(110 * D2R, s.fov * (pinch / d))); pinch = d; return; }
      const k = s.fov / (el.clientHeight || 600); s.yaw += dx * k; s.pitch = Math.max(-1.2, Math.min(1.2, s.pitch + dy * k));
    };
    const up = (e: PointerEvent) => { ptr.delete(e.pointerId); pinch = 0; };
    const wheel = (e: WheelEvent) => { e.preventDefault(); s.fov = Math.max(35 * D2R, Math.min(110 * D2R, s.fov * (1 + Math.sign(e.deltaY) * 0.06))); };
    el.addEventListener("pointerdown", down); el.addEventListener("pointermove", move); el.addEventListener("pointerup", up); el.addEventListener("pointercancel", up); el.addEventListener("wheel", wheel, { passive: false });
    return () => { el.removeEventListener("pointerdown", down); el.removeEventListener("pointermove", move); el.removeEventListener("pointerup", up); el.removeEventListener("pointercancel", up); el.removeEventListener("wheel", wheel); };
  }, []);

  /* device motion (gyroscope) */
  const onOrient = useCallback((e: DeviceOrientationEvent) => {
    const s = st.current; if (e.alpha == null || e.beta == null) return; if (!s.base) s.base = { a: e.alpha, b: e.beta, g: e.gamma ?? 0 };
    s.off.yaw = (e.alpha - s.base.a) * D2R; s.off.pitch = (e.beta - s.base.b) * D2R * 0.9;
  }, []);
  const enableMotion = async () => {
    try {
      const DOE = window.DeviceOrientationEvent as unknown as { requestPermission?: () => Promise<string> };
      if (typeof DOE?.requestPermission === "function") { const r = await DOE.requestPermission(); if (r !== "granted") { setMotionMsg("Motion permission was denied. Drag to look around instead."); return; } }
      if (!("DeviceOrientationEvent" in window)) { setMotionMsg("This device has no motion sensor. Drag to look around instead."); return; }
      st.current.base = null; window.addEventListener("deviceorientation", onOrient); st.current.motion = true; setMotion(true); setMotionMsg("");
    } catch { setMotionMsg("Couldn't start motion tracking on this device. Drag to look around instead."); }
  };
  const disableMotion = () => { window.removeEventListener("deviceorientation", onOrient); st.current.motion = false; st.current.off = { yaw: 0, pitch: 0 }; setMotion(false); };
  useEffect(() => () => window.removeEventListener("deviceorientation", onOrient), [onOrient]);

  /* AR camera */
  useEffect(() => {
    let stream: MediaStream | null = null; let dead = false;
    if (mode === "ar") {
      setCamErr("");
      navigator.mediaDevices?.getUserMedia({ video: { facingMode: { ideal: "environment" } }, audio: false }).then((m) => { if (dead) { m.getTracks().forEach((t) => t.stop()); return; } stream = m; if (video.current) { video.current.srcObject = m; void video.current.play().catch(() => undefined); } })
        .catch(() => setCamErr("Camera access was blocked, so the AR preview can't show your room. Allow the camera, or use 360° Look."));
      if (!st.current.motion) void enableMotion();
    }
    if (mode === "vr") { void wrap.current?.requestFullscreen?.().catch(() => undefined); try { void (screen.orientation as ScreenOrientation & { lock?: (o: string) => Promise<void> }).lock?.("landscape").catch(() => undefined); } catch { /* not supported */ } if (!st.current.motion) void enableMotion(); }
    return () => { dead = true; stream?.getTracks().forEach((t) => t.stop()); };
  }, [mode]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => () => { disableMotion(); try { if (document.fullscreenElement) void document.exitFullscreen(); } catch { /* ignore */ } }, []); // eslint-disable-line react-hooks/exhaustive-deps

  const fly = (deg: number) => { st.current.target = -deg * D2R; };
  const nav = (m: Mode, Icon: typeof Orbit, label: string) => (<button type="button" onClick={() => setMode(m)} aria-pressed={mode === m} className={`flex items-center gap-1 rounded-full px-3 py-1.5 text-xs font-extrabold ${mode === m ? "bg-white text-slate-900" : "bg-white/15 text-white"}`}><Icon size={14} />{label}</button>);
  return (
    <div className="fixed inset-0 z-[80] flex flex-col bg-black" role="dialog" aria-label={`Try it before use: ${title}`} data-testid="immersive-viewer">
      <div className="flex items-center justify-between gap-2 px-3 py-2 text-white"><div className="min-w-0"><div className="truncate text-sm font-extrabold">Try It Before Use · {title}</div><div className="text-[11px] text-white/70">{real ? "360° panorama" : "Preview built from photos — not a 360° capture"}{xr ? " · headset supported" : ""}</div></div>
        <button type="button" onClick={onClose} aria-label="Close preview" className="rounded-full bg-white/15 p-2"><X size={18} /></button></div>
      <div className="flex flex-wrap items-center gap-2 px-3 pb-2">{nav("look", Orbit, "360° Look")}{nav("ar", Smartphone, "AR View")}{nav("vr", Glasses, "VR View")}<button type="button" onClick={() => setTour((v) => !v)} aria-pressed={tour} data-testid="video-tour" className={`flex items-center gap-1 rounded-full px-3 py-1.5 text-xs font-extrabold ${tour ? "bg-white text-slate-900" : "bg-white/15 text-white"}`}><Film size={14} />Video Tour</button>
        <button type="button" onClick={motion ? disableMotion : enableMotion} aria-pressed={motion} className={`ml-auto flex items-center gap-1 rounded-full px-3 py-1.5 text-xs font-bold ${motion ? "bg-emerald-500 text-white" : "bg-white/15 text-white"}`}><Compass size={14} />{motion ? "Motion on" : "Use device motion"}</button></div>
      <div ref={wrap} className="relative min-h-0 flex-1 touch-none select-none overflow-hidden" style={{ cursor: "grab" }}>
        {tour && <div className="absolute inset-0 z-20 flex items-center justify-center overflow-y-auto bg-black/90 p-3"><div className="w-full max-w-3xl"><TripReel title={title} autoPlay shots={photos.map((src, i): Shot => ({ src, kicker: kind === "room" ? "ROOM TOUR" : "DESTINATION", title: labels[i] || title, caption: i === 0 ? `Welcome to ${title}` : title }))} /></div></div>}
        <video ref={video} playsInline muted className={`absolute inset-0 h-full w-full object-cover ${mode === "ar" ? "" : "hidden"}`} />
        <canvas ref={cv} className="absolute inset-0 h-full w-full" aria-label="Interactive 3D preview. Drag to look around." />
        {mode === "vr" && <div className="pointer-events-none absolute inset-y-0 left-1/2 w-px bg-white/30" />}
        {labels.concat(yaws.map((_, i) => `View ${i + 1}`)).slice(0, Math.max(yaws.length, 0)).map((l, i) => (<button key={i} ref={(el) => { spots.current[i] = el; }} type="button" onClick={() => fly(yaws[i] ?? 0)} className="absolute hidden -translate-x-1/2 -translate-y-1/2 rounded-full bg-white/90 px-3 py-1 text-[11px] font-extrabold text-slate-900 shadow">{l}</button>))}
        {!ready && !err && <div className="absolute inset-0 flex items-center justify-center text-sm font-semibold text-white">Preparing your preview…</div>}
        {err && <div className="absolute inset-x-4 top-1/3 rounded-2xl bg-white p-4 text-center text-sm font-semibold text-slate-900">{err}</div>}
        {camErr && mode === "ar" && <div className="absolute inset-x-4 bottom-4 rounded-xl bg-amber-100 p-3 text-xs font-semibold text-amber-900">{camErr}</div>}
      </div>
      <div className="space-y-1.5 px-3 py-2 text-white">
        {yaws.length > 1 && mode === "look" && <div className="flex flex-wrap gap-1.5">{yaws.map((y, i) => (<button key={i} type="button" onClick={() => fly(y)} className="rounded-full bg-white/15 px-3 py-1 text-[11px] font-bold">{labels[i] || `View ${i + 1}`}</button>))}</div>}
        <p className="text-[11px] text-white/70">{mode === "look" ? "Drag or swipe to look around. Pinch or scroll to zoom." : mode === "ar" ? "Point your camera around the room: the photo stays fixed in space as you turn. Motion tracking needs a phone or tablet." : "Put your phone in a cardboard-style headset. Turn your head to look around."}{motionMsg ? ` ${motionMsg}` : ""}</p>
      </div>
    </div>
  );
}
