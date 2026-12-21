/** Rutas de las metas de ahorro. */
export const GOALS_PATH = "/metas";
export const NEW_GOAL_PATH = "/meta/nueva";
export const goalEditPath = (id: string) => `/meta/${id}/editar`;
export const goalContributePath = (id: string) => `/meta/${id}/aportar`;
export const goalWithdrawPath = (id: string) => `/meta/${id}/sacar`;
