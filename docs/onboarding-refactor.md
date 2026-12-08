# **Norte — Flujo 1: Carga inicial (onboarding por bot)**

Dec 2, 2026 ·

## **Resumen**

El flujo 1 es la primera carga del usuario, hecha entera por WhatsApp. Termina cuando la persona confirma su **capacidad de ahorro mensual** como punto de partida. Ese número alimenta los flujos 2 y 3 (objetivos), que se entregan aparte.

**Qué tiene que salir de este flujo**

- Ingresos del usuario, con sus características.
- Sus categorías de gasto, cada una con su nivel (esencial, reducible o gustito).
- Un monto por categoría y un máximo en las reducibles y en los gustitos: eso es el presupuesto.
- Tarjetas y préstamos, ese mismo día o más adelante.
- La capacidad de ahorro confirmada por el usuario.

**Decisiones tomadas**

| Tema           | Decisión                                                                                                                                 |
| :------------- | :--------------------------------------------------------------------------------------------------------------------------------------- |
| Canal          | Todo por WhatsApp. El dashboard se habilita cuando el usuario confirma el cierre de la primera carga, aunque falten tarjetas o préstamos |
| Duración       | Unos 10 minutos para "lo básico"                                                                                                         |
| Dos caminos    | **Lo básico:** ingresos y las tres rondas completas, sin tarjetas ni préstamos. **Todo hoy:** lo básico más tarjetas y préstamos         |
| Presupuesto    | No se carga a mano: sale de los montos y máximos que el usuario declara por categoría                                                    |
| Confirmación   | Al final de cada etapa, el bot muestra un resumen corto y el usuario confirma o corrige                                                  |
| Cierre         | Termina con la capacidad de ahorro y la invitación a cargar el primer objetivo, nunca con un "listo"                                     |
| Interrupciones | Si se corta, al volver retoma en la misma etapa, con lo anterior guardado                                                                |

**El cálculo**

\\text{Capacidad de ahorro} \= \\text{Ingresos del mes} \- \\text{Esenciales} \- \\text{Máximo reducibles} \- \\text{Máximo gustitos}  
Es la capacidad **planificada**: la foto del punto de partida. Después, los gastos reales del mes la van mostrando contra ese plan.

## **El flujo de un vistazo**

![onboarding por WhatsApp · 7 etapas][image1]

onboarding por WhatsApp · 7 etapas

El diagrama todavía muestra "Recordame más tarde", que quedó fuera de alcance. Cada etapa termina con una confirmación del usuario. Si elige lo básico, tarjetas y préstamos se cargan otro día, sin bloquear el dashboard.

## **Etapas paso a paso**

Cada etapa trae los mensajes del bot (de referencia: el tono se puede ajustar), qué se guarda y la lógica. Los textos entre corchetes son botones.

### **Etapa 0 — Preparación e invitación**

**Para qué:** que la persona sepa qué vamos a hacer, cuánto tarda y qué tiene que tener a mano, y que elija cuándo hacerlo.

_¡Hola\! Soy Norte 🧭 Vamos a armar tu punto de partida: cuánto entra, en qué se va y cuánto podés apartar para tus objetivos. Con eso armamos tu presupuesto. Para hacerlo bien, buscate un momento tranquilo, un café y tus números a mano. Tenés dos opciones: 🟢 **Lo básico** (unos 10 minutos): tus ingresos y tus gastos. 🔵 **Todo hoy:** lo básico y además tus tarjetas y préstamos. Para esto tené a mano el último resumen de cada tarjeta y los datos de tus préstamos. \[Lo básico ahora\] \[Todo hoy\]_

**Si elige empezar:** el bot ofrece la playlist como acompañamiento, sin cortar el chat.

_Si querés, ponete esto de fondo 🎧 \[link a la playlist de Norte\] Arrancamos 👇_

**Lógica**

