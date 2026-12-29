import { describe, expect, it } from "vitest";

import { parseIsoDate, type CalendarDate } from "@/lib/dates";

import { goalsCarry, goalStatus, goalsReserve, type Goal, type GoalPeriod } from "./schedule";

const d = (text: string) => parseIsoDate(text) as CalendarDate;
const PAY_DAYS = [15, 30];
const period = (slot: 1 | 2, year: number, month: number, startsOn: string, nextPayOn: string) =>
  ({ pay: { year, month, slot }, startsOn: d(startsOn), nextPayOn: d(nextPayOn) }) as GoalPeriod;
// La quincena del 15 de diciembre de 2026 (llega el martes 15; la próxima, el miércoles 30).
const DEC_15 = period(1, 2026, 12, "2026-12-15", "2026-12-30");

// Viaje: 1.200.000 para el 30 de junio de 2027, aportando cada quincena: 14 aportes.
const goal = (overrides: Partial<Goal> = {}): Goal => ({
  id: "viaje",
  name: "Viaje",
  target: 1_200_000,
  targetDate: d("2027-06-30"),
  contribution: null,
  split: "half",
  createdOn: d("2026-12-15"),
  saved: 0,
  moves: [],
  ...overrides,
});
const status = (g: Goal, today: string, p: GoalPeriod | null = DEC_15, payDays = PAY_DAYS) =>
  goalStatus(g, d(today), payDays, p);

describe("goalStatus", () => {
  it("con fecha, divide la meta entre los aportes y aparta el de esta quincena", () => {
    const s = status(goal(), "2026-12-21");
    expect(s.plan).toBe(85_715);
    expect(s.slotsLeft).toBe(14);
    expect(s.reserve).toBe(85_715);
    expect(s.state).toBe("good");
    expect(s.dots).toEqual({ total: 14, contributed: 0, setAside: 1 });
  });

  it("aportar lo de la quincena deja de apartarlo y llena un punto", () => {
    const s = status(
      goal({ saved: 85_715, moves: [{ on: d("2026-12-16"), amount: 85_715 }] }),
      "2026-12-21",
    );
    expect(s.reserve).toBe(0);
    expect(s.now).toBe(85_715);
    expect(s.dots).toEqual({ total: 14, contributed: 1, setAside: 0 });
  });

  it("aportar de más baja el aporte de las quincenas que siguen", () => {
    const next = period(2, 2026, 12, "2026-12-30", "2027-01-15");
    const s = status(
      goal({ saved: 300_000, moves: [{ on: d("2026-12-16"), amount: 300_000 }] }),
      "2026-12-31",
      next,
    );
    expect(s.needed).toBe(69_231); // 900.000 entre 13 aportes
    expect(s.reserve).toBe(69_231);
    expect(s.state).toBe("good");
  });

  it("si se salta aportes, sube el sugerido: ámbar pasado el 10 %", () => {
    const feb = period(2, 2027, 2, "2027-02-26", "2027-03-15");
    const s = status(goal(), "2027-03-01", feb);
    expect(s.slotsLeft).toBe(9);
    expect(s.needed).toBe(133_334);
    expect(s.state).toBe("regular");
  });

  it("con la fecha cerca y el sugerido en más del doble, coral", () => {
    const may = period(1, 2027, 5, "2027-05-14", "2027-05-28");
    const s = status(goal({ saved: 100_000 }), "2027-05-20", may);
    expect(s.slotsLeft).toBe(4);
    expect(s.needed).toBe(275_000);
    expect(s.state).toBe("bad");
  });

  it("con la fecha pasada sin llegar: coral, y sigue apartando al ritmo del plan", () => {
    const jun = period(2, 2027, 6, "2027-06-30", "2027-07-15");
    const s = status(goal({ saved: 600_000 }), "2027-07-05", jun);
    expect(s.passed).toBe(true);
    expect(s.state).toBe("bad");
    expect(s.left).toBe(600_000);
    expect(s.reserve).toBe(85_715);
  });

  it("cumplida: verde, todos los puntos y no aparta nada", () => {
    const s = status(goal({ saved: 1_250_000 }), "2027-07-05", null);
    expect(s.done).toBe(true);
    expect(s.state).toBe("good");
    expect(s.reserve).toBe(0);
    expect(s.dots).toEqual({ total: 14, contributed: 14, setAside: 0 });
  });

  it("sin fecha: aporte fijo, verde, y un punto por aporte", () => {
    const s = status(
      goal({ targetDate: null, contribution: 50_000, target: 300_000, saved: 100_000 }),
      "2026-12-21",
    );
    expect(s.state).toBe("good");
    expect(s.reserve).toBe(50_000);
    expect(s.dots).toEqual({ total: 6, contributed: 2, setAside: 1 });
  });

  it("el aporte no pasa de lo que falta", () => {
    const s = status(
      goal({ targetDate: null, contribution: 50_000, target: 300_000, saved: 280_000 }),
      "2026-12-21",
    );
    expect(s.reserve).toBe(20_000);
  });

  it("si sale de la segunda quincena, la primera no aparta", () => {
    const s = status(goal({ split: "second" }), "2026-12-21");
    expect(s.reserve).toBe(0);
    expect(s.slotsLeft).toBe(7);
    expect(s.plan).toBe(171_429); // 1.200.000 entre los 7 pagos del 30
  });

  it("un retiro devuelve lo que falta, sin cambiar lo aportado en la quincena", () => {
    const s = status(
      goal({
        saved: 50_000,
        moves: [
          { on: d("2026-12-16"), amount: 85_715 },
          { on: d("2026-12-18"), amount: -35_715 },
        ],
      }),
      "2026-12-21",
    );
    expect(s.now).toBe(85_715);
    expect(s.left).toBe(1_150_000);
    expect(s.reserve).toBe(0);
  });

  it("con pago mensual, cada pago es un aporte", () => {
    const monthly = period(1, 2026, 12, "2026-12-30", "2027-01-29");
    const s = status(goal({ createdOn: d("2026-12-30") }), "2026-12-31", monthly, [30]);
    expect(s.slotsLeft).toBe(7);
    expect(s.reserve).toBe(171_429);
  });
});

