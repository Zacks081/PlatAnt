import { ChevronRight } from "lucide-react";
import Link from "next/link";

import { formatMoney } from "@/lib/money";
import { openApp } from "@/lib/movements/data";
import { getCurrentAnts } from "@/lib/reports/data";
import { REPORTS_PATH } from "@/lib/reports/paths";

/** Aviso de Inicio cuando la quincena ya tiene gastos hormiga. Lleva a Informes. */
export async function AntNotice({ startsOn }: { startsOn: string }) {
  const { user, db } = await openApp();
  const ants = await getCurrentAnts(db, user, startsOn);
  const top = ants.categories[0];
  if (!top) return null;
  const money = (amount: number) => formatMoney(amount, { currency: user.currency });
  return (
    <Link
      href={REPORTS_PATH}
      className="flex flex-col gap-2 rounded-[28px] bg-card px-5 py-[18px] outline-none focus-visible:ring-3 focus-visible:ring-ring/50 active:bg-secondary"
    >
      <span className="flex items-center justify-between gap-3 text-[13px] text-muted-foreground">
        Gastos hormiga
        <ChevronRight aria-hidden="true" className="size-[18px]" />
      </span>
      <p>
        Llevas <b>{money(ants.total)}</b> en compras pequeñas esta quincena. La que más pesa es{" "}
        <b>{top.name}</b>: {top.count === 1 ? "1 vez" : `${top.count} veces`}.
      </p>
    </Link>
  );
}