- "Recordame más tarde" queda fuera de alcance por ahora.
- **Si no responde a la invitación:** se insiste una sola vez a las 24 h. Si tampoco responde, no se manda nada más.
- La playlist se manda después de que elige empezar, nunca antes, para que el link no lo saque del chat. Se registra si la toca.

### **Etapa 1 — Alta y transparencia**

**Para qué:** crear la cuenta y dejar claro, antes del primer número, que Norte trabaja con lo que el usuario le cuenta.

_¿Cómo te llamo? \[nombre\]_

_Antes de arrancar, algo importante: hoy Norte no se conecta a tu banco ni a tus tarjetas. Trabaja con lo que vos le contás, y nadie puede mover tu plata desde acá. Cuanto más real sea lo que cargues, más útil va a ser lo que te devolvemos. No hay números buenos ni malos y nadie te juzga: la idea es que hagas foco y llegues a lo que te propusiste. \[Entendido, sigamos\]_

**Se guarda:** nombre, teléfono (sale de WhatsApp), moneda principal (ARS por defecto), camino elegido (básico o todo hoy), fecha y hora de inicio.

### **Etapa 2 — Ingresos**

**Para qué:** saber cuánto entra, cuándo y con qué seguridad. Es el único dato obligatorio: sin ingreso no hay capacidad de ahorro.

_Empecemos por lo que entra 💰 Contame tu ingreso principal: cuánto cobrás en mano por mes, qué día y si es fijo o cambia. Ejemplo: "1.200.000, el 5 de cada mes, fijo"_

El bot interpreta la respuesta y pregunta solo lo que falte. Después:

_¿Ya cobraste este mes? \[Sí\] \[Todavía no\] ¿Tenés algún otro ingreso? Por ejemplo: un alquiler que cobrás, honorarios, changas, aguinaldo, bonos, una cuota alimentaria. \[No, es el único\] \[Sí, sumar otro\]_

Si suma otro, el bot pide lo mismo que para el principal (cuánto, cuándo, fijo o variable) y vuelve a preguntar "¿Algún otro?" hasta que la persona diga que no.

**Confirmación de la etapa:**

_En total te entran **\$1.350.000 por mes**: · Sueldo: \$1.200.000, el día 5, fijo · Alquiler de un depto: \$150.000, variable Más aguinaldo en junio y diciembre. ¿Está bien? \[Sí\] \[Corregir\]_

**Lógica**

- Si es variable, el bot pide el monto "de un mes normal" y lo marca como variable.
- Si ya cobró, el mes en curso arranca con ese ingreso como percibido. Esto resuelve el caso de quien se registra a mitad de mes.
- Aguinaldo y bonos se cargan como ingresos esperados en su mes, nunca prorrateados como mensuales.
- Si el ingreso es en dólares, se guarda en dólares y se muestra convertido a la moneda principal.

### **Etapa 3 — Categorización en tres rondas**

**Para qué:** que el usuario elija las categorías de su vida, ya ordenadas por nivel, antes de hablar de montos. Primero se eligen todas las categorías y recién después se cargan los números (etapa 4).

**Introducción**

_Ahora vamos con lo que sale 💸 Primero elegimos tus categorías y después les ponemos números. Con esto armamos tu presupuesto. Te voy a mostrar listas. Respondé con los números de las que tengas (ejemplo: 1, 3, 4). Si falta alguna, escribila._

**Ronda 1 — 🔒 Lo que sí o sí tenés que pagar**

_Empecemos por lo que no se negocia: lo que pagás sí o sí, según tu vida._

1. Alquiler o hipoteca
2. Expensas
3. Colegio o universidad
4. Prepaga u obra social
5. Seguros
6. Cuota de un préstamo
7. Impuestos
8. Cuidado de personas (niñera, cuidado de un familiar)

**Ronda 2 — 🔽 Lo que podés reducir con tus decisiones**

_Ahora, gastos que no podés dejar pero sí achicar con tus decisiones. Por ejemplo, el súper: no es lo mismo comprar en el almacén del barrio que en un mayorista, o cambiar de marca. Elegí solo las que son parte de tu vida: esto es a tu medida, para ayudarte a vos._

