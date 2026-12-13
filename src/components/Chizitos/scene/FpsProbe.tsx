import { useFrame, useThree } from "@react-three/fiber";
import { useMemo, useRef, type RefObject } from "react";
import type { QualityTier } from "./quality";

/**
 * Medidor de fps liviano (el panel de r3f-perf costaba ~12 ms por cuadro en
 * una gráfica integrada): cuenta cuadros y escribe el texto directo en un
 * elemento HTML dos veces por segundo, sin re-render. Muestra también el nivel
 * de calidad automático y qué GPU está usando el navegador (en una notebook con
 * gráficos híbridos, Chrome suele elegir la integrada).
 */

/**
 * Nombre corto de la GPU. "ANGLE (NVIDIA, NVIDIA GeForce RTX 3060 Laptop GPU
 * (0x00002520) Direct3D11 vs_5_0 ps_5_0, D3D11)" → "NVIDIA GeForce RTX 3060
 * Laptop GPU". Las integradas (sin número de modelo) se marcan.
 */
function gpuName(gl: WebGLRenderingContext | WebGL2RenderingContext) {
  const info = gl.getExtension("WEBGL_debug_renderer_info");
  const raw = info ? String(gl.getParameter(info.UNMASKED_RENDERER_WEBGL)) : "";
  const angle = /^ANGLE \((.*)\)$/.exec(raw);
  const fields = angle ? angle[1].split(", ") : [raw];
  const name = (fields[1] ?? fields[0])
    .replace(/\(0x[0-9a-f]+\)/i, "")
    .replace(/\s*(Direct3D|vs_\d|OpenGL|Vulkan|Metal).*$/i, "")
    .replace(/\((TM|R)\)/gi, "")
    .replace(/\s+/g, " ")
    .trim();
  if (!name) return "GPU desconocida";
  const integrated = /^(AMD Radeon Graphics|Intel)/i.test(name);
  return integrated ? `${name} (integrada)` : name;
}

const TIER_LABEL: Record<QualityTier, string> = { alta: "calidad alta", media: "calidad media", baja: "calidad baja" };

export default function FpsProbe({ target, tier }: { target: RefObject<HTMLElement | null>; tier: QualityTier }) {
  const gl = useThree((s) => s.gl);
  const gpu = useMemo(() => gpuName(gl.getContext()), [gl]);
  const frames = useRef(0);
  const since = useRef(0);

  useFrame(() => {
    frames.current++;
    const now = performance.now();
    if (since.current === 0) since.current = now;
    const elapsed = now - since.current;
    if (elapsed < 500) return;
    const fps = Math.round((frames.current * 1000) / elapsed);
    frames.current = 0;
    since.current = now;
    target.current?.setAttribute("data-level", fps >= 55 ? "bien" : fps >= 30 ? "regular" : "mal");
    target.current?.replaceChildren(`${fps} fps · ${TIER_LABEL[tier]}\n${gpu}`);
  });
  return null;
}
