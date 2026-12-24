import { describe, expect, it } from "vitest";

import { formatMoney } from "@/lib/money";

import {
  amountsIn,
  closingBalancesSummary,
  closingSummary,
  questionAmounts,
  simulatePurchase,
} from "./tools";

const money = (amount: number) => formatMoney(amount);
const period = {
  available: 384_000,
  daily: 48_000,
  remainingDays: 8,
  categories: [
    { name: "Ropa", planned: 250_000, spent: 50_000 },
    { name: "Domicilios", planned: 80_000, spent: 86_000 },
    { name: "Salud", planned: null, spent: 0 },
  ],
};

describe("simular una compra", () => {
  it("dentro del tope: dice cuánto queda en la categoría y por día, sin cambiar nada", () => {
    const result = simulatePurchase(period, 150_000, "ropa", money);
    expect(result.quincena).toEqual({
      libreAntes: "$384.000",
      libreDespues: "$234.000",
      faltariaParaCubrirLaQuincena: null,
      libreParaGastarPorDiaAntes: "$48.000",
      libreParaGastarPorDiaDespues: "$29.250",
      diasHastaElPago: 8,
    });
    expect(result.categoria).toMatchObject({
      nombre: "Ropa",
      quedaDelPresupuestoAntes: "$200.000",
      quedaDelPresupuestoDespues: "$50.000",
      seSaldriaDelPresupuestoPor: null,
    });
    expect(period.available).toBe(384_000);
  });

  it("fuera del tope y de la quincena: dice por cuánto se pasaría y cuánto faltaría", () => {
    const result = simulatePurchase(period, 420_000, "Ropa", money);
    expect(result.categoria).toMatchObject({ seSaldriaDelPresupuestoPor: "$220.000" });
    expect(result.quincena.libreDespues).toBe("$0");
    expect(result.quincena.faltariaParaCubrirLaQuincena).toBe("$36.000");
    expect(result.quincena.libreParaGastarPorDiaDespues).toBe("$0");
  });

  it("en una categoría ya pasada, toda la compra queda por encima del tope", () => {
    const result = simulatePurchase(period, 20_000, "Domicilios", money);
    expect(result.categoria).toMatchObject({
      quedaDelPresupuestoAntes: "$0",
      seSaldriaDelPresupuestoPor: "$20.000",
    });
  });

  it("sin categoría o con una que no existe, solo calcula la quincena", () => {
    expect(simulatePurchase(period, 10_000, null, money).categoria).toBeNull();
    expect(simulatePurchase(period, 10_000, "Viajes", money).categoria).toEqual({
      nombre: "Viajes",
      noExiste: true,
    });
  });
});

describe("cierre de una quincena pasada", () => {
  it("una categoría por debajo del tope y otra por encima, con lo que quedó libre aparte", () => {
    const closing = closingSummary(
      {
        ...period,
        available: 120_000,
        startsOn: "2026-11-30",
        asOf: "2026-12-14",
        received: 1_400_000,
        planned: 330_000,
        spent: 136_000,
        fixedPaid: 700_000,
        reconciled: 0,
      },
      money,
    );
    expect(closing.teQuedoLibre).toBe("$120.000");
    expect(closing.teFalto).toBeNull();
    expect(closing.categorias).toEqual([
      {
        nombre: "Ropa",
        gastado: "$50.000",
        presupuesto: "$250.000",
        margenQueQuedoDelPresupuesto: "$200.000",
        seSalioDelPresupuestoPor: null,
      },
      {
        nombre: "Domicilios",
        gastado: "$86.000",
        presupuesto: "$80.000",
        margenQueQuedoDelPresupuesto: "$0",
        seSalioDelPresupuestoPor: "$6.000",
      },
    ]);
    expect(amountsIn(closing)).toContain("$200.000");
  });
});

describe("montos escritos en la pregunta", () => {
  it("entiende las formas comunes de escribir plata", () => {
    expect(questionAmounts("¿Me alcanza para unos tenis de $220.000?", money)).toEqual([
      "$220.000",
    ]);
    expect(questionAmounts("unos tenis de 220 mil", money)).toEqual(["$220.000"]);
    expect(questionAmounts("un celular de 1,5 millones", money)).toEqual(["$1.500.000"]);
    expect(questionAmounts("¿Cómo voy el 15?", money)).toEqual([]);
  });
});

describe("cómo terminó una quincena, para el asistente", () => {
  it("escribe los saldos de Informes, sin negativos en lo aportado", () => {
    const summary = closingBalancesSummary(
      {
        account: 412_000,
        cash: 38_000,
        pockets: [{ name: "Arriendo", balance: 350_000 }],
        goals: [
          { name: "Viaje", balance: 640_000, contributed: 80_000 },
          { name: "Moto", balance: 100_000, contributed: -20_000 },
        ],
        total: 1_540_000,
      },
      money,
    );
    expect(summary).toEqual({
      enLaCuenta: "$412.000",
      enEfectivo: "$38.000",
      bolsillosDeGastosFijos: [{ nombre: "Arriendo", saldo: "$350.000" }],
      metas: [
        {
          nombre: "Viaje",
          saldoAlCierre: "$640.000",
          aportadoEnLaQuincena: "$80.000",
          sacadoEnLaQuincena: null,
        },
        {
          nombre: "Moto",
          saldoAlCierre: "$100.000",
          aportadoEnLaQuincena: null,
          sacadoEnLaQuincena: "$20.000",
        },
      ],
      saldoFinal: "$1.540.000",
    });
  });
});
