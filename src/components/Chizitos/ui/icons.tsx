import type { ReactNode } from "react";

/** Íconos de la interfaz: trazo de 24 px, del color del texto. */
function Svg({ children, size = 20 }: { children: ReactNode; size?: number }) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={1.8}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden
    >
      {children}
    </svg>
  );
}

/** Lápiz chico: cambiar el nombre. */
export const IconPencil = () => (
  <Svg size={15}>
    <path d="M16.5 3.5a2.1 2.1 0 0 1 3 3L8 18l-4 1 1-4z" />
  </Svg>
);

/** Signo de pregunta en un círculo: la ayuda de los controles. */
export const IconHelp = () => (
  <Svg>
    <circle cx="12" cy="12" r="9" />
    <path d="M9.6 9.4a2.5 2.5 0 0 1 4.8.9c0 1.7-2.4 2.2-2.4 3.8" />
    <circle cx="12" cy="17" r="0.9" fill="currentColor" stroke="none" />
  </Svg>
);

/** Flecha del puntero: herramienta Seleccionar. */
export const IconSelect = () => (
  <Svg>
    <path d="M5 3.5 18.5 10l-6 1.8-2.6 5.7z" />
    <path d="m12.6 11.9 4.9 4.9" />
  </Svg>
);

export const IconRotate = () => (
  <Svg>
    <path d="M20.5 12a8.5 8.5 0 1 1-2.5-6" />
    <path d="M20.5 3.5V9H15" />
  </Svg>
);

export const IconMirror = () => (
  <Svg>
    <path d="M12 2.5v2M12 8v2M12 13.5v2M12 19v2.5" />
    <path d="M8.5 7 3 12l5.5 5z" />
    <path d="M15.5 7 21 12l-5.5 5z" />
  </Svg>
);

export const IconUndo = () => (
  <Svg>
    <path d="M9 14 4 9l5-5" />
    <path d="M4 9h10.5a5.5 5.5 0 0 1 0 11H11" />
  </Svg>
);

export const IconRedo = () => (
  <Svg>
    <path d="m15 14 5-5-5-5" />
    <path d="M20 9H9.5a5.5 5.5 0 0 0 0 11H13" />
  </Svg>
);

export const IconRemove = () => (
  <Svg>
    <path d="M4 7h16" />
    <path d="M9.5 7V4.5h5V7" />
    <path d="M6.5 7l1 13h9l1-13" />
    <path d="M10 11v5M14 11v5" />
  </Svg>
);

export const IconPlay = () => (
  <Svg>
    <path d="M7 4.5v15l12-7.5z" />
  </Svg>
);

export const IconEdit = () => (
  <Svg>
    <path d="M12 20h8.5" />
    <path d="M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4z" />
  </Svg>
);

export const IconStats = () => (
  <Svg>
    <path d="M4 20V11" />
    <path d="M10 20V5" />
    <path d="M16 20v-6" />
    <path d="M21 20H3" />
  </Svg>
);

export const IconMenu = () => (
  <Svg>
    <path d="M4 6.5h16M4 12h16M4 17.5h16" />
  </Svg>
);

export const IconCollapse = () => (
  <Svg>
    <path d="m11 17-5-5 5-5" />
    <path d="m18 17-5-5 5-5" />
  </Svg>
);

export const IconClose = () => (
  <Svg>
    <path d="M18 6 6 18M6 6l12 12" />
  </Svg>
);

export const IconSoundOn = () => (
  <Svg>
    <path d="M11 5 6 9H3v6h3l5 4z" />
    <path d="M15.5 8.5a5 5 0 0 1 0 7" />
    <path d="M18.5 5.5a9.5 9.5 0 0 1 0 13" />
  </Svg>
);

export const IconSoundOff = () => (
  <Svg>
    <path d="M11 5 6 9H3v6h3l5 4z" />
    <path d="m22 9-6 6M16 9l6 6" />
  </Svg>
);

export const IconDice = () => (
  <Svg>
    <rect x="3.5" y="3.5" width="17" height="17" rx="3.5" />
    <circle cx="8.5" cy="8.5" r="1.1" fill="currentColor" stroke="none" />
    <circle cx="15.5" cy="15.5" r="1.1" fill="currentColor" stroke="none" />
    <circle cx="12" cy="12" r="1.1" fill="currentColor" stroke="none" />
  </Svg>
);

export const IconPlus = () => (
  <Svg>
    <path d="M12 5v14M5 12h14" />
  </Svg>
);

export const IconWalk = () => (
  <Svg>
    <circle cx="6" cy="19" r="2" />
    <circle cx="18" cy="5" r="2" />
    <path d="M8 19h8.5a3.5 3.5 0 0 0 0-7h-9a3.5 3.5 0 0 1 0-7H16" />
  </Svg>
);

// ---------- Modos ----------

export const IconDesign = () => (
  <Svg>
    <path d="m14.5 4 5.5 5.5" />
    <path d="M17 1.5 22.5 7 9 20.5 3 22l1.5-6z" />
  </Svg>
);

export const IconFree = () => (
  <Svg>
    <rect x="2" y="7" width="20" height="11" rx="5.5" />
    <path d="M7.5 10.5v4M5.5 12.5h4" />
    <circle cx="15.5" cy="11.5" r="0.9" fill="currentColor" stroke="none" />
    <circle cx="17.5" cy="13.8" r="0.9" fill="currentColor" stroke="none" />
  </Svg>
);

/** Guante de boxeo (relleno, a diferencia de los otros: toma el color del texto). */
export const IconFight = () => (
  <svg width={20} height={20} viewBox="0 0 24 24" fill="currentColor" aria-hidden>
    <path d="M19 16V6h3v10zM12 4H7S2 4 2 8v6c0 1.77 1 2.76 2.07 3.31A3.996 3.996 0 0 1 8 14h3v2H8a2 2 0 0 0-2 2a2 2 0 0 0 2 2h5c4 0 4-4 4-4V6s-1-2-5-2" />
  </svg>
);

export const IconAnatomy = () => (
  <Svg>
    <circle cx="12" cy="5" r="2.5" />
    <path d="M12 7.5V15M7 10.5h10M12 15l-3.5 6M12 15l3.5 6" />
  </Svg>
);

export const IconPieces = () => (
  <Svg>
    <rect x="3.5" y="3.5" width="7" height="7" rx="1.5" />
    <rect x="13.5" y="3.5" width="7" height="7" rx="1.5" />
    <rect x="3.5" y="13.5" width="7" height="7" rx="1.5" />
    <rect x="13.5" y="13.5" width="7" height="7" rx="1.5" />
  </Svg>
);
