/**
 * Almacén local del dashboard de finanzas — todo vive en el navegador, igual
 * que /tasks. Sin servidor, sin red, sin cuenta que crear.
 *
 * Es deliberado: la entrada es manual por ahora, y para eso un backend solo
 * agrega piezas que se pueden romper. Cuando llegue el momento de leer el
 * correo solo, el stack está escrito en `infra/finance/` esperando; el formato
 * de datos de aquí es el mismo que usa, así que migrar es subir el JSON.
 *
 * La contraseña es una compuerta suave (SHA-256 con sal): mantiene el tablero
 * privado de una mirada casual, no cifra nada. Por eso resetearla nunca pierde
 * datos — y por eso el botón de exportar importa: esto vive en un navegador, y
 * un navegador se borra.
 */

export type Kind = "expense" | "income";

export interface Txn {
  id: string;
  /** ISO 8601 con hora local de Ecuador. */
  date: string;
  amount: number;
  kind: Kind;
  category: string;
  merchant: string;
  notes: string;
  /** Fuera de los totales sin borrarlo: reembolsos, gastos de un tercero. */
  excluded: boolean;
  card?: string;
}

export interface Account {
  id: string;
  name: string;
  /**
   * `investment` no cuenta para el runway: no es dinero disponible mañana.
   * `asset` es un bien de uso (el auto, un inmueble): suma al patrimonio a
   * su valor de reventa, pero no es líquido ni inversión, y se deprecia, así
   * que su cifra hay que refrescarla de vez en cuando.
   */
  kind: "cash" | "bank" | "investment" | "asset";
  balance: number;
}

export interface Debt {
  id: string;
  name: string;
  balance: number;
  monthlyPayment: number;
}

export interface Receivable {
  id: string;
  client: string;
  amount: number;
  status: "pending" | "paid";
  note?: string;
}

/**
 * Obligación fija que se repite cada mes y no es deuda: no tiene saldo que
 * amortizar, se paga mientras siga vigente. El aporte al IESS es el caso
 * exacto — dejar de pagarlo no libera un saldo, corre la fecha en que el
 * BIESS presta.
 */
export interface Commitment {
  id: string;
  name: string;
  /** Cuánto se paga cada mes. */
  amount: number;
  /** Rubro de EXPENSE_CATEGORIES, para que cuadre con los movimientos. */
  category: string;
  note?: string;
}

export interface Settings {
  currency: string;
  monthlyIncomeGoal: number;
  savingsRateGoal: number;
  emergencyFundGoal: number;
  /**
   * Gasto mensual declarado. Solo se usa como referencia mientras no haya
   * meses cerrados con movimientos: los presupuestos por rubro cubren una
   * parte del gasto, no todo, y tomarlos como total infla el runway.
   */
  monthlyExpenseEstimate: number;
  budgets: Record<string, number>;
  /** Lo que los números no dicen. Viaja con los datos al analizarlos. */
  profile: string;
  /** La compra del departamento: cuánto hay que juntar y para cuándo. */
  home: HomeGoal;
}

/** Un gasto del trámite de compra: se paga una vez, al cerrar. */
export interface HomeCost {
  id: string;
  label: string;
  amount: number;
}

export interface HomeGoal {
  price: number;
  down: number;
  /** Mes en que quiere tener la plata junta, "AAAA-MM". */
  target: string;
  /** Tasa anual y plazo en años con los que se simula la cuota. */
  rate: number;
  years: number;
  costs: HomeCost[];
}

/**
 * Meta dictada el 6 de diciembre de 2026: departamento a fin de año con 50.000
 * de entrada y 100.000 de deuda, "incluye igual los gastos administrativos que
 * tocan". No dio la fecha exacta; dicho en diciembre, "fin de año" lo tomo
 * como diciembre de 2027. Tasa y plazo son supuestos para simular la cuota, no
 * una oferta de ningún banco.
 *
 * Los gastos son estimaciones mías para una compra de 150.000 con 100.000 de
 * crédito en Quito, no cotizaciones: alcabala 1 % del precio; notaría y
 * registro por las dos escrituras (compraventa e hipoteca); contribución Solca
 * 0,5 % del crédito; avalúo y trámites del banco; abogado. Cada cifra se
 * reemplaza por la real cuando haya proforma.
 */
export const DEFAULT_HOME: HomeGoal = {
  price: 150000,
  down: 50000,
  target: "2027-12",
  rate: 9,
  years: 20,
  costs: [
    { id: "alcabala", label: "Alcabala (1 % del precio)", amount: 1500 },
    { id: "notaria", label: "Notaría: compraventa e hipoteca", amount: 1000 },
    { id: "registro", label: "Registro de la Propiedad", amount: 800 },
    { id: "solca", label: "Contribución Solca (0,5 % del crédito)", amount: 500 },
    { id: "avaluo", label: "Avalúo y trámites del banco", amount: 350 },
    { id: "abogado", label: "Abogado y gestoría", amount: 1000 },
  ],
};

export interface FinanceState {
  version: number;
  transactions: Txn[];
  accounts: Account[];
  debts: Debt[];
  receivables: Receivable[];
  commitments: Commitment[];
  settings: Settings;
}

export const STATE_VERSION = 77;
export const STATE_KEY = "mt_fin_state_v1";
export const AUTH_KEY = "mt_fin_auth_v1";
export const UNLOCK_KEY = "mt_fin_unlocked_v1"; // sessionStorage

export const EXPENSE_CATEGORIES = [
  "comida",
  "supermercado",
  "transporte",
  "combustible",
  "suscripciones",
  "servicios",
  "salud",
  "hogar",
  "educacion",
  "entretenimiento",
  "ropa",
  "viajes",
  "negocio",
  "impuestos",
  "financiero",
  "otros",
] as const;

export const INCOME_CATEGORIES = [
  "clientes",
  "salario",
  "inversiones",
  "reembolso",
  "otros_ingresos",
] as const;

export function categoriesFor(kind: Kind): readonly string[] {
  return kind === "income" ? INCOME_CATEGORIES : EXPENSE_CATEGORIES;
}

// ---------------------------------------------------------------- semilla --

/**
 * El coworking se paga una vez al año ($876), pero el tablero razona en meses
 * — runway, gasto mensual, presupuestos. Se registra prorrateado a $73/mes
 * (876 ÷ 12 exacto) para que ningún mes mienta: ni el once que se verían
 * baratos ni el uno que se vería carísimo. Vive en una constante porque
 * también lo inyecta la migración a v2 en tableros ya guardados.
 */
const COWORKING_COMMITMENT: Commitment & { sinceVersion: number } = {
  id: "coworking",
  sinceVersion: 2,
  name: "Coworking (anual)",
  amount: 73,
  category: "negocio",
  note: "Se paga $876 una vez al año; acá va prorrateado a $73/mes para que el gasto mensual y el runway lo cuenten sin picos.",
};

/**
 * Movimientos dictados por chat. Cada uno lleva `sinceVersion`: la migración
 * inyecta solo los que superan la versión guardada del tablero, así que para
 * añadir uno nuevo basta con ponerlo aquí y subir STATE_VERSION — no hace
 * falta tocar la migración, y los que el dueño ya borró a mano no vuelven.
 *
 * La fecha lleva el desfase de Ecuador escrito (`-05:00`) a propósito: sin él,
 * un movimiento de la noche se guarda como el día siguiente en UTC y cae en el
 * mes equivocado cuando el mes cambia de página.
 */
