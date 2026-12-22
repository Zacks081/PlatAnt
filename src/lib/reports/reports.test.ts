import { describe, expect, it } from "vitest";

import {
  antSummary,
  closingBreakdown,
  consumptionByCategory,
  consumptionTotal,
  moneyFlows,
  monthBounds,
  rangeLabel,
  type PocketBalance,
  type ReportMovement,
} from "./reports";

const cat = (name: string, isAnt = false) => ({ id: name, name, icon: null, isAnt });
const fees = cat("Comisiones y cargos");

function move(overrides: Partial<ReportMovement>): ReportMovement {
  return {
    amount: 10_000,
    kind: "expense",
    origin: "manual",
    occurredOn: "2026-12-16",
    fixedDueOn: null,
    parentId: null,
    from: "account",
    to: null,
    category: cat("Comida"),
    ...overrides,
  };
}

const coffee = (amount = 5_000, from: ReportMovement["from"] = "cash") =>
  move({ amount, from, category: cat("Café") });

describe("consumo por categoría", () => {
  it("suma los gastos de cada categoría y lo que fue con tarjeta", () => {
    const rows = consumptionByCategory([
      move({ amount: 30_000 }),
      move({ amount: 20_000, from: "cash" }),
      move({ amount: 50_000, from: "credit_card" }),
      move({ amount: 8_000, category: cat("Transporte") }),
      move({ amount: 4_000, category: null }),
    ]);
    expect(rows).toEqual([
      { id: "Comida", name: "Comida", icon: null, amount: 100_000, card: 50_000 },
      { id: "Transporte", name: "Transporte", icon: null, amount: 8_000, card: 0 },
      { id: null, name: "Sin categoría", icon: null, amount: 4_000, card: 0 },
    ]);
  });

  it("deja fuera traslados, pagos de tarjeta, cuadres, intereses, ingresos y cobros fijos con tarjeta", () => {
    const movements = [
      move({ amount: 1_000 }),
      move({ kind: "transfer", from: "account", to: "cash", category: null }),
      move({ kind: "transfer", from: "account", to: "credit_card", category: null }),
      move({ origin: "reconciliation", category: null }),
      move({ origin: "statement", from: "credit_card", category: fees }),
      move({ kind: "income", origin: "payday", category: null }),
      move({ from: "credit_card", fixedDueOn: "2026-12-20" }),
      move({ from: "fixed_expense", fixedDueOn: "2026-12-20" }),
    ];
    expect(consumptionTotal(movements)).toBe(1_000);
  });

  it("un período sin movimientos no tiene consumo", () => {
    expect(consumptionByCategory([])).toEqual([]);
    expect(consumptionTotal([])).toBe(0);
  });
});

describe("lo que entró y salió", () => {
  it("separa el avance como plata prestada y los intereses y cargos", () => {
    const flows = moneyFlows([
      move({ kind: "income", origin: "payday", amount: 1_400_000, category: null }),
      move({ kind: "income", amount: 50_000, category: cat("Ventas") }),
      move({ amount: 30_000 }),
      move({ amount: 350_000, from: "fixed_expense", fixedDueOn: "2026-12-20" }),
      move({ amount: 200_000, from: "credit_card" }),
      move({
        kind: "transfer",
        amount: 180_000,
        from: "account",
        to: "credit_card",
        category: null,
      }),
      move({ kind: "transfer", amount: 90_000, from: "account", to: "debt", category: null }),
      move({
        kind: "transfer",
        amount: 300_000,
        from: "credit_card",
        to: "account",
        category: null,
      }),
      move({ origin: "statement", amount: 18_400, from: "credit_card", category: fees }),
      move({ amount: 6_000, category: fees, parentId: "retiro" }),
      move({ kind: "transfer", amount: 100_000, from: "account", to: "cash", category: null }),
      move({ kind: "transfer", amount: 80_000, from: "account", to: "goal", category: null }),
      move({ origin: "reconciliation", amount: 12_000, from: "cash", category: null }),
      move({ origin: "reconciliation", kind: "income", amount: 3_000, category: null }),
    ]);
    expect(flows).toEqual({
      income: 1_450_000,
      // Gasto de la cuenta, el gasto fijo, el pago de la tarjeta, el de la deuda y el costo del retiro.
      outflow: 30_000 + 350_000 + 180_000 + 90_000 + 6_000,
      borrowed: 300_000,
      fees: 18_400 + 6_000,
      unrecordedIn: 3_000,
      unrecordedOut: 12_000,
    });
  });
});