1. Súper y almacén
2. Servicios (luz, gas, agua, internet, celular)
3. Transporte (nafta, SUBE, cochera)
4. Hijos (ropa, actividades, útiles)
5. Mascotas
6. Farmacia
7. Hogar y limpieza

**Ronda 3 — ✂️ Tus gustitos (sé sincero 😉)**

_Y por último, los gustitos: lo que disfrutás y que, si hiciera falta, podrías cortar. Marcá solo los tuyos, así el presupuesto tiene sentido para vos._

1. Salidas y delivery
2. Ropa y cuidado personal
3. Suscripciones (streaming, apps)
4. Deporte y hobbies
5. Viajes y escapadas
6. Regalos
7. Compras online y caprichos

**Confirmación de la etapa:**

_Tus categorías: 🔒 Alquiler, Colegio, Prepaga · 🔽 Súper, Servicios, Transporte · ✂️ Salidas, Suscripciones. ¿Así? \[Sí\] \[Corregir\]_

**Lógica**

- El nivel viene dado por la ronda donde aparece cada categoría. Si el usuario escribe una propia, queda en el nivel de esa ronda.
- Si el usuario dice que una categoría va en otro nivel ("para mí el gimnasio es esencial"), el bot la cambia sin discutir.
- A partir de la tercera categoría propia, el bot recuerda una vez que con pocas alcanza.
- Las categorías que no eligió quedan ocultas, no borradas: puede sumarlas después.
- Las listas pueden ir como lista numerada (funciona en cualquier WhatsApp) o con WhatsApp Flows, que permite casillas. Ver "Para definir con Diego".

### **Etapa 4 — Detalle por categoría**

**Para qué:** ponerle números a cada categoría elegida. Es una pregunta por categoría: el usuario contesta todo junto y el bot solo repregunta lo que falta.

_Ahora les ponemos números. Te voy a nombrar cada categoría y me contás cuánto, cada cuánto y cómo la pagás._

**En esenciales (🔒)**

_🔒 **Prepaga** (lo que sí o sí pagás): ¿cuánto y cómo la pagás? Ejemplo: "85 mil por mes, débito automático de la Visa"_

**En reducibles (🔽) y gustitos (✂️):** dos preguntas seguidas.

_✂️ **Salidas y delivery** (gustito): ¿cuánto se te va más o menos por mes, y cómo lo pagás? → "unos 60 mil, casi todo con la Master" ¿Querés ponerle un máximo por mes? \[Así está bien\] \[Bajar 10 %\] \[Otro número\]_

**Qué saca el bot de cada respuesta**

| Campo                 | Valor por defecto si no lo dice               | ¿Se repregunta?                                                                                                           |
| :-------------------- | :-------------------------------------------- | :------------------------------------------------------------------------------------------------------------------------ |
| Monto estimado        | —                                             | Sí, siempre, si falta                                                                                                     |
| Moneda                | Pesos                                         | Solo si menciona dólares                                                                                                  |
| Frecuencia            | Mensual                                       | Solo si dice otra cosa (bimestral, anual)                                                                                 |
| Fijo o variable       | Esencial: fijo. Reducible y gustito: variable | Solo en casos dudosos (por ejemplo, la luz)                                                                               |
| Medio de pago         | —                                             | Sí, si falta: \[Efectivo\] \[Transferencia\] \[Débito\] \[Tarjeta\]                                                       |
| Tarjeta               | —                                             | Si dijo tarjeta, se pide marca y banco ("Visa del Galicia") una sola vez por tarjeta; después el bot la ofrece como botón |
| Máximo (solo 🔽 y ✂️) | Igual al estimado                             | Siempre se ofrece                                                                                                         |

**Lógica**

