export const categoryRounds = [
  [
    'Alquiler o hipoteca',
    'Expensas',
    'Colegio o universidad',
    'Prepaga u obra social',
    'Seguros',
    'Cuota de un préstamo',
    'Impuestos',
    'Cuidado de personas',
  ],
  [
    'Súper y almacén',
    'Servicios (luz, gas, agua, internet, celular)',
    'Transporte (nafta, SUBE, cochera)',
    'Hijos (ropa, actividades, útiles)',
    'Mascotas',
    'Farmacia',
    'Hogar y limpieza',
  ],
  [
    'Salidas y delivery',
    'Ropa y cuidado personal',
    'Suscripciones (streaming, apps)',
    'Deporte y hobbies',
    'Viajes y escapadas',
    'Regalos',
    'Compras online y caprichos',
  ],
] as const;

export const intro =
  '¡Hola! Soy Norte 🧭 Vamos a armar tu punto de partida: cuánto entra, en qué se va y cuánto podés apartar para tus objetivos. Con eso armamos tu presupuesto. Para hacerlo bien, buscate un momento tranquilo, un café y tus números a mano. Tenés dos opciones:\n1) Lo básico ahora\n2) Todo hoy';
import type { StageContext } from './shared';

export const confirmAmountPrompt = (question: string) =>
  `${question}\n1) Sí, está bien\n2) Corregir`;

export const amountConfirmation = (ctx: StageContext) =>
  ctx.choice(ctx.input, ['Sí, está bien', 'Corregir'], ctx.deps.extractor);