const SEEDED_TXNS: (Txn & { sinceVersion: number })[] = [
  {
    id: "txn-2026-07-29-carcompra-500",
    sinceVersion: 3,
    date: "2026-07-29T22:00:00-05:00",
    amount: 500,
    kind: "income",
    category: "clientes",
    merchant: "CarCompra: Alex",
    notes: "Cobro recibido.",
    excluded: false,
  },
  {
    id: "txn-2026-08-01-audifonos",
    sinceVersion: 4,
    date: "2026-08-01T19:00:00-05:00",
    amount: 300,
    kind: "expense",
    category: "salud",
    merchant: "Audífonos deportivos",
    notes: "Para nadar y trotar. Categoría salud por ser equipo de entrenamiento, cámbiala si prefieres otra.",
    excluded: false,
  },
  {
    id: "txn-2026-08-01-cremas",
    sinceVersion: 5,
    // $310 la compra completa menos los $300 de los audífonos
    date: "2026-08-01T19:00:00-05:00",
    amount: 10,
    kind: "expense",
    category: "salud",
    merchant: "Cremas hidratantes faciales (2)",
    notes: "Misma compra que los audífonos.",
    excluded: false,
  },
  {
    id: "txn-2026-08-05-titanium",
    sinceVersion: 13,
    date: "2026-08-05T15:00:00-05:00",
    amount: 2118.67,
    kind: "expense",
    category: "otros",
    merchant: "Tarjeta Titanium: consumo del mes",
    notes:
      "Estado de cuenta agregado, no un solo consumo: entra en 'otros' porque cubre varios rubros a la vez. El promedio declarado es ~$3 000; este mes cerró más bajo. Pagado con $2 000 movidos desde PayPal y $118,67 de Pichincha.",
    excluded: false,
  },
  {
    id: "txn-2026-08-07-andrew",
    sinceVersion: 19,
    date: "2026-08-07T12:00:00-05:00",
    amount: 498.3,
    kind: "income",
    category: "clientes",
    merchant: "Andrew Sam Binno",
    notes:
      "Depósito recibido en Wise el viernes 7 de agosto. La cuenta por cobrar decía $500: la diferencia de $1,70 es comisión de la transferencia.",
    excluded: false,
  },
  {
    id: "txn-2026-08-12-reembolso-500",
    sinceVersion: 21,
    // El id dice 12 por la fecha con que se publicó; la buena es el 13. No lo
    // renombro para no insertar una fila gemela en un tablero ya guardado.
    date: "2026-08-13T09:00:00-05:00",
    amount: 500,
    kind: "income",
    category: "reembolso",
    merchant: "Devolución: trabajo no ejecutado",
    notes:
      "Plata que salió y volvió, no trabajo cobrado. Queda excluida de los totales porque el pago original nunca se registró acá: contarla como ingreso inflaría el mes en $500 sin que haya un gasto que compense. El saldo de PayPal sí la refleja.",
    excluded: true,
  },
  {
    id: "txn-2026-08-12-ropa",
    sinceVersion: 22,
    date: "2026-08-13T09:00:00-05:00",
    amount: 190,
    kind: "expense",
    category: "ropa",
    merchant: "Ropa",
    notes:
      "Confirmado: pagada con la Titanium. Cuando se registre el estado de cuenta de agosto (corte del 4 sep, ~$2 600) hay que restar estos $190 del total agregado, o el mes los cobra dos veces.",
    excluded: false,
  },
  {
    id: "txn-2026-08-13-botox",
    sinceVersion: 24,
    date: "2026-08-13T09:00:00-05:00",
    amount: 326,
    kind: "expense",
    category: "salud",
    merchant: "Toxina botulínica: hiperhidrosis",
    notes:
      "Tratamiento médico, no estético, y recurrente: cada 7 meses. Queda fuera de los totales a propósito, porque el gasto ya se cuenta prorrateado en el compromiso «Botox hiperhidrosis». Confirmado que se pagó con la Titanium: al registrar el estado de cuenta de agosto hay que restar también estos $326, porque el prorrateo ya los cuenta. Entre la ropa y esto, el ajuste es de $516: un corte de ~$2 600 entra al tablero como ~$2 084.",
    excluded: true,
  },
  {
    id: "txn-2026-08-13-theme-motion",
    sinceVersion: 26,
    date: "2026-08-13T10:00:00-05:00",
    amount: 1000,
    kind: "income",
    category: "clientes",
    merchant: "Theme Motion · Taletech B.V.",
    notes:
      "Animatronics de Jorge. Acreditado el 13 ago 2026 por Wise (#2308181693): el remitente envió 878,47 EUR a 1,1541 y pagó los 11,96 EUR de comisión, así que llegaron los $1 000,00 completos. Cierra la cuenta por cobrar del mismo monto.",
    excluded: false,
  },
  {
    id: "txn-2026-08-14-andrew-2",
    sinceVersion: 28,
    date: "2026-08-14T09:00:00-05:00",
    amount: 498,
    kind: "income",
    category: "clientes",
    merchant: "Andrew Sam Binno (2.º pago)",
    notes:
      "Segundo y último pago, recibido el viernes 14 ago 2026 como estaba anunciado. Monto anotado por el valor prometido: el primero llegó con $1,70 de comisión descontada, así que si este cayó igual, el neto real son $496,30.",
    excluded: false,
  },
  {
    id: "txn-2026-08-21-andrew-3",
    sinceVersion: 41,
    date: "2026-08-21T09:00:00-05:00",
    amount: 498,
    kind: "income",
    category: "clientes",
    merchant: "Andrew Sam Binno (3.er pago)",
    notes:
      "Acreditado en Wise el viernes 21 ago 2026. No cierra ninguna cuenta por cobrar: la de Andrew quedó saldada con los dos pagos de agosto, así que este entra como cobro nuevo. Tercer pago puntual seguido.",
    excluded: false,
  },
  {
    id: "txn-2026-08-25-scott",
    sinceVersion: 42,
    date: "2026-08-25T09:00:00-05:00",
    amount: 500,
    kind: "income",
    category: "clientes",
    merchant: "Scott",
    notes:
      "Acreditado en PayPal el 25 ago 2026. Cierra su cuenta por cobrar, que estaba en $525: los $25 de diferencia cuadran con la comisión de PayPal para cobros del exterior (~4,4 % + fijo sobre $525 da ~$23). Si en realidad fue un pago parcial y todavía te debe, dímelo y reabro la fila.",
    excluded: false,
  },
  {
    id: "txn-2026-08-25-andrew-4",
    sinceVersion: 43,
    date: "2026-08-25T15:00:00-05:00",
    amount: 494.38,
    kind: "income",
    category: "clientes",
    merchant: "Andrew Sam Binno (4.º pago)",
    notes:
      "Monto deducido del saldo de Wise, no dictado: pasó de $5 612,29 a $6 106,67. Cuarto pago suyo en menos de tres semanas, todos puntuales. Ya no es un cobro suelto: conviene tratarlo como cliente recurrente y ponerle un acuerdo mensual.",
    excluded: false,
  },
  {
    id: "txn-2026-08-28-estudio-fama",
    sinceVersion: 50,
    date: "2026-08-28T12:00:00-05:00",
    amount: 575,
    kind: "income",
    category: "clientes",
    merchant: "Estudio Fama",
    notes:
      "Atribuido a Estudio Fama porque el monto calza exacto con su factura del 14 de agosto y ninguna otra fila abierta vale $575. Si en realidad fue otro cliente, hay que cambiarlo y reabrir la de Estudio Fama. Tampoco está confirmado a qué cuenta entró: no se sumó a ningún saldo, porque el de Pichincha viene leído de la app y ya lo incluiría.",
    excluded: false,
  },
  {
    id: "txn-2026-08-31-helixona-jul",
    sinceVersion: 52,
    date: "2026-08-31T10:00:00-05:00",
    amount: 3948.29,
    kind: "income",
    category: "clientes",
    merchant: "Helixona",
    notes:
      "Depositado el lunes 31 de agosto, el día exacto comprometido. Se esperaban $3 955 y llegaron $3 948,29: los $6,71 de diferencia son comisión de transferencia, así que la cuenta por cobrar se cierra por lo que entró. Falta confirmar a qué cuenta cayó para subir ese saldo.",
    excluded: false,
  },
  {
    id: "txn-2026-08-19-antonello",
    sinceVersion: 32,
    date: "2026-08-19T09:00:00-05:00",
    amount: 1750,
    kind: "income",
    category: "clientes",
    merchant: "Antonello",
    notes:
      "Cobrado. No cierra ninguna cuenta por cobrar: Antonello no estaba en la cartera y el monto no calza con ninguna fila abierta, así que entra como cobro nuevo. Si en realidad era el pago de una de las pendientes, hay que marcarla y así deja de contarse dos veces. Falta saber a qué cuenta entró para que suba el saldo.",
    excluded: false,
  },
  {
    // El 7 de septiembre dictó "ya me afilié y he pagado dos veces", sin
    // fechas ni montos. Afiliado desde agosto, la lectura natural es una
    // aportación por mes: esta cae en agosto y la segunda en septiembre. Al
    // tablero le importa el mes, no el día; el día es aproximado y el monto
    // es el del compromiso. Entran en los totales, no excluidas: el promedio
    // medido de gasto se arma con movimientos, y el compromiso «IESS» solo se
    // suma al estimado declarado cuando no hay meses medidos.
    id: "txn-2026-08-iess-1",
    sinceVersion: 60,
    date: "2026-08-15T12:00:00-05:00",
    amount: 180,
    kind: "expense",
    category: "salud",
    merchant: "IESS: aportación (1.ª)",
    notes:
      "Primera aportación como afiliado voluntario. Monto tomado del compromiso ($180) y día aproximado dentro de agosto: lo dictado el 7 de septiembre fue «dos aportaciones pagadas», sin fechas. Cada aportación se registra como movimiento para que el conteo de meses continuos que pide el BIESS quede a la vista. Si se pagó con la Titanium, hay que restarla del estado de cuenta agregado del mes, como la ropa y el botox.",
    excluded: false,
  },
  {
    id: "txn-2026-09-iess-2",
    sinceVersion: 60,
    date: "2026-09-07T09:00:00-05:00",
    amount: 180,
    kind: "expense",
    category: "salud",
    merchant: "IESS: aportación (2.ª)",
    notes:
      "Segunda aportación, dictada el 7 de septiembre de 2026 como ya pagada; la fecha es la del dictado y la real puede ser algo antes dentro de septiembre. Dos meses seguidos: el reloj del BIESS corre desde agosto de 2026. Misma advertencia que la primera si salió por la Titanium.",
    excluded: false,
  },
  {
    // El traslado Wise → ProCredit no es gasto: 4 000 cambian de bolsillo y
    // viven en los saldos. La comisión sí sale del patrimonio, y por eso es
    // el único pedazo que entra como movimiento.
    id: "txn-2026-09-07-wise-comision",
    sinceVersion: 62,
    date: "2026-09-07T12:00:00-05:00",
    amount: 8.46,
    kind: "expense",
    category: "financiero",
    merchant: "Wise: comisión de transferencia",
    notes:
      "Comisión de enviar 4 000 de Wise a ProCredit el 7 de septiembre de 2026 (llegan 3 991,54). Wise avisa que en las transferencias globales en USD la comisión es más alta para cubrir bancos intermediarios; si el banco descuenta algo más al acreditar, la diferencia se corrige en el saldo de ProCredit, no acá.",
    excluded: false,
  },
  {
    // Segundo estado de cuenta con dato real. Mismo criterio que el de julio:
    // un solo movimiento agregado con la fecha del corte, para que el mes en
    // que se paga lo cargue entero. Y el ajuste que las notas de la ropa y el
    // botox dejaron anunciado: 2 709 − 190 − 326 = 2 193, porque esos 516 ya
    // están en el tablero por su cuenta.
    id: "txn-2026-09-04-titanium",
    sinceVersion: 63,
    date: "2026-09-04T15:00:00-05:00",
    amount: 2193,
    kind: "expense",
    category: "otros",
    merchant: "Tarjeta Titanium: consumo del mes",
    notes:
      "Corte del 4 de septiembre de 2026: 2 709 en total, pagados desde Pichincha (confirmado el 7). Entra como 2 193 porque 516 ya viven aparte en el tablero: la ropa (190, movimiento propio) y el botox (326, prorrateado en su compromiso). Contra el corte de julio (2 118,67) son 590 más; contra lo que se estimó al cierre (~2 600) quedó 109 arriba. El estimado de gasto variable sigue en 2 150: el promedio ajustado de los dos cortes reales (2 029 y 2 193) da 2 111.",
    excluded: false,
  },
  {
    // Tercer estado de cuenta real. Dictado el 6 de noviembre: "debo pagar
    // 3 157 de la tarjeta, mes de octubre". Es el consumo de octubre (corte
    // de inicios de noviembre) y TODAVÍA NO ESTÁ PAGADO: entra con la fecha
    // del corte para que noviembre lo cargue, como los cortes anteriores, y
    // cuando lo pague desde Pichincha solo hay que releer ese saldo. No hay
    // ajustes de ropa o botox esta vez. El corte de octubre (~2 500, dictado
    // el 17 oct) nunca se anotó como movimiento: si lo pagó, falta.
    id: "txn-2026-11-04-titanium",
    sinceVersion: 67,
    date: "2026-11-04T15:00:00-05:00",
    amount: 3157,
    kind: "expense",
    category: "otros",
    merchant: "Tarjeta Titanium: consumo del mes",
    notes:
      "Consumo de octubre de 2026, corte de inicios de noviembre: 3 157, PENDIENTE DE PAGO desde Pichincha (dictado el 6 nov). Es el corte más alto desde Orlando: 964 más que el de septiembre (2 193 ajustado) y mil por encima del estimado de 2 150. Cuando se pague, releer Pichincha; cuando llegue el detalle, ver qué lo subió.",
    excluded: false,
  },
  {
    // Cuarto estado de cuenta real, leído del PDF (corte 4 dic 2026, periodo
    // 5 nov a 4 dic) y dictado el 6 de diciembre: "es lo que tengo que pagar
    // por noviembre". Total a pagar 4 012,16 = consumos 3 938,56 + débitos
    // 73,60 (renovación del plan de recompensas y asistencia, con IVA). Vence
    // el 21 de diciembre y TODAVÍA NO ESTÁ PAGADO. El mismo estado confirma
    // que el corte anterior (3 157,07) se pagó completo el 9 de noviembre.
    id: "txn-2026-12-04-titanium",
    sinceVersion: 71,
    date: "2026-12-04T15:00:00-05:00",
    // v74: entra neto del vuelo. "4.012 subió porque Helixona me paga el
    // vuelo allá" (6 dic): los 1 233,84 de United son un adelanto que
    // Helixona devuelve, igual que el corte de septiembre entró neto de lo
    // que ya vivía aparte.
    amount: 2778.32,
    kind: "expense",
    category: "otros",
    merchant: "Tarjeta Titanium: consumo del mes",
    notes:
      "Consumo de noviembre de 2026, corte del 4 de diciembre. A la tarjeta se le pagaron los 4 012,16 el 8 de diciembre desde Pichincha (reporte de Diners del 13 dic), YA PAGADO; acá entra como 2 778,32 porque 1 233,84 son el vuelo de United a Helixona (pasaje 1 103,88 más cuatro cargos por 129,96), que Helixona reembolsa (dictado el 6 dic): es plata adelantada, no gasto. Los 2 778,32 propios: restaurantes 622,59, supermercado 557,54, servicios 523,18 (Claude 320 más 48 de IVA, incluida la cuenta de René), Hacienda El Porvenir 248,75, impuesto a la salida de divisas 88,71 y 73,60 de renovación anual de la tarjeta. Aparte y fuera de este total: DTF Phisique, 1 111 diferidos a 12 cuotas de 92,58 desde el 4 de febrero de 2027.",
    excluded: false,
  },
];

