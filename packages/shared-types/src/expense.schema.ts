import { z } from "zod";
import {
  amountSchema,
  conceptSchema,
  customSourceSchemas,
  entryResponseFields,
} from "./finance-entry.schema";

export const RECURRING_EXPENSE_SOURCES = {
  housing: 'Alquiler / vivienda',
  school: 'Colegio',
  health: 'Prepaga / salud',
  loans: 'Préstamos',
  utilities: 'Servicios',
  insurance: 'Seguros',
  family_support: 'Ayuda a familiares',
  subscriptions: 'Suscripciones',
  building_fees: 'Expensas',
  taxes: 'Impuestos',
  caregiving: 'Cuidado de personas',
  groceries: 'Súper y almacén',
  transport: 'Transporte',
  children: 'Hijos',
  pets: 'Mascotas',
  pharmacy: 'Farmacia',
  household: 'Hogar y limpieza',
  dining_delivery: 'Salidas y delivery',
  clothing_personal_care: 'Ropa y cuidado personal',
  sports_hobbies: 'Deporte y hobbies',
  trips: 'Viajes y escapadas',
  gifts: 'Regalos',
  online_shopping: 'Compras online y caprichos',
  uncategorized: 'Sin categoría',
} as const;

export const ONE_TIME_EXPENSE_SOURCES = {
  clothing: 'Compra de ropa',
  gift: 'Regalo',
  family_help: 'Ayuda familiar',
  occasional_health: 'Salud ocasional',
  maintenance: 'Reparación / mantenimiento',
  travel_leisure: 'Viaje / salida',
  technology: 'Tecnología / electrónica',
  taxes_fees: 'Trámite / impuesto',
  uncategorized: 'Sin categoría',
} as const;

export const FIXED_EXPENSE_SOURCES = {
  ...RECURRING_EXPENSE_SOURCES,
  ...ONE_TIME_EXPENSE_SOURCES,
} as const;

const fixedExpenseSources = Object.keys(FIXED_EXPENSE_SOURCES) as [
  keyof typeof FIXED_EXPENSE_SOURCES,
  ...(keyof typeof FIXED_EXPENSE_SOURCES)[],
];

const sourceSchema = z.union(
  [
    z.object({ kind: z.enum(fixedExpenseSources) }),
    ...customSourceSchemas,
  ],
  { error: "Seleccioná una categoría." },
);

export const ExpenseDraftSchema = z.object({
  concept: conceptSchema,
  source: sourceSchema,
  amount: amountSchema,
  currency: z.enum(["ARS", "USD"]),
  recurring: z.boolean(),
});
export const ExpenseMutationResponseSchema = z.object({
  ...entryResponseFields,
  effectiveMonth: z.iso.date(),
  endMonth: z.iso.date().nullable(),
});
export type ExpenseDraft = z.output<typeof ExpenseDraftSchema>;
