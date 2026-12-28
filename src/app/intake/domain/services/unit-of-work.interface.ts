/**
 * Agrupa varias escrituras de repositorio en una sola unidad atómica.
 *
 * El callback `work` debe ser síncrono: los puertos comparten la conexión sqlite
 * del proceso y la transacción no puede quedar abierta mientras se espera I/O
 * (firma, hashing). Si `work` lanza, se revierte todo lo escrito dentro de la
 * unidad. Las unidades anidadas se apoyan en la transacción externa.
 */
export interface IUnitOfWork {
  run<T>(work: () => T): T;
}