/**
 * Cuentas por cobrar dictadas por chat. Un proyecto cerrado todavía no es
 * dinero en la cuenta, así que entra aquí y no como ingreso: el runway no debe
 * contar con lo que aún no llegó.
 *
 * A diferencia de los movimientos, aquí la migración hace upsert: subir el
 * `sinceVersion` de una fila que ya existe reescribe sus campos. Es la única
 * forma de corregir un dato publicado antes (un monto mal entendido, una fecha
 * que llegó después), y solo ocurre cuando publico una versión nueva.
 */
const SEEDED_RECEIVABLES: (Receivable & { sinceVersion: number })[] = [
  {
    // La fila "Betan 400" del tablero inicial era de Martín Betancourt. El
    // 6 de noviembre dictó "Martín me debe como 1 300 + 400 + 1 000": los
    // 400 son esos mismos, así que la fila se reescribe con el total y no se
    // crea otra. En el SRI aparecen tres facturas a BETANCOURT RODRIGUEZ
    // anuladas (900 del 20 oct, 1 300 y 400 del 4 nov): la deuda existe
    // pero sin factura vigente, hay que re-emitirlas para cobrar.
    id: "betan",
    sinceVersion: 73,
    client: "Martín Betancourt",
    amount: 2700,
    status: "paid",
    note: "Cobrado: dictado el 6 dic 2026, \"Betan ya me pagó\". Sin fecha ni cuenta de destino. Antes: Dictado el 6 nov 2026: \"como 1 300 + 400 + 1 000\" = $2 700, cifra aproximada. Las facturas 102 (900), 104 (1 300) y 105 (400) a su nombre están ANULADAS en el SRI: hay que emitirlas de nuevo antes de cobrar. Sin fecha comprometida.",
  },
  {
    id: "andrew",
    sinceVersion: 19,
    client: "Andrew Sam Binno",
    amount: 498.3,
    status: "paid",
    note: "Cobrado el 7 ago 2026. Estaba anotado en $500; llegaron $498,30 y la diferencia es comisión de transferencia, así que se cierra por lo que entró de verdad.",
  },
  {
    // Confirmado por él y con fecha, pero todavía no está en la cuenta: va
    // como cuenta por cobrar, no como ingreso. El runway no debe contar plata
    // que aún no llegó, por segura que sea — mismo criterio que la USFQ.
    id: "andrew-2",
    sinceVersion: 28,
    client: "Andrew Sam Binno (2.º pago)",
    amount: 498,
    status: "paid",
    note: "Cobrado en Wise el viernes 14 ago 2026, el día prometido. Con esto Andrew queda saldado por completo: $498,30 el 7 de agosto y $498 hoy. Registrado también como ingreso y sumado al saldo de Wise.",
  },
  {
    // Sigue pendiente, no cobrada: el comprobante de Wise es la transferencia
    // *creada* por el remitente ("cómo pagar tu transferencia"), no el
    // acreditado. Un EUR→USD tarda uno o dos días en caer.
    id: "theme-motion",
    sinceVersion: 26,
    client: "Theme Motion · Taletech B.V. (animatronics de Jorge)",
    amount: 1000,
    status: "paid",
    note: "Cobrado el 13 ago 2026. Transferencia Wise #2308181693: Taletech B.V. (Rotterdam) envió 878,47 EUR a 1,1541 y pagó los 11,96 EUR de comisión, así que llegaron $1 000,00 exactos. Registrado también como ingreso y sumado al saldo de Wise.",
  },
  {
    id: "estudio-fama",
    sinceVersion: 50,
    client: "Estudio Fama",
    amount: 575,
    status: "paid",
    note: "Cobrado el 28 ago 2026, catorce días después de facturar. Buen pagador.",
  },
  {
    id: "scott",
    sinceVersion: 42,
    client: "Scott",
    amount: 500,
    status: "paid",
    note: "Cobrado en PayPal el 25 ago 2026. Estaba anotada en $525 y llegaron $500; la diferencia cuadra con la comisión de PayPal, así que se cierra por lo que entró de verdad.",
  },
  {
    id: "helixona",
    sinceVersion: 52,
    client: "Helixona",
    amount: 3948.29,
    status: "paid",
    note: "Cobrado el 31 de agosto de 2026, el día exacto comprometido. Se facturaron $3 955 y llegaron $3 948,29; los $6,71 son comisión. Pagador puntual y recurrente.",
  },
  {
    // Todavía sin facturar al 28 de agosto: es trabajo entregado, no una
    // factura emitida. Se anota igual porque el dinero es real y omitirlo
    // subestima el mes, pero la nota deja claro el estado — y que mandar la
    // factura es lo único que separa esto de un cobro a fin de septiembre.
    // 6 nov 2026: él dice que Helixona le debe solo 4k (octubre). Esta fila
    // era la factura por emitir de agosto; el SRI muestra la 91 del 1 sep por
    // 3 948,29, que es justo lo que se cobró el 31 de agosto (fila
    // "helixona"). Era la misma plata contada dos veces: se cierra.
    id: "helixona-ago",
    sinceVersion: 67,
    client: "Helixona · agosto",
    amount: 3800,
    status: "paid",
    note: "Segundo mes seguido, misma dosis (~$3 800). FALTA EMITIR LA FACTURA al 28 ago 2026. Si el patrón se repite, se cobra a fin de septiembre; cada día que la factura se retrasa corre el cobro. Con este mes, Helixona queda confirmado como ingreso recurrente mensual, no como proyecto suelto.",
  },
  {
    // Dictado el 6 de diciembre: "Helixona me debe 5,2k". Reemplaza a la
    // fila de octubre (4 000): no dijo qué meses cubre ni si los 4 000 ya
    // entraron en Wise, que subió unos 7 000 en el mes.
    id: "helixona-oct",
    sinceVersion: 75,
    client: "Helixona",
    amount: 5200,
    status: "pending",
    note: "Dictado el 6 dic 2026: Helixona debe 5,2k en total, y eso YA INCLUYE el reembolso del vuelo de United (1 233,84, pagado con la Titanium en noviembre). O sea unos 3 966 de honorarios más el vuelo. Sin fecha de pago.",
  },
  {
    id: "parc",
    sinceVersion: 72,
    client: "PARC",
    amount: 7600,
    status: "pending",
    note: "Dictado el 6 dic 2026: PARC debe 7,6k. Sin fecha de pago ni factura a la vista.",
  },
  {
    // Otro cobro de Scott, distinto de los 500 que pagó el 25 de agosto.
    id: "scott-dic",
    sinceVersion: 72,
    client: "Scott",
    amount: 600,
    status: "pending",
    note: "Dictado el 6 dic 2026: Scott debe 600.",
  },
  {
    id: "otros-oct",
    sinceVersion: 64,
    client: "Otros proyectos · octubre",
    amount: 1000,
    status: "pending",
    note: "Dictado el 17 oct 2026 como \"1k de otros proyectos\", sin desglose por cliente.",
  },
  {
    // 6 nov 2026: no la mencionó al repasar lo que le deben (solo Martín y
    // Helixona). Sigue pendiente hasta que diga lo contrario; si ya la
    // cobró, la subida de Wise lo explicaría.
    // Dictado el 6 de noviembre: "Anto me debe 1 300 + 500". Cliente nuevo
    // en el tablero; no sé a qué proyecto corresponde ni si ya está
    // facturado (no hay factura a ese nombre en el SRI al 6 nov).
    id: "anto",
    sinceVersion: 73,
    client: "Anto",
    amount: 1800,
    status: "paid",
    note: "Cobrado: dictado el 6 dic 2026, \"Anto sí ya me pagó\". Sin fecha ni cuenta de destino. Antes: Dictado el 6 nov 2026: \"1 300 + 500\" = $1 800. Sin factura emitida a la vista y sin fecha de pago.",
  },
  {
    id: "cambridge",
    sinceVersion: 73,
    client: "Cambridge",
    amount: 5000,
    status: "pending",
    note: "Reconfirmado el 6 dic 2026: sigue sin cobrar. Dictado el 17 oct 2026 y reconfirmado el 6 nov: me toca cobrar $5 000. Sin fecha de pago confirmada ni factura a la vista en el SRI.",
  },
];

