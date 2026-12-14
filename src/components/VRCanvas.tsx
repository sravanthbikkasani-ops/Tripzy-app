import { Suspense, useEffect, useMemo, useState } from "react";
import { Canvas } from "@react-three/fiber";
import { XR, createXRStore } from "@react-three/xr";
import { BackSide, SRGBColorSpace, TextureLoader, type Texture } from "three";

function usePanoTexture(url: string): Texture | null {
  const [tex, setTex] = useState<Texture | null>(null);
  useEffect(() => {
    let dead = false; const loader = new TextureLoader(); loader.setCrossOrigin("anonymous");
    loader.load(url, (t) => { if (dead) return; t.colorSpace = SRGBColorSpace; setTex(t); }, undefined, () => { if (!dead) setTex(null); });
    return () => { dead = true; };
  }, [url]);
  return tex;
}
function Sphere({ url }: { url: string }) {
  const tex = usePanoTexture(url);
  if (!tex) return null;
  return <mesh scale={[-1, 1, 1]}><sphereGeometry args={[20, 64, 48]} /><meshBasicMaterial map={tex} side={BackSide} /></mesh>;
}

/** Lazy-loaded WebXR scene: equirectangular panorama on the inside of a sphere. Heavy (three + xr), so it is split out of the main bundle. */
export default function VRCanvas({ panoramaUrl, onSessionEnd }: { panoramaUrl: string; onSessionEnd?: () => void }) {
  const store = useMemo(() => createXRStore({ emulate: false }), []);
  useEffect(() => store.subscribe((s) => { if (!s.session) onSessionEnd?.(); }), [store, onSessionEnd]);
  return (
    <div className="space-y-2">
      <div className="h-72 overflow-hidden rounded-2xl bg-slate-900 sm:h-96">
        <Canvas camera={{ position: [0, 0, 0.01], fov: 75 }} gl={{ antialias: true }}>
          <XR store={store}><Suspense fallback={null}><Sphere url={panoramaUrl} /></Suspense></XR>
        </Canvas>
      </div>
      <button type="button" onClick={() => void store.enterVR()} className="rounded-full bg-indigo-700 px-4 py-2 text-sm font-bold text-white">Enter VR</button>
    </div>
  );
}
