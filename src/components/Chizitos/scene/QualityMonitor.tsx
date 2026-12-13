import { PerformanceMonitor } from "@react-three/drei";
import { useThree } from "@react-three/fiber";
import { useEffect } from "react";
import { dprFor, stepTier, type QualityTier } from "./quality";

/** Mide los fps, ajusta el nivel de calidad y aplica su resolución. */
export default function QualityMonitor({ tier, onChange }: { tier: QualityTier; onChange: (tier: QualityTier) => void }) {
  const setDpr = useThree((s) => s.setDpr);
  useEffect(() => setDpr(dprFor(tier)), [tier, setDpr]);
  return (
    <PerformanceMonitor
      // después de 3 idas y vueltas se queda en un nivel más bajo y deja de medir
      flipflops={3}
      onDecline={() => onChange(stepTier(tier, 1))}
      onIncline={() => onChange(stepTier(tier, -1))}
      onFallback={() => onChange(stepTier(tier, 1))}
    />
  );
}