/** Sin `sinceVersion`, que no es parte del modelo guardado. */
const seedTxn = ({ sinceVersion: _v, ...t }: Txn & { sinceVersion: number }): Txn => t;
const seedRcv = ({ sinceVersion: _v, ...r }: Receivable & { sinceVersion: number }): Receivable => r;

/** Saldos dictados por chat. Mismo upsert: solo se reescribe la cuenta cuyo
    `sinceVersion` supera al del tablero, o sea cuando él acaba de darme la
    cifra. Un saldo que ajuste a mano después es suyo hasta la próxima. */
const SEEDED_ACCOUNTS: (Account & { sinceVersion: number })[] = [
  // 5 114,29, leído en la app el 19 de agosto. Pasó por 6 114,84, que era mi
  // suma de movimientos conocidos (4 118,54 + 498,30 + 498 + 1 000) y él dio
  // por buena; la lectura de la app dice otra cosa y la lectura gana. La
  // diferencia de ~1 000 es gasto que salió de acá sin anotarse.
  // 106,67 + los 3 948,29 de Helixona acreditados el 31 de agosto
  // 4 054,96 − 4 000 enviados a ProCredit el 7 de septiembre (captura de Wise
  // en la pantalla previa a confirmar: 4 000 pagados, 8,46 de comisión,
  // 3 991,54 al destino). Deducido, no leído: si algo más se movió en Wise
  // desde el 31 de agosto, hay que releer el saldo.
  // Dictado el 17 de octubre: "1 800 + 4 000" en Wise, dos saldos que van
  // juntos en una sola cuenta. Reemplaza al 54,96 deducido de septiembre.
  // Dictado el 6 de noviembre: 7 215,48. Subió 1 415 desde el 17 de octubre
  // sin que se anotara qué entró: cobros del exterior (Andrew y Helixona
  // pagan acá). Si uno de esos cobros fue una cuenta por cobrar, hay que
  // marcarla pagada; él no lo dijo.
  // Dictado el 6 de diciembre: 14 227,64. Casi el doble que el 6 de
  // noviembre (7 215,48): entraron unos 7 000 de cobros del exterior que no
  // se anotaron uno por uno. Si alguno era una cuenta por cobrar del tablero
  // (Andrew, Helixona, Cambridge), sigue marcada pendiente: él no lo dijo.
  { id: "wise", sinceVersion: 71, name: "Wise", kind: "bank", balance: 14227.64 },
  // Los $2 000 eran el traslado, no el saldo: PayPal tenía más y quedó en
  // 4 500 - 2 000 = 2 500. Ese 2 500 era deducido, no dictado, y el saldo que
  // él reporta ahora lo confirma: 2 500 + los 500 devueltos dan justo 3 000.
  // 3 000 + los 500 de Scott acreditados el 25 de agosto
  // vaciada: los 3 500 pasaron a Pichincha, rumbo a la cooperativa
  // Dictado el 17 de octubre: 680.
  // Dictado el 6 de noviembre: 682. Sin movimiento real.
  // Dictado el 6 de diciembre: 682, igual que hace un mes.
  { id: "paypal", sinceVersion: 72, name: "PayPal", kind: "bank", balance: 682 },
  // Saldo dictado el 12 de agosto. Reemplaza al 2 381,33, que era deducido
  // (2 500 menos los 118,67 con que cerró el estado de cuenta): entre medio
  // hubo gasto corriente que no está anotado movimiento por movimiento.
  // Leído el 31 de agosto, ya con los 3 500 de PayPal acreditados. De acá
  // sale el pago de la Titanium, que este mes va por unos 3 000.
  // Leído el 7 de septiembre, ya pagado el corte de la Titanium (2 709).
  // 3 000 − 2 709 daría 291; los ~72 de diferencia son gasto corriente sin
  // anotar. Plan dictado: en cuanto acredite lo de Wise en ProCredit, pasar
  // 2 000 acá y pagar desde acá la aportación del IESS. Ninguna de las dos
  // cosas está anotada todavía: se anotan cuando ocurran.
  // Dictado el 17 de octubre: 3 600. De acá sale a fin de octubre el pago de
  // la tarjeta (~2 500, anotado como deuda), el IESS (170) y unos 200 de otras
  // salidas: quedarían ~730. Nada de eso está anotado como gasto todavía, y la
  // tarjeta no va como deuda: se paga completa cada mes (v66).
  // Dictado el 6 de noviembre: 2 407. Bajó 1 193 desde el 17 de octubre,
  // menos que el corte de ~2 500 que debía salir a fin de octubre: o ese
  // corte fue menor, o entró algo. El de 3 157 (consumo de octubre) todavía
  // no ha salido de acá: cuando lo pague, Pichincha queda en negativo salvo
  // que mueva plata desde ProCredit o Wise antes.
  // Dictado el 6 de diciembre: "2147.84 + 800". Lo tomo como dos saldos de
  // la misma cuenta, igual que el "1 800 + 4 000" de Wise en octubre: 2 947,84.
  // Si los 800 son los de la cooperativa, están contados dos veces y hay que
  // bajar esta cifra a 2 147,84. El corte de 4 012,16 sale de acá el 21 de
  // diciembre y no alcanza: hay que mover plata antes desde ProCredit o Wise.
  // v77: el 8 dic 2026 pagó de acá los 4 012,16 de la Titanium ("la del
  // Pichincha y moví dinero de ProCredit a Pichincha", 13 dic). No dijo cuánto
  // movió, así que el reparto es estimado: se asume el faltante justo
  // (1 064,32) y esta cuenta queda en 0. La suma de las dos cuentas sí es
  // exacta: 2 947,84 + 9 681,15 - 4 012,16 = 8 616,83. Falta el saldo real.
  { id: "pichincha", sinceVersion: 77, name: "Pichincha", kind: "bank", balance: 0 },
  // Saldo leído el 19 de agosto, con el arriendo de agosto ya pagado. De
  // acá sale el arriendo cada mes, así que nunca debe quedar por debajo de
  // una mensualidad ($571,50).
  // Confirmado: de acá salieron los 7 000 que movió a la cooperativa el 1 de
  // septiembre. Queda por debajo del piso de una mensualidad de arriendo, que
  // es justo lo que esta cuenta paga: hay que reponerla antes del 1 de octubre.
  // 866 + 3 991,54 que llegan desde Wise (4 000 menos 8,46 de comisión),
  // previstos antes del martes 8 de septiembre. Anotado por adelantado, como
  // los 7 000 de la cooperativa: FALTA CONFIRMAR que acreditó. Con esto vuelve
  // sobre el piso del arriendo y deja unos 4 300 de margen para octubre.
  // Dictado el 17 de octubre: 10 600. Confirma que los 3 991,54 de Wise
  // acreditaron en septiembre y que entró más desde entonces.
  // Dictado el 6 de noviembre: 10 597,47. Prácticamente igual al 17 de
  // octubre (10 600): el arriendo de noviembre (571,50) no parece haber
  // salido todavía, o entró algo que lo compensó.
  // Dictado el 6 de diciembre: 9 681,15. Bajó 916 desde el 6 de noviembre,
  // más o menos el arriendo de noviembre y parte del de diciembre.
  // v77: 9 681,15 menos lo movido a Pichincha para pagar la Titanium el 8 dic.
  // Monto del traslado estimado en 1 064,32 (ver Pichincha).
  { id: "procredit", sinceVersion: 77, name: "ProCredit", kind: "bank", balance: 8616.83 },
  // Ahorros a la Vista #2002084. El 1 de septiembre llegó a 13 525,59 con los
  // traslados desde ProCredit y Pichincha, y de ahí salió la precancelación
  // del quirografario en la primera semana de septiembre. Quedaron "como
  // 800", dictado el 7 de septiembre: cifra redonda, no leída de la app. Los
  // ~12 700 que salieron no se anotan como gasto: pagar capital mueve
  // patrimonio de bolsillo, no lo gasta, y el interés y las comisiones de la
  // liquidación no se conocen por separado como para anotarlos aparte.
  { id: "cooperativa", sinceVersion: 59, name: "Cooperativa", kind: "bank", balance: 800 },
  // Mazda CX-30 2025, ya pagado: el quirografario #17159 era su crédito y se
  // precanceló en septiembre de 2026. Entra como bien, no como cuenta: suma al
  // patrimonio pero no al runway. Va a valor de reventa, que es lo que vale
  // hoy, no a lo que costó. Arrancó en 30 000 estimados de memoria; el 7 de
  // septiembre mandó la captura de Patiotuerca: cuatro CX-30 2025 con 23 000
  // a 32 000 km pedían 27 900-28 000. El suyo tiene 19 000 km, menos que
  // todos, así que va en el techo de ese rango: 28 000. Es precio pedido, no
  // de cierre (un cierre real suele quedar algo abajo), y el menor kilometraje
  // compensa parte de eso. Se deprecia: refrescarla al menos una vez al año.
  { id: "mazda-cx30", sinceVersion: 61, name: "Mazda CX-30 2025", kind: "asset", balance: 28000 },
];

