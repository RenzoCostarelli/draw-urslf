/** Raycast vacío: la pieza no recibe el mouse (fantasmas del constructor). */
export function noRaycast() {}

/** Sube por los padres hasta encontrar el id de pieza que dejó <Chizito>/<Palito>. */
export function findPartId(object: { userData: Record<string, unknown>; parent: unknown } | null): string | null {
  let current = object as { userData: Record<string, unknown>; parent: unknown } | null;
  while (current) {
    const id = current.userData?.partId;
    if (typeof id === "string") return id;
    current = current.parent as typeof current;
  }
  return null;
}
