// EXAMPLE DATA ONLY: the dashboard is a design preview. Nothing here comes from the platform; real figures will arrive through the protected /api/admin/* routes.
const wave = (n, base, amp, phase, drift = 0) => Array.from({ length: n }, (_, i) => Math.round(base + amp * Math.sin(i * 0.9 + phase) + drift * i));

export const PERIODS = {
  week:  { labels: ['Lun', 'Mar', 'Mié', 'Jue', 'Vie', 'Sáb', 'Dom'],                                             n: 7  },
  month: { labels: ['S1', 'S2', 'S3', 'S4', 'S5', 'S6', 'S7', 'S8', 'S9', 'S10', 'S11', 'S12'],                   n: 12 },
  year:  { labels: ['Ene', 'Feb', 'Mar', 'Abr', 'May', 'Jun', 'Jul', 'Ago', 'Sep', 'Oct', 'Nov', 'Dic'],         n: 12 },
};

export function chartSeries(tab, period) {
  const n = PERIODS[period].n, k = tab === 'orders' ? 1 : 0.62, shift = period === 'week' ? 0 : period === 'month' ? 1.3 : 2.1;
  return [
    { id: 'paid',     label: 'Pagadas',    color: '#141413', data: wave(n, 52 * k, 26 * k, 0.4 + shift, 1.1) },
    { id: 'canceled', label: 'Canceladas', color: '#8a8a8a', data: wave(n, 34 * k, 18 * k, 2.2 + shift, 0.5) },
    { id: 'all',      label: 'Todas',      color: '#cfcfcf', data: wave(n, 66 * k, 14 * k, 1.1 + shift, 0.8), area: true },
  ];
}

export const SUMMARY = {
  orders: [['Mercado', '3654'], ['Mes pasado', '946'], ['Semana pasada', '654'], ['Hoy', '230']],
  profit: [['Mercado', '2.1k'], ['Mes pasado', '640'], ['Semana pasada', '412'], ['Hoy', '138']],
};

export const TRAFFIC = {
  week:  [['Lun', 801, 4.6, 'up'], ['Mar', 958, 8.2, 'up'], ['Mié', 442, 3.1, 'down'], ['Jue', 787, 12.4, 'up'], ['Vie', 610, 2.7, 'down']],
  month: [['S1', 3210, 5.1, 'up'], ['S2', 2980, 1.9, 'down'], ['S3', 3544, 9.8, 'up'], ['S4', 3102, 4.4, 'down'], ['S5', 3890, 11.3, 'up']],
  year:  [['T1', 9120, 6.2, 'up'], ['T2', 10340, 13.4, 'up'], ['T3', 9780, 5.4, 'down'], ['T4', 11620, 18.8, 'up'], ['T5', 12050, 3.7, 'up']],
};

export const COUNTRIES = [
  { name: 'Estados Unidos', value: 78 }, { name: 'República Dominicana', value: 64 }, { name: 'España', value: 46 },
  { name: 'México', value: 38 }, { name: 'Colombia', value: 27 },
];

export const PROGRESS = [
  { title: 'Beneficio total', value: '572,900', progress: 68, note: '24% menos que la semana pasada' },
  { title: 'Pedidos nuevos', value: '6,378', progress: 54, note: '17% más que la semana pasada' },
  { title: 'Pedidos completados', value: '200,800', progress: 82, note: '8% más que la semana pasada' },
];

export const MENU = [
  { id: 'panel', label: 'Panel', current: true },
  { id: 'secciones', group: 'SECCIONES' },
  { id: 'usuarios', label: 'Usuarios', children: ['Cuentas', 'Sesiones'] },
  { id: 'negocio', label: 'Negocio', children: ['Suscripciones', 'Pedidos'] },
  { id: 'seguridad', label: 'Seguridad', children: ['Entradas de administrador', 'Registro de actividad'] },
];