- Si responde "no sé", el bot pide un número aproximado ("aunque sea a ojo"). Si insiste, guarda la categoría sin monto, marcada como pendiente, y no traba el flujo.
- **La diferencia entre lo que gasta y el máximo que se pone se guarda como intención declarada.** Es el primer dato de Coherencia, la North Star de Norte.
- El medio de pago se guarda siempre porque evita la doble carga cuando después se cargan los resúmenes (ver Reglas del sistema).

**Confirmación de la etapa:** el bot muestra el total por nivel ("🔒 \$520.000 · 🔽 \$330.000 · ✂️ \$200.000") y pregunta \[Sí\] \[Corregir\].

### **Etapa 5 — Tarjetas y préstamos**

**Para qué:** proyectar lo que ya está comprometido a futuro. En **Todo hoy** va después de la etapa 4\. En **Lo básico** se salta: el bot la propone al otro día ("¿Cargamos tus tarjetas? Tené a mano el resumen") con \[Ahora\] \[Más tarde\].

**Tarjetas de crédito** (se repite por cada tarjeta)

_Mandame foto o PDF del último resumen de tu Visa 📄 ¿Ya lo pagaste o está por pagar? \[Ya lo pagué\] \[Está por pagar\] ¿Gastaste con esta tarjeta desde el cierre hasta hoy? Mandame captura de los movimientos o decime más o menos cuánto._

| Situación                 | Qué carga Norte                                                                              |
| :------------------------ | :------------------------------------------------------------------------------------------- |
| Resumen ya pagado         | Solo las cuotas futuras de ese resumen, mes a mes hasta la última                            |
| Resumen por pagar         | El total del resumen como compromiso de este mes, con su vencimiento, más las cuotas futuras |
| Gastos después del cierre | Lo que muestre la captura (o el monto declarado) como parte del próximo resumen              |

Se guarda por tarjeta: marca (Visa, Master, Amex), banco, día de cierre, día de vencimiento, cuotas (detalle, cuota N de M, monto) y estado (pagado o pendiente).

**Préstamos** (se repite por cada préstamo)

_Contame de tu préstamo:_

1. ¿Cuánto pagás de cuota por mes?
2. ¿Cuántas cuotas te faltan? (o "voy por la 12 de 36")
3. ¿La cuota es siempre igual o se ajusta? \[Siempre igual\] \[Se ajusta (UVA o tasa variable)\] \[No sé\] ¿Ya pagaste la de este mes? \[Sí\] \[Todavía no\] Si tenés el plan de pagos, mandame una foto y lo cargo exacto. Si no, con esto alcanza.

| Respuesta a la pregunta 3 | Qué hace Norte                                                                     |
| :------------------------ | :--------------------------------------------------------------------------------- |
| Siempre igual             | Proyecta todas las cuotas que faltan con ese monto                                 |
| Se ajusta o no sé         | Proyecta con la cuota actual y cada mes pregunta: "¿Esta vez la cuota fue de \$X?" |

Si en la ronda 1 eligió "Cuota de un préstamo" y va por **Lo básico**, en la etapa 4 se pide solo la cuota mensual. El detalle de esta etapa se completa después.

**Confirmación de la etapa:**

_Tus tarjetas te comprometen \$X este mes y \$Y el que viene. Tu préstamo termina en marzo de 2028\. ¿Está bien? \[Sí\] \[Corregir\]_

### **Etapa 6 — Control y cierre**

**Para qué:** revisar que no falte nada, mostrar la capacidad de ahorro y que el usuario la confirme como su punto de partida. Con esa confirmación se habilita el dashboard.

**1\. ¿Falta algo?**

_Antes de cerrar: ¿seguro que no te olvidaste de nada? Esto va a ser la base de tus presupuestos y de tus proyectos. Pensá también en compromisos que no son de todos los meses pero que ya conocés: patente, seguro anual, matrícula del colegio, impuestos anuales. Si los sabés, sumalos; si no, seguimos. \[Está todo\] \[Me falta algo\]_

Si elige \[Me falta algo\], el bot pregunta qué es, lo ubica en una categoría (o crea una nueva) y vuelve a esta pantalla.