/**
 * Deudas con saldo que amortizar. Mismo upsert que las cuentas: la del auto
 * arrancó con cifras de memoria ($12 800 y $520) y el estado del crédito las
 * corrigió, así que tiene que poder reescribirse en un tablero ya guardado.
 *
 * Hoy está vacía. El único préstamo, el quirografario #17159 del auto
 * ($20 000 del 24 oct 2024, 50 cuotas, 13,8 % anual, saldo de 12 648,32 al
 * 19 ago 2026 y cuota de 538,64), se precanceló en la primera semana de
 * septiembre de 2026. Sale de la semilla para que un tablero nuevo no
 * arranque con una deuda que ya no existe; de los guardados lo quita
 * RETIRED_DEBTS.
 */
const SEEDED_DEBTS: (Debt & { sinceVersion: number })[] = [];

/**
 * Deudas liquidadas. Mismo criterio que los compromisos retirados: un id por
 * versión, se quita una sola vez, y si él ya la había borrado a mano esto no
 * hace nada. Se borra la fila en vez de dejarla en $0 porque una deuda en cero
 * con cuota de 538,64 seguiría contando como carga de deuda en el análisis.
 */
const RETIRED_DEBTS: { id: string; sinceVersion: number }[] = [
  // Quirografario #17159 precancelado en la primera semana de septiembre de
  // 2026, en la ventana del 1 al 5 que da la cooperativa y tal como se decidió
  // el 20 de agosto. Dictado el 7 de septiembre.
  { id: "auto", sinceVersion: 59 },
  // El corte de octubre de la Titanium entró en v64 como deuda y el análisis
  // lo tomó por un préstamo: sugirió "abonar a capital". No lo es, se paga
  // completo cada mes. Él lo aclaró el 17 oct 2026 ("no tengo deuda, ya pagué
  // el carro"). Sale de deudas; el pago de ~2 500 queda anotado en la nota de
  // Pichincha y se registra como gasto cuando se debite a fin de mes.
  { id: "titanium-oct", sinceVersion: 66 },
];
const seedDebt = ({ sinceVersion: _v, ...d }: Debt & { sinceVersion: number }): Debt => d;
const seedAcc = ({ sinceVersion: _v, ...a }: Account & { sinceVersion: number }): Account => a;

/** Mismo upsert que las cuentas por cobrar: subir el `sinceVersion` de una
    fila existente reescribe sus campos en un tablero ya guardado. */
const SEEDED_COMMITMENTS: (Commitment & { sinceVersion: number })[] = [
  {
    id: "iess",
    sinceVersion: 64,
    name: "IESS: afiliación",
    // Dictado el 17 de octubre como 170 (antes anotado en 180).
    amount: 170,
    category: "salud",
    note: "Afiliado desde agosto de 2026, $170 al mes (corregido de $180 el 17 oct 2026). Mantiene corriendo el historial de aportaciones que pide el BIESS para el crédito hipotecario. Cada aportación pagada se registra como movimiento «IESS: aportación» para que el conteo de meses continuos quede a la vista: al 7 de septiembre de 2026 van dos, agosto y septiembre, confirmadas por él.",
  },
  {
    id: "auto-seguros",
    sinceVersion: 59,
    name: "Auto, celular y seguros",
    // 700 − 538,64: el paquete menos la cuota del quirografario, que dejó de
    // existir al precancelarlo. Es aritmética sobre el paquete declarado, no
    // una lectura de los débitos reales: si celular y seguros suman otra
    // cosa, la cifra se ajusta a mano y queda suya.
    amount: 161.36,
    category: "financiero",
    note: "Paquete fijo: plan celular, seguro del auto y seguro de salud. Hasta agosto de 2026 incluía la cuota del quirografario ($538,64, debitada el 27 de cada mes) y sumaba $700; el préstamo se precanceló en la primera semana de septiembre de 2026 y el paquete bajó a $161,36 (700 − 538,64, cifra derivada: ajústala si el débito real es otro).",
  },
  {
    id: "hbomax",
    sinceVersion: 16,
    name: "HBO Max",
    amount: 3.29,
    category: "suscripciones",
    note: "Mensual.",
  },
  {
    id: "arriendo",
    sinceVersion: 33,
    name: "Arriendo",
    amount: 571.5,
    category: "hogar",
    note: "Fijo mensual. Subió de $550 a $571,50 en agosto de 2026: $21,50 más al mes, $258 al año.",
  },
  {
    // Mismo criterio que el coworking: un cobro grande y espaciado se
    // prorratea para que el mes en que toca no se vea carísimo ni los otros
    // seis baratos. 326 ÷ 7 = 46,57.
    id: "botox",
    sinceVersion: 25,
    name: "Botox hiperhidrosis (cada 7 meses)",
    amount: 46.57,
    category: "salud",
    note: "Son $326 por sesión y se repite cada 7 meses; acá va prorrateado a $46,57/mes. El pago del 13 ago 2026 queda registrado como movimiento excluido para no contarlo dos veces. Anual: $559.",
  },
  {
    // Contratado en octubre de 2026 como temporal hasta enero de 2027. El 6
    // de diciembre lo dictó como fijo: "a René tengo que pagarle a mi
    // empleado 800 siempre cada mes". Ya no tiene fecha de fin.
    id: "programador",
    sinceVersion: 72,
    name: "René (programador)",
    amount: 800,
    category: "negocio",
    note: "$800 al mes, fijo y sin fecha de fin (dictado el 6 dic 2026). Empezó en octubre de 2026 como contrato hasta enero. Si factura con IVA (15 %), cada pago sube a $920.",
  },
  {
    id: "empleada",
    sinceVersion: 72,
    name: "Empleada del hogar",
    amount: 150,
    category: "hogar",
    note: "Unos $150 al mes, cifra redonda dictada el 6 dic 2026.",
  },
  {
    // Renovación del plan de Phisique: en el estado de la Titanium del 4 dic
    // 2026 sale "DTF PHISIQUE 1.111,00, 12 cuotas, facturación 04/02, 92,58".
    // Id nuevo porque "gym" quedó retirado en v18 con el plan anterior.
    id: "gym-2027",
    sinceVersion: 77,
    name: "Gimnasio (Phisique)",
    amount: 92.62,
    category: "salud",
    note: "Plan anual de $1 111 diferido en la Titanium a 12 cuotas de $92,62. El reporte de Diners del 13 dic 2026 ya muestra la primera cuota dentro del periodo que corta el 4 de enero de 2027 (saldo diferido $1 018,38), así que se paga desde enero y termina en diciembre de 2027. El estado de cuenta decía $92,58 desde febrero.",
  },
  COWORKING_COMMITMENT,
];

/**
 * Compromisos que dejaron de existir. Igual que las bajas de cartera: un id por
 * versión, se quita una sola vez, y si él ya lo había borrado a mano esto no
 * hace nada.
 */
const RETIRED_COMMITMENTS: { id: string; sinceVersion: number }[] = [
  // El gimnasio no era "$1 100 cada 15 meses": el estado de cuenta lo muestra
  // como diferido de PHISIQUE WELLNESS CLUB en 12 cuotas de $90,16 — junio
  // salió "(11/12)" y julio "(FINAL)". El plan terminó, así que no hay cuota
  // futura que prorratear.
  { id: "gym", sinceVersion: 18 },
  // Entró en v72 y duró un día: el Claude de René es el cargo de Anthropic de
  // 100 (115 con IVA) que la Titanium trae el 8 de cada mes, confirmado el 6
  // de diciembre. Ya viene dentro del estado de cuenta; como compromiso
  // aparte se contaba dos veces.
  { id: "claude-rene", sinceVersion: 73 },
];
const seedCmt = ({ sinceVersion: _v, ...c }: Commitment & { sinceVersion: number }): Commitment => c;

/**
 * Punto de partida con las cifras reales al 26 de julio de 2026. Solo se usa
 * la primera vez; después manda lo que haya en localStorage.
 */
export function seedState(): FinanceState {
  return {
    version: STATE_VERSION,
    transactions: SEEDED_TXNS.map(seedTxn),
    accounts: [
      // Solo lo que no esté ya en SEEDED_ACCOUNTS: PayPal, Pichincha y
      // ProCredit viven allá, y repetirlos acá creaba dos filas con el mismo
      // id en un tablero recién creado (seedState no pasa por normalize).
      ...SEEDED_ACCOUNTS.map(seedAcc),
      {
        id: "ibkr",
        name: "Interactive Brokers",
        kind: "investment",
        balance: 2000,
      },
    ],
    debts: SEEDED_DEBTS.map(seedDebt),
    receivables: [
      ...SEEDED_RECEIVABLES.map(seedRcv),
    ],
    commitments: SEEDED_COMMITMENTS.map(seedCmt),
    settings: {
      currency: "USD",
      monthlyIncomeGoal: 5000,
      savingsRateGoal: 30,
      // Seis meses de gasto: el colchón estándar, y más necesario todavía
      // cuando el ingreso llega por proyecto.
      emergencyFundGoal: 18000,
      monthlyExpenseEstimate: 2150,
      // financiero sigue al paquete de celular y seguros: bajó de 700 a
      // 161,36 con la precancelación del quirografario.
      budgets: { hogar: 571.5, suscripciones: 200, financiero: 161.36 },
      profile: DEFAULT_PROFILE,
      home: DEFAULT_HOME,
    },
  };
}

/**
 * Frases del perfil que la precancelación del quirografario dejó viejas. Las
 * redacciones anteriores se conservan solo para que la migración a v59 las
 * reconozca literales en un tablero ya guardado: el párrafo de deuda pasó por
 * tres versiones, cada una extendiendo la anterior, y el tablero de él puede
 * tener cualquiera. Si editó el texto a mano, es suyo y no se toca.
 */
const PROFILE_BUNDLE_BEFORE_PAYOFF = "Auto, celular y seguros, 700 en paquete.";
const PROFILE_BUNDLE_SETTLED =
  "Auto, celular y seguros, unos 161 en paquete desde septiembre de 2026, ya sin la cuota del préstamo.";

