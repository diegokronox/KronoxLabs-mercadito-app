import Dexie from 'dexie'

export const db = new Dexie('MercaitoDB')

db.version(1).stores({
  productos:   '++id, negocio, n, cat',
  ventas:      '++id, negocio, date, status',
  facturas:    '++id, negocio, date',
  incidencias: '++id, negocio, status',
  auditoria:   '++id, negocio',
  cola_sync:   '++id, negocio, tipo, enviado'
})

db.version(3).stores({
  productos:   '++id, negocio, n, cat',
  ventas:      '++id, negocio, date, status, empleadoId',
  facturas:    '++id, negocio, date',
  incidencias: '++id, negocio, status',
  auditoria:   '++id, negocio',
  cola_sync:   '++id, negocio, tipo, enviado',
  empleados:   '++id, negocio, nombre, activo',
  cierres:     '++id, negocio, empleadoId, fecha',
  config:      '++id, negocio, clave'
})

// v4: `uid` (identidad global de cada fila, generada en el dispositivo) y cola con op_id.
// Los datos viejos se migran en tiempo de ejecución (ver migrarLocal en sync.js).
db.version(4).stores({
  productos:   '++id, negocio, n, cat, uid',
  ventas:      '++id, negocio, date, status, empleadoId, uid',
  facturas:    '++id, negocio, date, uid',
  incidencias: '++id, negocio, status, uid',
  auditoria:   '++id, negocio',
  cola_sync:   '++id, negocio, tipo, enviado, op_id, [negocio+enviado]',
  empleados:   '++id, negocio, nombre, activo, uid',
  cierres:     '++id, negocio, empleadoId, fecha, uid',
  config:      '++id, negocio, clave'
})

// Lee un valor de config desde IndexedDB
export async function getConfig(clave) {
  const row = await db.config.where({ clave }).first()
  return row?.valor ?? null
}

// Guarda un valor de config en IndexedDB
export async function setConfig(clave, valor) {
  const existing = await db.config.where({ clave }).first()
  if (existing) {
    await db.config.update(existing.id, { valor })
  } else {
    await db.config.add({ clave, valor, negocio: 'local' })
  }
}

// ── Negocio / PIN del dispositivo ───────────────────────────────────────
// ANTES eran constantes ('mercaito' y '1234'). Ahora son "live bindings" de ES modules:
// quien las importa (main.js, auth.js) ve el valor nuevo cuando se llama a fijarNegocio().
// Se fijan al arrancar (iniciarDispositivo) y al activar la licencia.
export let NEGOCIO   = 'mercaito'   // valor previo a la activación
export let PIN_ADMIN = ''           // sin PIN configurado nadie entra como admin

export function fijarNegocio(id)  { NEGOCIO = id }
export function fijarPinAdmin(p)  { PIN_ADMIN = String(p ?? '') }

export async function getNegocio()  { return await getConfig('negocio_id') || 'mercaito' }
export async function getPinAdmin() { return await getConfig('pin_admin') || '' }