Las vacaciones o un viaje no van acá: son un objetivo y se cargan en el flujo 2/3.

**2\. ¿Alcanza?** Si los egresos superan a los ingresos, el bot no sigue como si nada:

_Ojo: con lo que cargaste, sale más de lo que entra (−\$80.000 por mes). ¿Falta algún ingreso o algún gasto quedó alto? \[Revisar ingresos\] \[Revisar gastos\] \[Es así\]_

Si elige \[Es así\], el resultado se muestra igual, con el déficit, y el primer objetivo propuesto pasa a ser equilibrar el mes.

**3\. Resultado y sello del punto de partida**

_Esta es tu foto de hoy 📸 Entra: \$1.350.000 🔒 Lo que sí o sí pagás: \$520.000 🔽 Lo que podés reducir (máximo): \$330.000 ✂️ Tus gustitos (máximo): \$200.000 **Te quedan \$300.000 por mes para tus objetivos.** Es una foto de tu punto de partida. Con lo que vayas cargando día a día la vamos a ir afinando, y siempre la podés actualizar. ¿La tomamos como tu punto de partida? \[Sí, es mi punto de partida\] \[Quiero ajustar algo\]_

**Lógica**

- \[Quiero ajustar algo\] permite volver a cualquier etapa, ofreciendo como atajo los máximos de reducibles y gustitos.
- \[Sí, es mi punto de partida\] guarda una **foto fechada** de todos los datos y de la capacidad de ahorro. Es la línea de base contra la que después se mide todo, y no se pisa cuando el usuario actualiza datos.
- Después de confirmar, se habilita el dashboard y el bot invita al flujo 2/3:

  _¡Listo tu punto de partida\! 🧭 Ya podés ver todo en tu tablero: \[link\] ¿Para qué querés usar esos \$300.000? Carguemos tu primer objetivo. \[Cargar objetivo\] \[Más tarde\]_

## **Reglas del sistema**

Valen para todo el flujo, no para una etapa en particular.

| Regla                        | Qué hace el sistema                                                                                                                                                                                                                                                                                         |
| :--------------------------- | :---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Guardar y retomar**        | Cada respuesta se guarda al instante. Si la persona vuelve, retoma en la etapa donde quedó, con lo anterior guardado. Nunca se arranca de cero                                                                                                                                                              |
| **Recordatorio si se corta** | Si no responde durante 15 minutos en medio de una etapa: "¿Seguimos donde quedamos?" \[Seguimos\]                                                                                                                                                                                                                                                         |
| **Insistencia**              | Si tampoco responde, un único mensaje a las 24 h. Después, silencio. Nunca más de dos recordatorios seguidos                                                                                                                                                                                                |
| **Confirmar por etapa**      | Cada etapa termina con un resumen de una línea y \[Sí\] \[Corregir\]. Lo confirmado queda marcado como validado por el usuario                                                                                                                                                                              |
| **Sin doble carga**          | Todo gasto con medio de pago "tarjeta" queda vinculado a esa tarjeta. Cuando se carga un resumen o una captura, el bot cruza cada movimiento con lo ya declarado (categoría, monto parecido, tarjeta) y no lo vuelve a sumar. Si hay duda, pregunta: "Esta prepaga de \$85.000, ¿es la que ya me contaste?" |
| **Pago del resumen**         | Pagar el resumen de la tarjeta no es un gasto: es la cancelación de compras ya registradas. Se guarda como tipo de movimiento "pago de tarjeta" y no se suma a ninguna categoría                                                                                                                            |
| **Mensajes fuera del flujo** | Mientras no confirme el punto de partida, el bot no hace otra cosa: si manda algo fuera del flujo (por ejemplo "café 3500"), responde "primero terminemos tu punto de partida" y repite la pregunta de la etapa                                                                                               |
| **Montos raros**             | El LLM decide si un monto parece un error de tipeo (\$12 de alquiler, \$120.000.000 de sueldo) según el contexto, con instrucciones breves en el prompt; si duda, pide confirmación antes de guardar                                                                                                      |
| **Audio**                    | Se acepta en cualquier etapa, igual que el texto                                                                                                                                                                                                                                                            |
| **Dashboard**                | Se habilita con \[Sí, es mi punto de partida\] de la etapa 6\. No antes, y no hace falta haber cargado tarjetas ni préstamos                                                                                                                                                                                |

