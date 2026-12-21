/** Rutas de las deudas que no pasan por la tarjeta. La lista vive en Deudas (`DEBTS_PATH`). */
export const NEW_DEBT_PATH = "/deuda/nueva";
export const debtPath = (id: string) => `/deuda/${id}`;
export const debtEditPath = (id: string) => `/deuda/${id}/editar`;
export const debtPayPath = (id: string) => `/deuda/${id}/pagar`;
export const debtReconcilePath = (id: string) => `/deuda/${id}/cuadrar`;
