import * as THREE from "three";
import type { PalitoEnd, PalitoShape } from "../model/catalog";
import { clamp, createNoise3, mulberry32 } from "../model/rng";

/**
 * Geometría procedural de un palito: un tubo apenas torcido sobre un arco, con
 * el radio irregular y dos tipos de punta:
 * - "redondeada": la punta de fábrica, una cúpula chata cubierta de corteza.
 * - "partida": la corteza termina en un borde dentado y aparece la miga.
 *
 * El palito va desde el origen (punta inicial, la que se clava) hacia +Y.
 * UV: u a lo largo (0 → 1), v alrededor (con un desfase al azar por pieza).
 * Grupos: 0 = corteza (material del palito), 1 = miga de las puntas partidas.
 */

const RADIAL = 20;
const BODY_STEP = 0.012;
const DOME_RINGS = 6;
const DOME_BLUNT = 2.6;

const CRUST_EDGE = new THREE.Color("#c98d4c");
const CRUMB = new THREE.Color("#f3e2b8");
const WHITE = new THREE.Color("#ffffff");

export interface PalitoSegment {
  geometry: THREE.BufferGeometry;
  /** Centro de la punta final, en espacio local. */
  end: THREE.Vector3;
  /** Dirección del eje en la punta final. */
  endTangent: THREE.Vector3;
  /**
   * Borde de la punta final hacia el que se cierra la bisagra al rotar en +Z local:
   * el pivote va sobre ese borde para que los dos tramos no se atraviesen.
   */
  endSide: THREE.Vector3;
  length: number;
  radius: number;
  /**
   * Un pedazo de un tramo (palito partido) se dibuja desde su propio origen:
   * esto lo lleva a su lugar sobre el arco del tramo entero.
   */
  offset: THREE.Vector3;
  /** Giro alrededor de Z local que acompaña a `offset`. */
  angle: number;
}

interface SegmentOptions {
  length: number;
  radius: number;
  bend: number;
  ends: [PalitoEnd, PalitoEnd];
  seed: number;
  vOffset: number;
}

interface PieceOptions extends SegmentOptions {
  /** Dónde empieza el pedazo sobre el tramo (unidades): el ruido sigue igual que en el entero. */
  sOffset: number;
  /** Largo del tramo entero (para las UV). */
  fullLength: number;
}

interface Ring {
  s: number;
  rho: number;
  jag: -1 | 0 | 1;
}

export interface PalitoBuild {
  /** Tramo hasta la bisagra (o el único), si queda algo de él. */
  first: PalitoSegment | null;
  /** Tramo después de la bisagra (quebrado), si queda algo de él. */
  second: PalitoSegment | null;
  /** Marco de la bisagra: pivote sobre el borde, desfase y orientación del segundo tramo. */
  hinge: { pivot: THREE.Vector3; offset: THREE.Vector3; align: THREE.Quaternion } | null;
}

const UP = new THREE.Vector3(0, 1, 0);
const EPS = 1e-4;

/**
 * Pedazo [u0, u1] (fracciones) de un tramo: una pieza más corta con la misma
 * curva, partida en los cortes, que se coloca sobre el arco del tramo entero.
 */
function createPiece(o: SegmentOptions, u0: number, u1: number): PalitoSegment {
  const kappa = o.bend / o.length;
  const s0 = u0 * o.length;
  const piece = createSegment({
    ...o,
    length: o.length * (u1 - u0),
    bend: o.bend * (u1 - u0),
    ends: [u0 > EPS ? "partida" : o.ends[0], u1 < 1 - EPS ? "partida" : o.ends[1]],
    sOffset: s0,
    fullLength: o.length,
  });
  if (Math.abs(kappa) < 1e-6) piece.offset.set(0, s0, 0);
  else piece.offset.set((1 - Math.cos(kappa * s0)) / kappa, Math.sin(kappa * s0) / kappa, 0);
  // la tangente del arco en s0 es Y girado −κ·s0 alrededor de Z
  piece.angle = -kappa * s0;
  return piece;
}

