import { useThree } from "@react-three/fiber";
import { createContext, useContext, useEffect, useState } from "react";
import { acquireChizitoAssets, releaseChizitoAssets, type ChizitoAssets } from "./assets";

export const ChizitoAssetsContext = createContext<ChizitoAssets | null>(null);

/** Materiales compartidos; solo dentro de la escena ya cargada. */
export function useChizitoAssets(): ChizitoAssets {
  const assets = useContext(ChizitoAssetsContext);
  if (!assets) throw new Error("useChizitoAssets: falta ChizitoAssetsContext.Provider");
  return assets;
}

/**
 * Genera (o toma del cache) las texturas y materiales. Espera dos frames antes
 * de arrancar para que el loader llegue a pintarse: la generación bloquea el
 * hilo principal unos cientos de ms.
 */
export function useLoadChizitoAssets(): ChizitoAssets | null {
  const gl = useThree((s) => s.gl);
  const [assets, setAssets] = useState<ChizitoAssets | null>(null);

  useEffect(() => {
    let cancelled = false;
    let acquired = false;
    let raf2 = 0;
    const raf1 = requestAnimationFrame(() => {
      raf2 = requestAnimationFrame(() => {
        if (cancelled) return;
        acquired = true;
        setAssets(acquireChizitoAssets(gl.capabilities.getMaxAnisotropy()));
      });
    });
    return () => {
      cancelled = true;
      cancelAnimationFrame(raf1);
      cancelAnimationFrame(raf2);
      if (acquired) releaseChizitoAssets();
    };
  }, [gl]);

  return assets;
}