describe("gastos hormiga", () => {
  it("cuenta las compras pequeñas que se repiten tres veces en una categoría", () => {
    const summary = antSummary([coffee(), coffee(4_000), coffee(6_000, "credit_card")], 20_000);
    expect(summary).toEqual({
      total: 15_000,
      count: 3,
      categories: [{ id: "Café", name: "Café", count: 3, amount: 15_000 }],
    });
  });

  it("dos compras no son un patrón, salvo en una categoría marcada como hormiga", () => {
    expect(antSummary([coffee(), coffee()], 20_000).total).toBe(0);
    const marked = move({ amount: 7_000, category: cat("Domicilios", true) });
    expect(antSummary([marked], 20_000)).toEqual({
      total: 7_000,
      count: 1,
      categories: [{ id: "Domicilios", name: "Domicilios", count: 1, amount: 7_000 }],
    });
  });

  it("respeta el límite: lo que pasa de ese valor no cuenta", () => {
    const movements = [coffee(5_000), coffee(15_000), coffee(25_000), coffee(8_000)];
    expect(antSummary(movements, 20_000).total).toBe(28_000);
    expect(antSummary(movements, 10_000).total).toBe(0);
    expect(antSummary(movements, 30_000)).toMatchObject({ total: 53_000, count: 4 });
    const bigMarked = move({ amount: 50_000, category: cat("Domicilios", true) });
    expect(antSummary([bigMarked], 20_000).total).toBe(0);
  });

  it("deja fuera cuadres, costos de retiro, gastos fijos, intereses y traslados", () => {
    const small = { amount: 2_000, category: cat("Café") };
    const summary = antSummary(
      [
        coffee(),
        coffee(),
        move({ ...small, origin: "reconciliation" }),
        move({ ...small, parentId: "retiro" }),
        move({ ...small, fixedDueOn: "2026-12-20" }),
        move({ ...small, origin: "statement" }),
        move({ ...small, kind: "transfer", to: "cash" }),
        move({ amount: 2_000, category: fees }),
        move({ amount: 2_000, category: fees }),
        move({ amount: 2_000, category: fees }),
      ],
      20_000,
    );
    expect(summary.total).toBe(0);
  });

  it("ordena las categorías de la que más pesa a la que menos", () => {
    const taxi = (amount: number) => move({ amount, category: cat("Taxi") });
    const summary = antSummary(
      [coffee(), coffee(), coffee(), taxi(9_000), taxi(9_000), taxi(9_000)],
      20_000,
    );
    expect(summary.categories.map((row) => row.name)).toEqual(["Taxi", "Café"]);
    expect(summary).toMatchObject({ total: 42_000, count: 6 });
  });
});

describe("cómo terminó la quincena", () => {
  const pocket = (
    pocketId: string,
    kind: PocketBalance["kind"],
    balance: number,
    name = pocketId,
  ): PocketBalance => ({ pocketId, kind, name, balance });

  it("da el saldo de cada bolsillo, lo aportado a cada meta y el total", () => {
    const start = [pocket("c", "account", 500_000), pocket("v", "goal", 560_000, "Viaje")];
    const end = [
      pocket("c", "account", 412_000),
      pocket("e", "cash", 38_000),
      pocket("a", "fixed_expense", 350_000, "Arriendo"),
      pocket("i", "fixed_expense", 0, "Internet"),
      pocket("t", "credit_card", -900_000),
      pocket("d", "debt", -1_000_000),
      pocket("v", "goal", 640_000, "Viaje"),
      pocket("n", "goal", 50_000, "Nueva"),
      pocket("x", "goal", 0, "Vacía"),
    ];
    expect(closingBreakdown(start, end)).toEqual({
      account: 412_000,
      cash: 38_000,
      pockets: [{ name: "Arriendo", balance: 350_000 }],
      goals: [
        { name: "Viaje", balance: 640_000, contributed: 80_000 },
        { name: "Nueva", balance: 50_000, contributed: 50_000 },
      ],
      total: 412_000 + 38_000 + 350_000 + 640_000 + 50_000,
    });
  });
});

describe("fechas de los informes", () => {
  it("da el primer y el último día del mes", () => {
    expect(monthBounds({ year: 2027, month: 2 })).toEqual({ from: "2027-02-01", to: "2027-02-28" });
  });

  it("escribe el rango de una quincena", () => {
    expect(rangeLabel("2026-12-15", "2026-12-29", 2026)).toBe("Del 15 al 29 dic");
    expect(rangeLabel("2026-11-29", "2026-12-14", 2026)).toBe("Del 29 nov al 14 dic");
    expect(rangeLabel("2025-12-30", "2026-01-14", 2026)).toBe("Del 30 dic 2025 al 14 ene");
    expect(rangeLabel("2026-12-15", "2026-12-15", 2026)).toBe("El 15 dic");
  });
});
