import { useEffect, useMemo } from "react";
import * as THREE from "three";
import { RoundedBoxGeometry } from "three/addons/geometries/RoundedBoxGeometry.js";
import { WOOD_TILE_ACROSS, WOOD_TILE_ALONG } from "../assets";
import { createPlateGeometry } from "../geometry/plateGeometry";
import { useChizitoAssets } from "../useChizitoAssets";

/**
 * Tapa de la mesa: 3,2 m de largo (x) por 1,98 m (z, 18 tablas justas) y 3,5 cm
 * de espesor. Grande a propósito: los bordes caen en la niebla y no se nota que
 * el fondo es una foto plana al girar la cámara.
 */
const TABLE_LENGTH = 32;
const TABLE_DEPTH = 19.8;
const TABLE_THICKNESS = 0.35;

/**
 * Tapa con el canto redondeado y UV en unidades de la textura: las tablas
 * corren a lo largo de la mesa (x) y la veta sigue por los cantos largos. Cada
 * vértice se proyecta según el eje dominante de su normal.
 */
function createTableGeometry() {
  const geo = new RoundedBoxGeometry(TABLE_LENGTH, TABLE_THICKNESS, TABLE_DEPTH, 2, 0.04);
  geo.translate(0, -TABLE_THICKNESS / 2, 0);
  const pos = geo.getAttribute("position") as THREE.BufferAttribute;
  const nor = geo.getAttribute("normal") as THREE.BufferAttribute;
  const uv = geo.getAttribute("uv") as THREE.BufferAttribute;
  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i);
    const y = pos.getY(i);
    const z = pos.getZ(i);
    const nx = Math.abs(nor.getX(i));
    const ny = Math.abs(nor.getY(i));
    const nz = Math.abs(nor.getZ(i));
    if (ny >= nx && ny >= nz) uv.setXY(i, z / WOOD_TILE_ACROSS, x / WOOD_TILE_ALONG);
    else if (nz >= nx) uv.setXY(i, y / WOOD_TILE_ACROSS, x / WOOD_TILE_ALONG);
    else uv.setXY(i, z / WOOD_TILE_ACROSS, y / WOOD_TILE_ALONG);
  }
  return geo;
}

/** Mesa del cumpleaños: tablas de madera barnizada y el plato de cartón (el ring). */
export default function PartyTable() {
  const { table, plate } = useChizitoAssets();
  const tableGeometry = useMemo(() => createTableGeometry(), []);
  const plateGeometry = useMemo(() => createPlateGeometry(), []);
  useEffect(
    () => () => {
      tableGeometry.dispose();
      plateGeometry.dispose();
    },
    [tableGeometry, plateGeometry],
  );

  return (
    <>
      <mesh geometry={tableGeometry} material={table} receiveShadow />
      <mesh geometry={plateGeometry} material={plate} castShadow receiveShadow />
    </>
  );
}