/**
 * Uno o dos tramos (el quebrado tiene dos, unidos por la bisagra). `span` es el
 * pedazo que queda de un palito partido, en fracciones del largo; el quebrado
 * se parte siempre por la bisagra, así que cada pedazo cae de un solo lado.
 */
export function createPalito(shape: PalitoShape, seed: number, span: [number, number] = [0, 1]): PalitoBuild {
  const rng = mulberry32(seed);
  const vOffset = rng();
  const { length, radius, bend, ends, hinge } = shape;
  const [s0, s1] = span;
  if (hinge === undefined) {
    return { first: createPiece({ length, radius, bend, ends, seed, vOffset }, s0, s1), second: null, hinge: null };
  }
  const a: SegmentOptions = { length: length * hinge, radius, bend: bend * hinge, ends: [ends[0], "partida"], seed, vOffset };
  const b: SegmentOptions = {
    length: length * (1 - hinge),
    radius,
    bend: bend * (1 - hinge),
    ends: ["partida", ends[1]],
    seed: seed + 1,
    vOffset: vOffset + 0.37,
  };
  const first = s0 < hinge - EPS ? createPiece(a, s0 / hinge, Math.min(s1, hinge) / hinge) : null;
  const second =
    s1 > hinge + EPS ? createPiece(b, (Math.max(s0, hinge) - hinge) / (1 - hinge), (s1 - hinge) / (1 - hinge)) : null;
  if (!second) return { first, second: null, hinge: null };

  // el marco de la bisagra sale del primer tramo entero (aunque no se dibuje)
  const full = first && s0 < EPS && s1 >= hinge - EPS ? first : createPiece(a, 0, 1);
  const frame = {
    pivot: full.end.clone().addScaledVector(full.endSide, full.radius),
    offset: new THREE.Vector3(),
    align: new THREE.Quaternion().setFromUnitVectors(UP, full.endTangent),
  };
  frame.offset.copy(full.end).sub(frame.pivot);
  if (full !== first) full.geometry.dispose();
  return { first, second, hinge: frame };
}