const PROFILE_DEBT_V1 =
  "Deuda: un solo préstamo, quirografario #17159 en cooperativa. $20.000 originales desembolsados el 24 de octubre de 2024 a 50 cuotas y 13,8% anual. Al 13 de agosto de 2026 van 21 cuotas pagadas, al día y sin mora, con saldo de $13.024,42 y cuota de $538,64. Quedan 29 cuotas, o sea unos $2.400 a $2.600 de interés si se paga hasta el final. Liquidarlo antes es un retorno seguro de 13,8%, pero se paga con liquidez, que es justo lo escaso cuando el ingreso llega por proyecto.";
const PROFILE_DEBT_V2 =
  PROFILE_DEBT_V1 +
  " Dos fechas mandan sobre cualquier plan: la cuota se debita el 27 de cada mes, y la cooperativa solo acepta precancelaciones entre el 1 y el 5. O sea que liquidar siempre implica pagar antes una cuota más.";
const PROFILE_DEBT_V3 =
  PROFILE_DEBT_V2 +
  " Decisión tomada el 20 de agosto de 2026: liquidar el total en la ventana del 1 al 5 de septiembre, en cuanto entre el pago de Helixona. Se evaluó abonar solo una parte para conservar liquidez y se descartó: el dueño prefiere cerrar la deuda de una vez y quedarse con menos colchón. Con eso el gasto mensual baja de unos 3.600 a unos 3.050 y se liberan 538,64 al mes.";
/** De la más larga a la más corta: cada una contiene a la anterior. */
const PROFILE_DEBT_BEFORE_PAYOFF = [PROFILE_DEBT_V3, PROFILE_DEBT_V2, PROFILE_DEBT_V1];
const PROFILE_DEBT_SETTLED =
  "Deuda: ninguna desde septiembre de 2026. El único préstamo era el quirografario #17159 en cooperativa: $20.000 desembolsados el 24 de octubre de 2024 a 50 cuotas y 13,8% anual, cuota de $538,64 debitada el 27 de cada mes. Se precanceló en la primera semana de septiembre de 2026, en la ventana del 1 al 5 que da la cooperativa y tal como se decidió el 20 de agosto: con el pago de Helixona y los traslados desde ProCredit y Pichincha se juntaron $13.525,59 en la cooperativa, se liquidó el saldo y quedaron unos $800. Con eso se ahorran los $2.400 a $2.600 de interés que faltaban y se liberan $538,64 al mes: el gasto fijo baja de unos 3.600 a unos 3.050. El precio fue liquidez: el colchón quedó bajo y la prioridad ahora es reconstruirlo, empezando por reponer ProCredit antes del arriendo del 1 de octubre.";

export const DEFAULT_PROFILE = `Carlos Pozo: Quito, Ecuador. Dueño de MindfulTech.

Ingreso: freelance por proyectos de software, en dólares y en escalada. No hay sueldo fijo, así que los meses son irregulares por naturaleza. Helixona es ingreso recurrente mensual confirmado: julio y agosto de 2026 facturados a ~3.800-3.955 cada uno, con pago a fin del mes siguiente. Por sí solo cubre casi todo el gasto mensual una vez liquidado el préstamo (~3.185). Andrew Sam Binno se comporta igual sin tener acuerdo: cuatro pagos de ~$498 en dieciocho días de agosto, casi $2.000, todos puntuales. Sigo buscando proyectos nuevos.

Gastos: la tarjeta Titanium mueve el grueso del gasto variable, unos 2.100 al mes medidos en el estado de cuenta de julio de 2026 (junio cerró en 4.319 por el viaje a Orlando, no es base). Esa tarjeta no lleva arriendo ni cuota del vehículo: van por fuera. Arriendo 550. ${PROFILE_BUNDLE_SETTLED} IESS 180. Claude/Anthropic ronda los 230-270 al mes con impuestos y va dentro del consumo de la tarjeta.

Metas:
1. Aumentar patrimonio y tener estabilidad, no solo rotar dinero.
2. Sostener la afiliación al IESS sin cortes (afiliado desde agosto de 2026, $180 al mes). Es requisito de entrada: el BIESS pide entre dos y tres años de aportaciones para dar un crédito hipotecario decente, así que cada mes sin aportar corre la fecha en que puedo comprar departamento.
3. Comprar departamento cuando el historial de aportaciones lo permita.

Cuentas: el arriendo sale de ProCredit todos los meses, así que esa cuenta nunca debe bajar de una mensualidad. Wise y PayPal son las cuentas donde cobra al exterior y tardan uno o dos días hábiles en llegar a Ecuador; Pichincha es la operativa local y de ahí sale el pago de la tarjeta Titanium.

${PROFILE_DEBT_SETTLED}

Riesgos a vigilar: concentración de ingreso en pocos clientes, cartera por cobrar creciendo más rápido de lo que se cobra, y meses sin proyecto nuevo.`;

// ------------------------------------------------------------ persistencia --

export function uid(): string {
  try {
    if (typeof crypto !== "undefined" && crypto.randomUUID)
      return crypto.randomUUID();
  } catch {
    /* noop */
  }
  return (
    "id-" +
    Date.now().toString(36) +
    "-" +
    Math.random().toString(36).slice(2, 8)
  );
}

export function loadState(): FinanceState {
  try {
    const raw = localStorage.getItem(STATE_KEY);
    if (!raw) return seedState();
    const parsed = JSON.parse(raw) as FinanceState;
    return normalize(parsed);
  } catch {
    // almacenamiento bloqueado o JSON corrupto — arrancar limpio antes que
    // dejar la pantalla en blanco
    return seedState();
  }
}

export function saveState(s: FinanceState): boolean {
  try {
    localStorage.setItem(STATE_KEY, JSON.stringify(s));
    return true;
  } catch {
    return false;
  }
}

function num(v: unknown, fallback = 0): number {
  const n =
    typeof v === "number" ? v : Number(String(v ?? "").replace(",", "."));
  return Number.isFinite(n) ? n : fallback;
}

function str(v: unknown, fallback = ""): string {
  return typeof v === "string" ? v : fallback;
}

