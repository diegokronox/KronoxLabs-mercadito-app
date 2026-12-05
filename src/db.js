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

// Lee un valor de config desde IndexedDB
export async function getConfig(clave) {
  const row = await db.config.where({ clave }).first()
  return row?.valor || null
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

// Compatibilidad — se mantienen como async ahora
export async function getNegocio() {
  return await getConfig('negocio_id') || 'mercaito'
}

export async function getPinAdmin() {
  return await getConfig('pin_admin') || '1234'
}

// Mantener exports síncronos para compatibilidad mientras se migra
export const NEGOCIO   = 'mercaito'
export const PIN_ADMIN = '1234'
