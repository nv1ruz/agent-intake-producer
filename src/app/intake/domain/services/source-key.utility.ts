/** Identidad mínima de una fuente de referencia (system/type/id). */
export interface ISourceKeyInput {
  system: string;
  type: string;
  id: string;
}

/**
 * Clave estable de una referencia de fuente.
 *
 * Se serializa como JSON array: la copia persistida va a SQLite, que trunca
 * TEXT en el byte NUL, y las claves en memoria usan la misma forma para que
 * ambas sean intercambiables sin conversión.
 */
export function sourceKeyOf(ref: ISourceKeyInput): string {
  return JSON.stringify([ref.system, ref.type, ref.id]);
}