/** Rellena lo que falte y descarta lo que no encaje, sin perder lo válido. */
function normalize(s: Partial<FinanceState> | null): FinanceState {
  const base = seedState();
  if (!s || typeof s !== "object") return base;

  const from = num(s.version, 1) || 1;

  // Bajas dictadas por chat: cuentas por cobrar que resultaron incobrables.
  // Un id por versión — se quita una sola vez; si el dueño la había editado
  // o ya la había borrado él mismo, esto no hace nada.
  const WRITTEN_OFF: { id: string; sinceVersion: number }[] = [
    { id: "wfs-2", sinceVersion: 12 }, // $3 200 de WFS: no se van a cobrar
    // Con esto WFS sale del tablero entero: $4 700 facturados que nunca
    // llegaron a cobrarse.
    { id: "wfs-1", sinceVersion: 34 },
    // 6 nov 2026: "USFQ familias quita". Las facturas 81 y 82 del 4 de agosto
    // (2 750 + 2 400 netos = los 5 150) están autorizadas, así que lo más
    // probable es que ya se cobró y la fila quedó vieja; él no dijo cuál de
    // las dos cosas, solo que salga. Se quita sin registrar ingreso.
    { id: "usfq-familias", sinceVersion: 70 },
    // 6 dic 2026: "esto de Andrew 2.500 actualízalo a lo que te pasé". Lo que
    // pasó ese día fue Helixona 5,2k, PARC 7,6k y Scott 600, sin Andrew: lo
    // leo como que esa lista manda y la fila vieja de Andrew ya no va. No
    // dijo si la cobró (Wise subió unos 7 000 en el mes) o si PARC es el
    // mismo cliente; se quita sin registrar ingreso.
    { id: "andrew-3", sinceVersion: 73 },
  ];
  if (Array.isArray(s.receivables)) {
    const drop = new Set(
      WRITTEN_OFF.filter((w) => w.sinceVersion > from).map((w) => w.id)
    );
    if (drop.size) {
      s = { ...s, receivables: s.receivables.filter((r) => !r || !drop.has(r.id)) };
    }
  }

  // El perfil viaja con los datos cuando se analizan, así que una meta ya
  // cumplida ahí adentro sigue sesgando el análisis. Esta es la única frase
  // que reescribo, y solo si sigue literal: el resto del texto es suyo, y si
  // la editó no la toco.
  if (from < 11 && typeof s.settings?.profile === "string") {
    const stale =
      "2. Afiliarme al IESS y aportar el mínimo de forma continua. Es requisito de entrada:";
    const fresh =
      "2. Sostener la afiliación al IESS sin cortes (afiliado desde agosto de 2026, $180 al mes). Es requisito de entrada:";
    if (s.settings.profile.includes(stale)) {
      s = {
        ...s,
        settings: { ...s.settings, profile: s.settings.profile.replace(stale, fresh) },
      };
    }
  }

  // Misma regla que arriba: una sola frase, y solo si sigue literal. La de
  // gastos era la declarada de memoria; los estados de cuenta de junio y julio
  // la reemplazan por lo medido.
  if (from < 18 && typeof s.settings?.profile === "string") {
    const stale =
      "Gastos: alrededor de 3.000 al mes en total, incluidos arriendo (550) y cuota del vehículo (520). Seguros y afines suman unos 700. Claude: 200.";
    const fresh =
      "Gastos: la tarjeta Titanium mueve el grueso del gasto variable, unos 2.100 al mes medidos en el estado de cuenta de julio de 2026 (junio cerró en 4.319 por el viaje a Orlando, no es base). Esa tarjeta no lleva arriendo ni cuota del vehículo: van por fuera. Arriendo 550. Auto, celular y seguros, 700 en paquete. IESS 180. Claude/Anthropic ronda los 230-270 al mes con impuestos y va dentro del consumo de la tarjeta.";
    if (s.settings.profile.includes(stale)) {
      s = {
        ...s,
        settings: { ...s.settings, profile: s.settings.profile.replace(stale, fresh) },
      };
    }
  }

  // Detalle operativo que el perfil no tenía y que cambia decisiones: de qué
  // cuenta sale cada gasto fijo. Se inserta antes del párrafo de deuda, y solo
  // si ese párrafo sigue literal.
  if (from < 35 && typeof s.settings?.profile === "string") {
    const at = "Deuda: un solo préstamo, quirografario #17159";
    const add =
      "Cuentas: el arriendo sale de ProCredit todos los meses, así que esa cuenta nunca debe bajar de una mensualidad. Wise y PayPal son las cuentas donde cobra al exterior y tardan uno o dos días hábiles en llegar a Ecuador; Pichincha es la operativa local y de ahí sale el pago de la tarjeta Titanium.\n\n";
    if (s.settings.profile.includes(at) && !s.settings.profile.includes("Cuentas: el arriendo sale de ProCredit")) {
      s = {
        ...s,
        settings: { ...s.settings, profile: s.settings.profile.replace(at, add + at) },
      };
    }
  }

  // El quirografario se precanceló en la primera semana de septiembre de
  // 2026, y el perfil viaja con los datos al analizarlos: dejarlo describiendo
  // una deuda viva y un paquete de $700 sesgaría cada análisis. Dos
  // reemplazos, y solo si el texto sigue literal en alguna de sus
  // redacciones; lo que él haya editado a mano es suyo.
  if (from < 59 && typeof s.settings?.profile === "string") {
    const before = s.settings.profile;
    let profile = before;
    const stale = PROFILE_DEBT_BEFORE_PAYOFF.find((v) => before.includes(v));
    if (stale) profile = profile.replace(stale, PROFILE_DEBT_SETTLED);
    if (profile.includes(PROFILE_BUNDLE_BEFORE_PAYOFF)) {
      profile = profile.replace(PROFILE_BUNDLE_BEFORE_PAYOFF, PROFILE_BUNDLE_SETTLED);
    }
    if (profile !== before) {
      s = { ...s, settings: { ...s.settings, profile } };
    }
  }

  // Saldos de cuentas dictados por chat.
  {
    const acc = Array.isArray(s.accounts) ? s.accounts : [];
    const fresh = SEEDED_ACCOUNTS.filter((a) => a.sinceVersion > from);
    if (fresh.length) {
      const byId = new Map(fresh.map((a) => [a.id, seedAcc(a)]));
      const merged = acc.map((a) => {
        const patch = a && byId.get(a.id);
        if (!patch) return a;
        byId.delete(a.id);
        return { ...a, ...patch };
      });
      s = { ...s, accounts: [...merged, ...byId.values()] };
    }
  }

  // El arriendo pasó a ser un compromiso con nombre propio, y el burn se
  // calcula como estimado + compromisos: dejar el estimado en 3 000 lo
  // contaría dos veces. Se baja en los mismos $550, así que el total no se
  // mueve. Solo si sigue en el valor que sembré yo: un número que él haya
  // ajustado a mano es suyo y no se toca.
  if (from < 9 && s.settings && num(s.settings.monthlyExpenseEstimate) === 3000) {
    s = { ...s, settings: { ...s.settings, monthlyExpenseEstimate: 2450 } };
  }

  // Misma corrección que el arriendo, ahora con la cuota del vehículo: los
  // $3 000 declarados la incluían explícitamente, y el paquete de $700 la
  // vuelve a traer. Se descuentan sus $520 del estimado para que el total no
  // la cuente dos veces; si él ya ajustó la cifra a mano, es suya.
  if (from < 17 && s.settings && num(s.settings.monthlyExpenseEstimate) === 2450) {
    s = { ...s, settings: { ...s.settings, monthlyExpenseEstimate: 1930 } };
  }

  // Los $1 930 eran un estimado heredado del "unos 3 000 al mes" declarado.
  // El estado de cuenta de julio pone una cifra medida en su lugar: $2 118,67
  // de consumo, sin arriendo ni cuota del auto adentro (van por fuera, ya
  // nombrados como compromisos), menos los $90,16 de la última cuota del
  // gimnasio, que no se repite. Junio no sirve de base: $4 318,99 con ~$1 950
  // del viaje a Orlando.
  if (from < 18 && s.settings && num(s.settings.monthlyExpenseEstimate) === 1930) {
    s = { ...s, settings: { ...s.settings, monthlyExpenseEstimate: 2030 } };
  }

  // Compromisos dados de baja.
  if (Array.isArray(s.commitments)) {
    const drop = new Set(
      RETIRED_COMMITMENTS.filter((c) => c.sinceVersion > from).map((c) => c.id)
    );
    if (drop.size) {
      s = { ...s, commitments: s.commitments.filter((c) => !c || !drop.has(c.id)) };
    }
  }

  // Deudas liquidadas.
  if (Array.isArray(s.debts)) {
    const drop = new Set(
      RETIRED_DEBTS.filter((d) => d.sinceVersion > from).map((d) => d.id)
    );
    if (drop.size) {
      s = { ...s, debts: s.debts.filter((d) => !d || !drop.has(d.id)) };
    }
  }

  // Deudas: mismo upsert que las cuentas.
  {
    const dbt = Array.isArray(s.debts) ? s.debts : [];
    const fresh = SEEDED_DEBTS.filter((d) => d.sinceVersion > from);
    if (fresh.length) {
      const byId = new Map(fresh.map((d) => [d.id, seedDebt(d)]));
      const merged = dbt.map((d) => {
        const patch = d && byId.get(d.id);
        if (!patch) return d;
        byId.delete(d.id);
        return { ...d, ...patch };
      });
      s = { ...s, debts: [...merged, ...byId.values()] };
    }
  }

  // El presupuesto de hogar existía solo para cubrir el arriendo, así que
  // sube con él. Solo si sigue en la cifra vieja: si él lo ajustó a mano, es
  // suyo.
  if (from < 33 && s.settings?.budgets && num(s.settings.budgets.hogar) === 550) {
    s = {
      ...s,
      settings: { ...s.settings, budgets: { ...s.settings.budgets, hogar: 571.5 } },
    };
  }

  // El presupuesto de financiero existía para cubrir el paquete de auto,
  // celular y seguros, así que baja con él al precancelar el quirografario.
  // Solo si sigue en la cifra que sembré yo.
  if (from < 59 && s.settings?.budgets && num(s.settings.budgets.financiero) === 700) {
    s = {
      ...s,
      settings: { ...s.settings, budgets: { ...s.settings.budgets, financiero: 161.36 } },
    };
  }

  // Segundo ciclo de tarjeta con dato real: el corte del 4 de septiembre va en
  // $2 400 y él calcula que cierra cerca de $2 600. Julio cerró en $2 118,67.
  // Quitando de cada uno lo que ya se cuenta aparte (la última cuota del
  // gimnasio en julio, el botox prorrateado en agosto) quedan ~$2 029 y
  // ~$2 274: el estimado sube de 2 030 al punto medio, 2 150. Solo si sigue en
  // la cifra que sembré yo.
  if (from < 47 && s.settings && num(s.settings.monthlyExpenseEstimate) === 2030) {
    s = { ...s, settings: { ...s.settings, monthlyExpenseEstimate: 2150 } };
  }

  // Compromisos fijos: upsert por versión, igual que las cuentas por cobrar.
  // Así una cuota que cambia (el IESS pasó de 176 a 180 al afiliarse) llega a
  // un tablero ya guardado en vez de quedarse solo en el código.
  {
    const cmt = Array.isArray(s.commitments) ? s.commitments : [];
    const fresh = SEEDED_COMMITMENTS.filter((c) => c.sinceVersion > from);
    if (fresh.length) {
      const byId = new Map(fresh.map((c) => [c.id, seedCmt(c)]));
      const merged = cmt.map((c) => {
        const patch = c && byId.get(c.id);
        if (!patch) return c;
        byId.delete(c.id);
        return { ...c, ...patch };
      });
      s = { ...s, commitments: [...merged, ...byId.values()] };
    }
  }

  // Fechas mal puestas al publicar. Los movimientos se insertan una sola vez
  // por id, así que corregir la fecha en SEEDED_TXNS no alcanza para un
  // tablero que ya los tiene: hay que reescribirlas acá. Solo si siguen en el
  // valor equivocado, para no pisar una fecha que él ya haya ajustado.
  {
    const FIXES: { id: string; wrong: string; right: string }[] = [
      // Publicados como 12 de agosto; en Ecuador todavía era el 13 por la
      // mañana cuando los dictó. El reloj del entorno corre en UTC.
      { id: "txn-2026-08-12-reembolso-500", wrong: "2026-08-12T12:00:00-05:00", right: "2026-08-13T09:00:00-05:00" },
      { id: "txn-2026-08-12-ropa", wrong: "2026-08-12T12:00:00-05:00", right: "2026-08-13T09:00:00-05:00" },
    ];
    if (from < 23 && Array.isArray(s.transactions)) {
      const by = new Map(FIXES.map((f) => [f.id, f]));
      s = {
        ...s,
        transactions: s.transactions.map((t) => {
          const f = t && by.get(t.id);
          return f && t.date === f.wrong ? { ...t, date: f.right } : t;
        }),
      };
    }
  }

  // El botox se publicó como gasto normal antes de saber que se repite cada
  // 7 meses. Ahora vive prorrateado como compromiso, así que el movimiento
  // pasa a excluido: si no, agosto lo paga dos veces.
  if (from < 25 && Array.isArray(s.transactions)) {
    s = {
      ...s,
      transactions: s.transactions.map((t) =>
        t && t.id === "txn-2026-08-13-botox" && !t.excluded ? { ...t, excluded: true } : t
      ),
    };
  }

  // El corte de diciembre se publicó en v71 por el total (4 012,16) antes de
  // saber que el vuelo lo reembolsa Helixona. Solo se reescribe si sigue en
  // esa cifra: si él ya la ajustó a mano, es suya.
  if (from < 74 && Array.isArray(s.transactions)) {
    const fixed = SEEDED_TXNS.find((t) => t.id === "txn-2026-12-04-titanium");
    s = {
      ...s,
      transactions: s.transactions.map((t) =>
        fixed && t && t.id === fixed.id && t.amount === 4012.16
          ? { ...t, amount: fixed.amount, notes: fixed.notes }
          : t
      ),
    };
  }

  // v77: el corte de diciembre ya se pagó (8 dic). Solo cambia la nota, y
  // solo si sigue diciendo que estaba pendiente.
  if (from < 77 && Array.isArray(s.transactions)) {
    const fixed = SEEDED_TXNS.find((t) => t.id === "txn-2026-12-04-titanium");
    s = {
      ...s,
      transactions: s.transactions.map((t) =>
        fixed && t && t.id === fixed.id && typeof t.notes === "string" && t.notes.includes("TODAVÍA PENDIENTE")
          ? { ...t, notes: fixed.notes }
          : t
      ),
    };
  }

  // Movimientos dictados por chat: entra solo lo publicado después de la
  // versión que tiene guardada este tablero. Doble filtro por id, así que ni
  // se duplican al recargar ni resucita uno borrado a mano.
  {
    const txns = Array.isArray(s.transactions) ? s.transactions : [];
    const have = new Set(txns.map((t) => t && t.id));
    const missing = SEEDED_TXNS.filter((t) => t.sinceVersion > from && !have.has(t.id));
    if (missing.length) {
      s = { ...s, transactions: [...txns, ...missing.map(seedTxn)] };
    }
  }

  // Cuentas por cobrar: upsert, no solo insert. Lo publicado después de la
  // versión guardada entra si falta y reescribe la fila si ya estaba, que es
  // como llega una corrección. Una fila borrada a mano no vuelve mientras no
  // suba su `sinceVersion`.
  {
    const rcv = Array.isArray(s.receivables) ? s.receivables : [];
    const fresh = SEEDED_RECEIVABLES.filter((r) => r.sinceVersion > from);
    if (fresh.length) {
      const byId = new Map(fresh.map((r) => [r.id, seedRcv(r)]));
      const merged = rcv.map((r) => {
        const patch = r && byId.get(r.id);
        if (!patch) return r;
        byId.delete(r.id);
        return { ...r, ...patch };
      });
      s = { ...s, receivables: [...merged, ...byId.values()] };
    }
  }
  const seen = new Set<string>();
  const freshId = (id: unknown): string => {
    let v = typeof id === "string" && id ? id : uid();
    while (seen.has(v)) v = uid();
    seen.add(v);
    return v;
  };
  return {
    version: STATE_VERSION,
    transactions: (Array.isArray(s.transactions) ? s.transactions : [])
      .filter((t) => t && typeof t === "object")
      .map((t) => ({
        id: freshId(t.id),
        date: str(t.date, new Date().toISOString()),
        amount: num(t.amount),
        kind: (t.kind === "income" ? "income" : "expense") as Kind,
        category: str(t.category, "otros"),
        merchant: str(t.merchant, "Sin nombre"),
        notes: str(t.notes),
        excluded: Boolean(t.excluded),
        card: str(t.card) || undefined,
      }))
      .filter((t) => t.amount > 0),
    accounts: (Array.isArray(s.accounts) ? s.accounts : base.accounts)
      .filter((a) => a && typeof a.name === "string")
      .map((a) => ({
        id: freshId(a.id),
        name: a.name,
        kind:
          a.kind === "cash" || a.kind === "investment" || a.kind === "asset"
            ? a.kind
            : "bank",
        balance: num(a.balance),
      })),
    debts: (Array.isArray(s.debts) ? s.debts : base.debts)
      .filter((d) => d && typeof d.name === "string")
      .map((d) => ({
        id: freshId(d.id),
        name: d.name,
        balance: num(d.balance),
        monthlyPayment: num(d.monthlyPayment),
      })),
    // sin la clave (estado guardado antes de que existieran) entra la semilla,
    // así el compromiso aparece sin tener que reimportar nada; una lista vacía
    // sí se respeta, para que borrarlos no los resucite en la próxima carga
    commitments: (Array.isArray(s.commitments)
      ? s.commitments
      : base.commitments
    )
      .filter((c) => c && typeof c.name === "string")
      .map((c) => ({
        id: freshId(c.id),
        name: c.name,
        amount: num(c.amount),
        category: str(c.category, "otros"),
        note: str(c.note) || undefined,
      })),
    receivables: (Array.isArray(s.receivables)
      ? s.receivables
      : base.receivables
    )
      .filter((r) => r && typeof r.client === "string")
      .map((r) => ({
        id: freshId(r.id),
        client: r.client,
        amount: num(r.amount),
        status: r.status === "paid" ? "paid" : "pending",
        note: str(r.note) || undefined,
      })),
    settings: {
      currency: str(s.settings?.currency, "USD"),
      monthlyIncomeGoal: num(
        s.settings?.monthlyIncomeGoal,
        base.settings.monthlyIncomeGoal,
      ),
      savingsRateGoal: num(
        s.settings?.savingsRateGoal,
        base.settings.savingsRateGoal,
      ),
      emergencyFundGoal: num(
        s.settings?.emergencyFundGoal,
        base.settings.emergencyFundGoal,
      ),
      monthlyExpenseEstimate: num(
        s.settings?.monthlyExpenseEstimate,
        base.settings.monthlyExpenseEstimate,
      ),
      budgets:
        s.settings?.budgets && typeof s.settings.budgets === "object"
          ? Object.fromEntries(
              Object.entries(s.settings.budgets)
                .map(([k, v]) => [k, num(v)])
                .filter(([, v]) => (v as number) > 0),
            )
          : base.settings.budgets,
      profile: str(s.settings?.profile, base.settings.profile),
      // v71: la meta del departamento. Un tablero anterior no la trae y
      // recibe la dictada; si ya la tiene, cada cifra es suya.
      home:
        s.settings?.home && typeof s.settings.home === "object"
          ? {
              price: num(s.settings.home.price, DEFAULT_HOME.price),
              down: num(s.settings.home.down, DEFAULT_HOME.down),
              target: /^\d{4}-\d{2}$/.test(String(s.settings.home.target))
                ? String(s.settings.home.target)
                : DEFAULT_HOME.target,
              rate: num(s.settings.home.rate, DEFAULT_HOME.rate),
              years: num(s.settings.home.years, DEFAULT_HOME.years),
              costs: Array.isArray(s.settings.home.costs)
                ? (s.settings.home.costs as HomeCost[])
                    .filter((c) => c && typeof c.label === "string")
                    .map((c) => ({ id: str(c.id) || uid(), label: c.label, amount: num(c.amount) }))
                : DEFAULT_HOME.costs,
            }
          : DEFAULT_HOME,
    },
  };
}

