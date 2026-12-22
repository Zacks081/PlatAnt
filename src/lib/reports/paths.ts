import { formatYearMonth, type YearMonth } from "@/lib/dates";

export const REPORTS_PATH = "/informes";
export const ANT_SETTINGS_PATH = "/ajustes/hormiga";

export const periodReportPath = (periodId: string | null) =>
  periodId ? `${REPORTS_PATH}?quincena=${periodId}` : REPORTS_PATH;

export const monthReportPath = (month: YearMonth) =>
  `${REPORTS_PATH}?mes=${formatYearMonth(month)}`;