function createSegment(o: PieceOptions): PalitoSegment {
  const { length: L, radius: r, bend, ends, seed, vOffset, sOffset, fullLength } = o;
  const noise = createNoise3(seed);
  const kappa = bend / L;
  const domeLen = 0.75 * r;
  const jagMax = 0.5 * r;
  const bodyStart = ends[0] === "redondeada" ? domeLen : jagMax;
  const bodyEnd = L - (ends[1] === "redondeada" ? domeLen : jagMax);

  // ---------- Eje: arco en el plano XY + un temblor leve ----------
  const center = new THREE.Vector3();
  const tangent = new THREE.Vector3();
  const b1 = new THREE.Vector3(0, 0, 1); // fuera del plano del arco
  const b2 = new THREE.Vector3(); // dentro del plano, perpendicular al eje
  const frame = (s: number) => {
    const a = kappa * s;
    if (Math.abs(kappa) < 1e-6) center.set(0, s, 0);
    else center.set((1 - Math.cos(a)) / kappa, Math.sin(a) / kappa, 0);
    tangent.set(Math.sin(a), Math.cos(a), 0);
    b2.set(Math.cos(a), -Math.sin(a), 0);
    const wob = 0.0025;
    const sn = s + sOffset;
    center
      .addScaledVector(b1, wob * noise(sn / 0.08, 0.5, 9.1))
      .addScaledVector(b2, wob * noise(sn / 0.08, 4.2, 1.7));
  };

  // ---------- Anillos: cúpula inicial, cuerpo, cúpula final ----------
  const rings: Ring[] = [];
  const dome = (psi: number) => ({
    axial: domeLen * Math.pow(Math.sin(psi), 2 / DOME_BLUNT),
    rho: Math.pow(Math.cos(psi), 2 / DOME_BLUNT),
  });
  if (ends[0] === "redondeada") {
    for (let j = 1; j < DOME_RINGS; j++) {
      const d = dome((Math.PI / 2) * (1 - j / DOME_RINGS));
      rings.push({ s: bodyStart - d.axial, rho: d.rho, jag: 0 });
    }
  }
  const bodyRings = Math.max(2, Math.ceil((bodyEnd - bodyStart) / BODY_STEP));
  for (let i = 0; i <= bodyRings; i++) {
    const jag = i === 0 && ends[0] === "partida" ? -1 : i === bodyRings && ends[1] === "partida" ? 1 : 0;
    rings.push({ s: bodyStart + ((bodyEnd - bodyStart) * i) / bodyRings, rho: 1, jag });
  }
  if (ends[1] === "redondeada") {
    for (let j = 1; j < DOME_RINGS; j++) {
      const d = dome((Math.PI / 2) * (j / DOME_RINGS));
      rings.push({ s: bodyEnd + d.axial, rho: d.rho, jag: 0 });
    }
  }

  const positions: number[] = [];
  const uvs: number[] = [];
  const colors: number[] = [];
  const chz: number[] = [];
  const crust: number[] = [];
  const crumb: number[] = [];
  const pushVertex = (p: THREE.Vector3, u: number, v: number, c: THREE.Color) => {
    positions.push(p.x, p.y, p.z);
    uvs.push(u, v);
    colors.push(c.r, c.g, c.b);
    chz.push(r, 0);
    return positions.length / 3 - 1;
  };

  // Desfase de la punta dentada para cada ángulo (hacia afuera del palito)
  const jagOffset = (theta: number, side: number) =>
    jagMax * clamp(0.5 + 0.6 * noise(Math.cos(theta) * 1.2 + side * 11, Math.sin(theta) * 1.2, 5.5), 0, 1);

  const p = new THREE.Vector3();
  const ringStart: number[] = [];
  const jagRims: { side: number; rim: THREE.Vector3[]; s: number }[] = [];

  for (const ring of rings) {
    frame(ring.s);
    ringStart.push(positions.length / 3);
    const rim: THREE.Vector3[] = [];
    for (let j = 0; j <= RADIAL; j++) {
      const theta = (j / RADIAL) * Math.PI * 2;
      const ct = Math.cos(theta);
      const st = Math.sin(theta);
      const sn = ring.s + sOffset;
      const lumpy = 1 + 0.045 * noise(ct * 1.6, st * 1.6, sn / 0.035) + 0.03 * noise(7.1, 3.3, sn / 0.15);
      const rr = r * ring.rho * lumpy * (ring.jag !== 0 ? 0.97 : 1);
      p.copy(center).addScaledVector(b1, ct * rr).addScaledVector(b2, st * rr);
      if (ring.jag !== 0) p.addScaledVector(tangent, ring.jag * jagOffset(theta, ring.jag + sOffset * 37));
      pushVertex(p, sn / fullLength, j / RADIAL + vOffset, WHITE);
      if (ring.jag !== 0 && j < RADIAL) rim.push(p.clone());
    }
    if (ring.jag !== 0) jagRims.push({ side: ring.jag, rim, s: ring.s });
  }

  // Cuerpo: quads entre anillos consecutivos
  for (let i = 0; i < rings.length - 1; i++) {
    const a0 = ringStart[i];
    const b0 = ringStart[i + 1];
    for (let j = 0; j < RADIAL; j++) {
      const a = a0 + j;
      const b = a0 + j + 1;
      const c = b0 + j + 1;
      const d = b0 + j;
      crust.push(a, b, c, a, c, d);
    }
  }

  // Polos de las puntas redondeadas
  if (ends[0] === "redondeada") {
    frame(0);
    const pole = pushVertex(center, sOffset / fullLength, 0.5 + vOffset, WHITE);
    const first = ringStart[0];
    for (let j = 0; j < RADIAL; j++) crust.push(pole, first + j + 1, first + j);
  }
  if (ends[1] === "redondeada") {
    frame(L);
    const pole = pushVertex(center, (sOffset + L) / fullLength, 0.5 + vOffset, WHITE);
    const last = ringStart[rings.length - 1];
    for (let j = 0; j < RADIAL; j++) crust.push(last + j, last + j + 1, pole);
  }

  // ---------- Puntas partidas: superficie de miga ----------
  const capEnds: THREE.Vector3[] = [];
  for (const { side, rim, s } of jagRims) {
    frame(s);
    const mean = rim.reduce((acc, q) => acc + q.clone().sub(center).dot(tangent), 0) / rim.length;
    const c = center.clone().addScaledVector(tangent, mean);
    capEnds[side > 0 ? 1 : 0] = c;

    const fractions = [1, 0.66, 0.33];
    const ringIdx: number[][] = [];
    fractions.forEach((f, fi) => {
      const col = fi === 0 ? CRUST_EDGE : fi === 1 ? CRUMB.clone().lerp(CRUST_EDGE, 0.15) : CRUMB;
      const idx: number[] = [];
      for (let j = 0; j < RADIAL; j++) {
        const theta = (j / RADIAL) * Math.PI * 2;
        if (f === 1) {
          idx.push(pushVertex(rim[j], 0, 0, col));
          continue;
        }
        p.copy(rim[j]).sub(c).multiplyScalar(f).add(c);
        // fractura irregular, apenas abombada
        const rough = 0.22 * noise(Math.cos(theta) * 2 + f * 3, Math.sin(theta) * 2, 17.3 + side);
        p.addScaledVector(tangent, side * r * (rough + 0.06 * (1 - f)));
        idx.push(pushVertex(p, 0, 0, col));
      }
      ringIdx.push(idx);
    });
    p.copy(c).addScaledVector(tangent, side * r * (0.1 + 0.08 * noise(3.3, 1.1, 9.9 + side)));
    const mid = pushVertex(p, 0, 0, CRUMB);

    const tri = (a: number, b: number, cc: number) =>
      side > 0 ? crumb.push(a, b, cc) : crumb.push(a, cc, b);
    for (let k = 0; k < ringIdx.length - 1; k++) {
      const out = ringIdx[k];
      const inn = ringIdx[k + 1];
      for (let j = 0; j < RADIAL; j++) {
        const j1 = (j + 1) % RADIAL;
        tri(inn[j], out[j], out[j1]);
        tri(inn[j], out[j1], inn[j1]);
      }
    }
    const inner = ringIdx[ringIdx.length - 1];
    for (let j = 0; j < RADIAL; j++) tri(mid, inner[j], inner[(j + 1) % RADIAL]);
  }

  // ---------- Armado ----------
  const geo = new THREE.BufferGeometry();
  geo.setAttribute("position", new THREE.Float32BufferAttribute(positions, 3));
  geo.setAttribute("uv", new THREE.Float32BufferAttribute(uvs, 2));
  geo.setAttribute("color", new THREE.Float32BufferAttribute(colors, 3));
  geo.setAttribute("aChz", new THREE.Float32BufferAttribute(chz, 2));
  geo.setIndex([...crust, ...crumb]);
  geo.addGroup(0, crust.length, 0);
  if (crumb.length) geo.addGroup(crust.length, crumb.length, 1);
  geo.computeVertexNormals();

  // La costura (j = 0 y j = RADIAL) comparte posición: promediar normales
  const normals = geo.getAttribute("normal") as THREE.BufferAttribute;
  const n = new THREE.Vector3();
  const m = new THREE.Vector3();
  for (const start of ringStart) {
    n.fromBufferAttribute(normals, start);
    m.fromBufferAttribute(normals, start + RADIAL);
    n.add(m).normalize();
    normals.setXYZ(start, n.x, n.y, n.z);
    normals.setXYZ(start + RADIAL, n.x, n.y, n.z);
  }
  geo.computeBoundingBox();
  geo.computeBoundingSphere();

  frame(L);
  const end = capEnds[1] ?? center.clone();
  return {
    geometry: geo,
    end,
    endTangent: tangent.clone(),
    endSide: b2.clone().negate(),
    length: L,
    radius: r,
    offset: new THREE.Vector3(),
    angle: 0,
  };
}