## **Datos a guardar**

Lista de referencia para el modelo de datos. Los nombres son orientativos: Diego decide cómo los arma.

| Entidad                             | Campos                                                                                                                                                                                    |
| :---------------------------------- | :---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Usuario                             | nombre, teléfono, moneda principal, camino elegido (básico o todo hoy), etapa actual del onboarding, fecha de inicio, fecha de cierre                                                    |
| Ingreso                             | monto, moneda, tipo (fijo o variable), día de cobro, frecuencia (mensual, semestral, eventual), estado del mes (cobrado o esperado)                                                       |
| Categoría                           | nombre, nivel (esencial, reducible o gustito), estándar o propia, visible u oculta                                                                                                        |
| Gasto declarado (uno por categoría) | categoría, monto estimado, máximo (solo reducibles y gustitos), moneda, frecuencia, fijo o variable, medio de pago, tarjeta (si aplica), día de vencimiento (esenciales), pendiente sí/no |
| Tarjeta                             | marca (Visa, Master, Amex), banco, día de cierre, día de vencimiento, estado del último resumen (pagado o por pagar), monto del resumen                                                   |
| Cuota de tarjeta                    | tarjeta, descripción, cuota N de M, monto, mes en que vence                                                                                                                               |
| Préstamo                            | cuota mensual, cuotas restantes, tipo (fija o se ajusta), cuota del mes pagada sí/no, plan de pagos adjunto sí/no                                                                         |
| Punto de partida                    | fecha, copia de todos los datos de arriba al confirmar, capacidad de ahorro, totales por nivel                                                                                            |
| Intención declarada                 | categoría, gasto estimado, máximo elegido, diferencia, fecha                                                                                                                              |

## **Eventos a medir**

El experimento de enero necesita saber en qué etapa se cae la gente. Cada evento se guarda con fecha, hora y usuario.

| Evento                                         | Cuándo se registra                                                               |
| :--------------------------------------------- | :------------------------------------------------------------------------------- |
| invitacion\_enviada                            | Sale el mensaje de la etapa 0                                                    |
| camino\_elegido                                | Elige lo básico o todo hoy (guardar cuál)                                        |
| playlist\_click                                | Toca el link de la playlist                                                      |
| etapa\_iniciada / etapa\_confirmada            | Entra a cada etapa / toca \[Sí\] en su confirmación (guardar el número de etapa) |
| etapa\_corregida                               | Toca \[Corregir\]                                                                |
| onboarding\_cortado                            | Pasan 15 minutos sin respuesta en medio de una etapa                             |
| onboarding\_retomado                           | Vuelve después de un corte                                                       |
| punto\_de\_partida\_confirmado                 | Toca \[Sí, es mi punto de partida\] (guardar el tiempo total)                    |
| dashboard\_abierto                             | Abre el dashboard por primera vez                                                |
| primer\_objetivo\_iniciado                     | Entra al flujo 2/3                                                               |

Con esto sale el embudo invitación → inicio → cada etapa → punto de partida → dashboard → primer objetivo, y se ve en qué etapa se pierde más gente.

## **Decisiones de implementación**

