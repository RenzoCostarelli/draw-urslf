/**
 * Catálogo de piezas: 3 formas de chizito y 4 de palito. Cada tipo se puede usar
 * varias veces en un muñeco. El primero de cada lista es el de por defecto.
 *
 * Escala: 1 unidad = 10 cm (la misma que el rig de estudio, así sombras y bias
 * se reusan sin ajustar). Un chizito fino mide ~4.5 cm; el palito corto, el de
 * todos los días, 0.65 veces eso, y el más largo (el quebrado) 0.9 veces.
 * Ninguno llega al palito largo que había antes (1.25 veces): era demasiado.
 */

export type ChizitoTypeId = "gordo" | "fino" | "corto";
export type PalitoTypeId = "corto" | "curvo" | "grueso" | "quebrado";

export interface ChizitoShape {
  /** Radio. El ancho casi no varía a lo largo. */
  radius: number;
  /** Medio largo del tramo cilíndrico (0 = esfera). */
  halfLength: number;
  /** Exponente de las puntas: 2 = media esfera, más alto = punta más chata. */
  bluntness: number;
  /** Curvatura total del eje, en radianes. */
  bend: number;
  /** Máximo de estrangulamientos leves a lo largo (los lóbulos del inflado). */
  pinches: number;
  /** Sección apenas ovalada (relativa al radio). */
  ovality: number;
  /** Ondulación suave de la superficie, relativa al radio. */
  lumpiness: number;
}

export interface ChizitoType {
  id: ChizitoTypeId;
  name: string;
  description: string;
  shape: ChizitoShape;
}

export type PalitoEnd = "redondeada" | "partida";

export interface PalitoShape {
  /** Largo total, de punta a punta. */
  length: number;
  radius: number;
  /** Curvatura total del eje, en radianes. */
  bend: number;
  /** Punta inicial (la que se clava) y punta final. */
  ends: [PalitoEnd, PalitoEnd];
  /** Quebrado: fracción del largo donde está la bisagra. */
  hinge?: number;
}

export interface PalitoType {
  id: PalitoTypeId;
  name: string;
  description: string;
  shape: PalitoShape;
}

export const CHIZITO_TYPES: Record<ChizitoTypeId, ChizitoType> = {
  gordo: {
    id: "gordo",
    name: "Gordo",
    description: "El de la bolsa. Mucha espuma: el cuerpo de casi todos.",
    shape: {
      radius: 0.15,
      halfLength: 0.12,
      bluntness: 2.4,
      bend: 0.05,
      pinches: 1,
      ovality: 0.03,
      lumpiness: 0.025,
    },
  },
  fino: {
    id: "fino",
    name: "Fino",
    description: "Más finito y liviano. Cabeza, brazo o un cuerpo ágil.",
    shape: {
      radius: 0.085,
      halfLength: 0.14,
      bluntness: 2.3,
      bend: 0.08,
      pinches: 1,
      ovality: 0.03,
      lumpiness: 0.025,
    },
  },
  corto: {
    id: "corto",
    name: "Corto",
    description: "Un pedazo. Liviano: cabeza, puño o pie.",
    shape: {
      radius: 0.085,
      halfLength: 0.05,
      bluntness: 2.2,
      bend: 0.03,
      pinches: 0,
      ovality: 0.03,
      lumpiness: 0.025,
    },
  },
};

/** Largo de un chizito fino (4.5 cm): la medida de referencia de los palitos. */
const CHIZITO_LENGTH =
  2 * (CHIZITO_TYPES.fino.shape.radius + CHIZITO_TYPES.fino.shape.halfLength);

export const PALITO_TYPES: Record<PalitoTypeId, PalitoType> = {
  corto: {
    id: "corto",
    name: "Corto",
    description:
      "El de todos los días: una punta de fábrica y la otra quebrada.",
    shape: {
      length: CHIZITO_LENGTH * 0.65,
      radius: 0.028,
      bend: 0.02,
      ends: ["redondeada", "partida"],
    },
  },
  curvo: {
    id: "curvo",
    name: "Curvo",
    description: "Se torció en el horno. Gancho o marcha zamba.",
    shape: {
      length: CHIZITO_LENGTH * 0.85,
      radius: 0.027,
      bend: 0.5,
      ends: ["redondeada", "redondeada"],
    },
  },
  grueso: {
    id: "grueso",
    name: "Grueso",
    description: "Grisín gordo. Pesado y difícil de romper.",
    shape: {
      length: CHIZITO_LENGTH * 0.75,
      radius: 0.042,
      bend: 0.03,
      ends: ["redondeada", "redondeada"],
    },
  },
  quebrado: {
    id: "quebrado",
    name: "Quebrado",
    description: "Partido pero entero. Tiene rodilla. El más largo.",
    shape: {
      length: CHIZITO_LENGTH * 0.9,
      radius: 0.028,
      bend: 0.03,
      ends: ["redondeada", "redondeada"],
      hinge: 0.48,
    },
  },
};

export const CHIZITO_ORDER: ChizitoTypeId[] = ["gordo", "fino", "corto"];
export const PALITO_ORDER: PalitoTypeId[] = [
  "corto",
  "curvo",
  "grueso",
  "quebrado",
];

/** Tipos que cambiaron de nombre o se sacaron del catálogo (2026-12-13): para los diseños guardados. */
export const RENAMED_CHIZITOS: Record<string, ChizitoTypeId> = {
  normal: "fino",
};
export const RENAMED_PALITOS: Record<string, PalitoTypeId> = { largo: "corto" };