describe("goalsReserve", () => {
  it("suma el aporte de cada meta por separado", () => {
    const withDate = goal({ saved: 85_715, moves: [{ on: d("2026-12-16"), amount: 85_715 }] });
    const noDate = goal({ id: "colchon", targetDate: null, contribution: 50_000 });
    expect(goalsReserve([withDate, noDate], d("2026-12-21"), PAY_DAYS, DEC_15)).toBe(50_000);
  });
});

describe("goalsCarry", () => {
  const fixedGoal = (id: string, contribution: number, overrides: Partial<Goal> = {}) =>
    goal({ id, targetDate: null, contribution, ...overrides });
  const carry = (goals: Goal[], available: number) =>
    goalsCarry(goals, d("2026-12-30"), PAY_DAYS, DEC_15, available).map((row) => [
      row.goal.id,
      row.amount,
    ]);
  const trip = fixedGoal("viaje", 90_000);
  const bike = fixedGoal("moto", 40_000);

  it("pasa lo separado que nadie aportó; lo ya aportado no se repite", () => {
    expect(carry([trip, bike], 80_000)).toEqual([
      ["viaje", 90_000],
      ["moto", 40_000],
    ]);
    const done = { saved: 90_000, moves: [{ on: d("2026-12-15"), amount: 90_000 }] };
    expect(carry([fixedGoal("viaje", 90_000, done), bike], 0)).toEqual([["moto", 40_000]]);
  });

  it("si se gastó de más, solo pasa lo que quedó", () => {
    expect(carry([trip, bike], -30_000)).toEqual([
      ["viaje", 90_000],
      ["moto", 10_000],
    ]);
    expect(carry([trip, bike], -400_000)).toEqual([]);
  });

  it("si el pago se demora, el aporte de esos días cuenta para la quincena que sigue abierta", () => {
    const late = { saved: 90_000, moves: [{ on: d("2026-12-31"), amount: 90_000 }] };
    expect(status(fixedGoal("viaje", 90_000, late), "2027-01-02").reserve).toBe(0);
  });
});