| Tema                      | Decisión                                                                                                                                                                                                  |
| :------------------------ | :-------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Alcance                   | Las 7 etapas, ambos caminos. Fuera: "Recordame más tarde", \[Agendar otro momento\] y eventos `recordatorio_*`. Lo básico: la etapa 5 se ofrece al día siguiente con \[Ahora\] \[Más tarde\]          |
| Onboarding web            | Se reemplaza por el bot: se eliminan el formulario web y el submit de financial-onboarding                                                                                                                |
| Entrada                   | Número no vinculado: igual que hoy (link para vincular). Vinculado sin onboarding: queda en el flujo. La etapa 0 se manda apenas vincula; cualquier mensaje posterior retoma la etapa actual              |
| Usuarios existentes       | También pasan por el bot. Se conservan sus datos; el dashboard muestra "completá tu punto de partida en WhatsApp" hasta que confirmen                                                                      |
| Nombre (etapa 1)          | Se pregunta solo si no hay nombre en Clerk ni en el perfil                                                                                                                                                |
| Arquitectura              | Máquina de etapas/pasos persistida en DB. El LLM solo extrae campos de texto, audio e imágenes y redacta respuestas                                                                                       |
| Botones                   | Opciones numeradas en texto ("1) Sí 2) Corregir"), también se acepta texto libre. Funciona en Baileys y Telegram                                                                                           |
| Corregir                  | El usuario dice en texto libre qué cambiar, el LLM aplica el cambio y el bot vuelve a mostrar el resumen. No se reinicia la etapa                                                                         |
| Modelo de datos           | Extender incomes/expenses (día de cobro, estado del mes, nivel, máximo, medio de pago, visible/oculta) y sumar onboarding sessions, tarjetas, cuotas, préstamos, punto de partida (inmutable) e intención declarada |
| Temporizadores            | Un cron de 15 min con dos reglas: aviso a los 15 min sin respuesta y un único reintento a las 24 h. Precisión de ±15 min                                                                                  |
| Dólares                   | Cotización MEP de dolarapi.com, cacheada por día. La cotización usada se guarda en el punto de partida                                                                                                    |
| Resúmenes de tarjeta      | Extracción con LLM multimodal y confirmación del usuario. "Sin doble carga" cruza solo contra gastos declarados en la etapa 4 con esa tarjeta                                                             |
| Flujos 2 y 3              | Tras \[Sí, es mi punto de partida\] se habilita el dashboard y norteAgent toma los objetivos, con el punto de partida en contexto. Los flujos 2 y 3 no se construyen acá                                  |
| Eventos                   | PostHog. La playlist pasa por un endpoint de redirección para `playlist_click`; la URL queda como configuración hasta tenerla                                                                              |
| Verificación              | Tests unitarios de la máquina de etapas y tests de conversación guionada (canal falso, LLM mockeado): ambos caminos, retomar, déficit, correcciones y etapa 5. Typecheck/lint del API, test web de la pantalla bloqueada. Prueba manual local por Telegram |

## **Lo que viene: flujo 4, seguimiento**

El seguimiento se va a pensar con lógica de project manager, como una curva S: **planificado contra ejecutado, y un pronóstico de cómo cierra**. Es un concepto, no un gráfico día a día. El usuario lo ve mes a mes, cuando lo consulta.

| Concepto    | En Norte                                                                                               |
| :---------- | :----------------------------------------------------------------------------------------------------- |
| Línea base  | El punto de partida fechado que se confirma en la etapa 6                                              |
| Planificado | Los presupuestos: montos de esenciales y máximos de reducibles y gustitos                              |
| Ejecutado   | Lo que el usuario va registrando día a día                                                             |
| Pronóstico  | Cómo cierra el mes, y cuándo llega al objetivo, si sigue al ritmo actual                               |
| Desvío      | La diferencia entre planificado y ejecutado. Es lo que mueve la fecha del objetivo (acordado el 30/11) |

**Lo que el flujo 1 ya tiene que dejar listo para esto:** la foto fechada del punto de partida, y los días de cobro y de vencimiento de cada compromiso. El gasto no se reparte parejo en el mes (alquiler, colegio y tarjeta se van al principio), así que sin esas fechas el pronóstico mostraría a todos "pasados" en la primera semana. El detalle del flujo 4 se define cuando veamos cómo es la carga diaria.
