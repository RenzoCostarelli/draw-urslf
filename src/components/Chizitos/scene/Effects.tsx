import { EffectComposer, N8AO, SMAA, ToneMapping } from "@react-three/postprocessing";
import { ToneMappingMode } from "postprocessing";
import type { QualityTier } from "./quality";

/**
 * Postproceso:
 * - N8AO: oscuridad de contacto donde las piezas tocan el plato y donde el
 *   palito entra en el chizito (la sombra del sol no llega a ese detalle). Es
 *   lo más caro de la escena: en "high" (64 muestras por píxel) se llevaba más
 *   de la mitad del cuadro en una gráfica integrada. A media resolución y con
 *   menos muestras casi no cambia (el contacto es suave) y cuesta un cuarto.
 * - Tone mapping neutro (el composer desactiva el del renderer) y SMAA.
 *
 * Sin profundidad de campo: la de postprocessing dejaba un halo rosado y el
 * usuario pidió sacarla (2026-12-13).
 */
export default function Effects({ tier }: { tier: QualityTier }) {
  const ao = tier === "alta" ? "medium" : tier === "media" ? "performance" : null;
  return (
    <EffectComposer multisampling={0}>
      <>
        {ao && (
          <N8AO
            aoRadius={0.16}
            distanceFalloff={0.5}
            intensity={1.5}
            quality={ao}
            halfRes
          />
        )}
      </>
      <ToneMapping mode={ToneMappingMode.NEUTRAL} />
      <SMAA />
    </EffectComposer>
  );
}