// ------------------------------------------------------- respaldo y rescate --

export function exportState(s: FinanceState): void {
  const blob = new Blob([JSON.stringify(s, null, 2)], {
    type: "application/json",
  });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = `mindfultech-finanzas-${new Date().toISOString().slice(0, 10)}.json`;
  document.body.appendChild(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(url);
}

export function parseImport(text: string): FinanceState | null {
  try {
    const parsed = JSON.parse(text) as Partial<FinanceState>;
    if (!parsed || typeof parsed !== "object") return null;
    return normalize(parsed);
  } catch {
    return null;
  }
}

// -------------------------------------------------------------- compuerta --

interface Auth {
  salt: string;
  hash: string;
}

/**
 * Código por defecto, para que el tablero se abra desde el primer día sin
 * pantalla de configuración.
 *
 * Sí: este repositorio es público y este número se lee en el código. No es
 * descuido — es que aquí no hay nada que proteger del mundo. Los datos no
 * viven en un servidor sino en el localStorage de un navegador concreto, así
 * que quien conozca el código y entre desde otra máquina ve un tablero vacío,
 * no las finanzas de nadie. Lo que esta compuerta detiene es a quien pase por
 * delante de ESTA computadora con la sesión abierta, y para eso un número
 * conocido sirve igual. Cámbialo desde Ajustes y el nuevo queda solo aquí,
 * como hash con sal.
 */
export const DEFAULT_PASSCODE = "2201";

function bytesToHex(buf: ArrayBuffer | Uint8Array): string {
  const bytes = buf instanceof Uint8Array ? buf : new Uint8Array(buf);
  return Array.from(bytes)
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
}

function randomSalt(): string {
  try {
    const a = new Uint8Array(16);
    crypto.getRandomValues(a);
    return bytesToHex(a);
  } catch {
    return Math.random().toString(36).slice(2) + Date.now().toString(36);
  }
}

async function hashPass(salt: string, pass: string): Promise<string> {
  const data = new TextEncoder().encode(salt + "|" + pass);
  try {
    if (typeof crypto !== "undefined" && crypto.subtle) {
      return bytesToHex(await crypto.subtle.digest("SHA-256", data));
    }
  } catch {
    /* sigue al respaldo */
  }
  let h = 5381;
  for (let i = 0; i < data.length; i++) h = ((h << 5) + h + data[i]) >>> 0;
  return "djb2-" + h.toString(16);
}

export function hasPasscode(): boolean {
  try {
    return !!localStorage.getItem(AUTH_KEY);
  } catch {
    return false;
  }
}

/** Deja el código por defecto listo la primera vez, sin pedir nada. */
export async function ensureDefaultPasscode(): Promise<void> {
  if (hasPasscode()) return;
  await setPasscode(DEFAULT_PASSCODE);
}

export async function setPasscode(pass: string): Promise<boolean> {
  const salt = randomSalt();
  const auth: Auth = { salt, hash: await hashPass(salt, pass) };
  try {
    localStorage.setItem(AUTH_KEY, JSON.stringify(auth));
    return true;
  } catch {
    return false;
  }
}

export async function verifyPasscode(pass: string): Promise<boolean> {
  try {
    const raw = localStorage.getItem(AUTH_KEY);
    if (!raw) return false;
    const auth = JSON.parse(raw) as Auth;
    return (await hashPass(auth.salt, pass)) === auth.hash;
  } catch {
    return false;
  }
}

export function resetPasscode(): void {
  try {
    localStorage.removeItem(AUTH_KEY);
    sessionStorage.removeItem(UNLOCK_KEY);
  } catch {
    /* noop */
  }
}

export function isUnlocked(): boolean {
  try {
    return sessionStorage.getItem(UNLOCK_KEY) === "1";
  } catch {
    return false;
  }
}

export function setUnlocked(v: boolean): void {
  try {
    if (v) sessionStorage.setItem(UNLOCK_KEY, "1");
    else sessionStorage.removeItem(UNLOCK_KEY);
  } catch {
    /* noop */
  }
}
