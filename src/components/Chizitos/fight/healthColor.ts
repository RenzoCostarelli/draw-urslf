/** Color de la vida (y del daño): verde llena, amarilla a la mitad, roja al final. */
export const healthColor = (value: number) => `hsl(${Math.round(120 * Math.min(Math.max(value, 0), 1))} 72% 44%)`;
