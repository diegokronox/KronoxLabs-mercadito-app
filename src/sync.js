import { db, getConfig, setConfig, fijarNegocio, fijarPinAdmin } from './db.js'
import { hashPin, nuevoSalt } from './pin.js'

// ── Ajustes ─────────────────────────────────────────────────────────────
const WEBHOOK_HEADER   = 'Mercaitoapp@hsd2026899654123'   // fase 2: token por dispositivo
const URL_BASE_DEFECTO = 'https://development.kronoxlabs.xyz/webhook'
const TIMEOUT_MS       = 20000
const TAM_LOTE         = 50
const MAX_INTENTOS     = 25      // respuestas de error del servidor antes de dar la operación por fallida

// Operaciones que cambian stock: mientras haya alguna pendiente (o fallida) en este dispositivo,
// la bajada NO pisa el stock local (el servidor aún no la ha contado).
const STOCK_OPS = new Set(['venta', 'venta_corregir', 'factura', 'ajuste_stock'])

// Estados de cola_sync.enviado
const PENDIENTE = 0, ENVIADO = 1, FALLIDO = 2

// Un solo endpoint por lotes (sync-push) para todo esto:
const TIPOS_LOTE = new Set(['producto', 'empleado', 'ajuste_stock', 'venta', 'venta_corregir', 'factura'])
// flujos anteriores: todavía no migrados a sync-push
const RUTAS_LEGACY = {
  incidencia: { path: 'sync-incidencias', campo: 'incidencia' }
  // cierre_dia: aún no existe flujo en n8n → queda en cola hasta que exista
}
const tieneRuta = tipo => TIPOS_LOTE.has(tipo) || !!RUTAS_LEGACY[tipo]

// Texto que viene de otros dispositivos: se limpia para que no pueda inyectar HTML/JS.
//  limpiar:     quita < > ` (suficiente donde el texto va dentro de innerHTML). Conserva apóstrofes: "Café d'la casa".
//  limpiarAttr: además quita ' " \ (para el único valor que se usa dentro de onclick="...'${c}'...": la categoría).
const limpiar     = s => String(s ?? '').replace(/[<>`]/g, '').trim()
const limpiarAttr = s => limpiar(s).replace(/['"\\]/g, '')

// ── Utilidades ──────────────────────────────────────────────────────────
async function getBase()      { return (await getConfig('webhook_url')) || URL_BASE_DEFECTO }
async function getNegocioId() { return await getConfig('negocio_id') }

async function getDeviceId() {
  let id = await getConfig('device_id')
  if (!id) { id = crypto.randomUUID(); await setConfig('device_id', id) }
  return id
}

// Lanza excepción si no hay red (fetch rechaza / timeout). Devuelve siempre {ok,status,json}.
async function llamar(path, body) {
  const base = await getBase()
  const res = await fetch(`${base}/${path}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'Mercaitoapp': WEBHOOK_HEADER },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(TIMEOUT_MS)
  })
  let json = null
  try { json = await res.json() } catch { /* cuerpo vacío o no-JSON */ }
  return { ok: res.ok, status: res.status, json }
}

function parseDato(item) {
  try { return JSON.parse(item.dato) } catch { return null }
}

// ── Cola ────────────────────────────────────────────────────────────────
const payloadProducto = p => ({
  uid: p.uid, n: p.n, cat: p.cat, price: p.price, cost: p.cost, stock: p.stock, expiry: p.expiry || ''
})
const payloadEmpleado = e => ({
  uid: e.uid, nombre: e.nombre, telefono: e.telefono || '', fechaInicio: e.fechaInicio || '',
  activo: e.activo ? 1 : 0, pin_hash: e.pin_hash, pin_salt: e.pin_salt
})

// Hora real de la venta. Las ventas nuevas traen `ts`; las viejas solo `date` + `time` ("14:32").
function tsDeVenta(s) {
  if (s.ts) return s.ts
  const m = /^(\d{1,2}):(\d{2})$/.exec(String(s.time || '').trim())
  if (!m || !s.date) return undefined
  const d = new Date(`${s.date}T${m[1].padStart(2, '0')}:${m[2]}:00`)
  return isNaN(d) ? undefined : d.toISOString()
}

async function empleadoUidDe(s) {
  if (s.empleado_uid) return s.empleado_uid
  if (s.empleadoId) { const e = await db.empleados.get(s.empleadoId); return e?.uid || null }
  return null
}

// extra: p.ej. { sin_stock: true } (operación anterior a la migración: el stock del servidor ya la incluye)
async function payloadVenta(s, extra = {}) {
  return {
    uid: s.uid, date: s.date, ts: tsDeVenta(s), total: s.total, method: s.method,
    cashAmount: s.cashAmount, transferAmount: s.transferAmount, received: s.received, change: s.change,
    empleado_uid: await empleadoUidDe(s),
    items: (s.items || []).map(it => ({
      producto_uid: it.producto_uid, n: it.n, price: it.price, cost: it.cost || 0, qty: it.qty })),
    ...extra
  }
}

function payloadFactura(p, extra = {}) {
  return {
    uid: p.uid, invoice: p.invoice, supplier: p.supplier, date: p.date, total: p.total,
    lines: (p.lines || []).map(l => ({
      producto_uid: l.producto_uid, name: l.name, cat: l.cat || 'Alimentos', qty: l.qty, cost: l.cost, price: l.price })),
    ...extra
  }
}

function nuevoItem(negocio, tipo, dato, accion = 'guardar') {
  return {
    op_id: crypto.randomUUID(), negocio, tipo, accion, fmt: 2,
    dato: JSON.stringify(dato), enviado: PENDIENTE, intentos: 0, error: null,
    fecha: new Date().toISOString()
  }
}

// Encola una operación. Si el dispositivo aún no está activado no se pierde nada:
// al activar, migrarLocal() vuelve a encolar TODOS los productos y empleados locales.
export async function encolar(tipo, dato, accion) {
  const negocio_id = await getNegocioId()
  if (!negocio_id) { console.warn('encolar: dispositivo sin activar, se encolará al activar'); return null }
  try {
    return await db.cola_sync.add(nuevoItem(negocio_id, tipo, dato, accion || dato?.accion || 'guardar'))
  } catch (e) {
    console.error('No se pudo encolar:', e)
    return null
  }
}

// accion: 'guardar' (crear o editar) | 'eliminar'.
// stockAnterior: pásalo al EDITAR; si el stock cambió se envía como ajuste (delta), no como valor absoluto.
export async function encolarProducto(p, accion = 'guardar', stockAnterior = null) {
  await encolar('producto', accion === 'eliminar' ? { uid: p.uid } : payloadProducto(p), accion)
  if (accion === 'guardar' && stockAnterior !== null && Number(p.stock) !== Number(stockAnterior)) {
    await encolar('ajuste_stock', {
      producto_uid: p.uid,
      delta: Number(p.stock) - Number(stockAnterior),
      notas: 'Ajuste manual desde inventario'
    }, 'guardar')
  }
}

// Venta nueva. El stock del servidor baja al llegar; la venta se registra siempre.
export async function encolarVenta(sale) {
  await encolar('venta', await payloadVenta(sale), 'guardar')
}

// Venta editada desde "Editar" (cantidades, cobro). El servidor devuelve el stock anterior y descuenta el nuevo.
export async function encolarVentaCorregida(sale, motivo) {
  await encolar('venta_corregir', await payloadVenta(sale, { reason: motivo }), 'guardar')
}

// Compra (factura). Suma stock y crea los productos nuevos que traiga, UNA sola vez, en el servidor.
// accion: 'guardar' | 'eliminar' (al eliminar, el servidor descuenta el stock de las líneas).
export async function encolarFactura(purchase, accion = 'guardar') {
  await encolar('factura', payloadFactura(purchase), accion)
}

export async function encolarEmpleado(e, accion = 'guardar') {
  await encolar('empleado', accion === 'eliminar' ? { uid: e.uid } : payloadEmpleado(e), accion)
}

async function registrarFallo(item, mensaje, permanente) {
  const intentos = (item.intentos || 0) + 1
  await db.cola_sync.update(item.id, {
    intentos,
    error: String(mensaje).slice(0, 300),
    enviado: (permanente || intentos >= MAX_INTENTOS) ? FALLIDO : PENDIENTE
  })
}

export async function reintentarFallidos() {
  await db.cola_sync.where('enviado').equals(FALLIDO).modify({ enviado: PENDIENTE, intentos: 0, error: null })
}

// ── Arranque del dispositivo ────────────────────────────────────────────
// Llamar al iniciar la app Y justo después de activar la licencia.
export async function iniciarDispositivo() {
  const id = await getNegocioId()
  if (!id) return null
  fijarNegocio(id)
  fijarPinAdmin(await getConfig('pin_admin'))
  await migrarLocal(id)
  await migrarV2(id)
  return id
}

// Se ejecuta UNA vez por dispositivo:
//  - datos locales guardados con negocio:'mercaito' pasan a llevar el UUID real
//  - cada fila sincronizable recibe un uid
//  - la cola vieja se limpia (items corruptos, booleanos → números)
//  - todos los productos y empleados locales se vuelven a encolar (subida completa e idempotente)
async function migrarLocal(negocio) {
  if (await getConfig('migracion_sync_v1')) return

  // los hashes se calculan ANTES de la transacción (no se puede esperar WebCrypto dentro de una tx de Dexie)
  const empleadosPrev = await db.empleados.toArray()
  const hashes = new Map()
  for (const e of empleadosPrev) {
    if (!e.pin_hash && e.pin) {
      const salt = nuevoSalt()
      hashes.set(e.id, { pin_salt: salt, pin_hash: await hashPin(e.pin, salt) })
    }
  }

  const retag = [db.productos, db.ventas, db.facturas, db.incidencias, db.auditoria, db.empleados, db.cierres]
  const conUid = [db.productos, db.empleados, db.ventas, db.facturas, db.incidencias, db.cierres]

  await db.transaction('rw', [...retag, db.cola_sync], async () => {
    for (const t of retag) await t.where('negocio').equals('mercaito').modify({ negocio })
    for (const t of conUid) await t.filter(r => !r.uid).modify(r => { r.uid = crypto.randomUUID() })

    for (const [id, h] of hashes) await db.empleados.update(id, h)

    for (const it of await db.cola_sync.toArray()) {
      const valido = typeof it.tipo === 'string' && typeof it.dato === 'string'
      const enviado = it.enviado === true || it.enviado === ENVIADO ? ENVIADO
                    : it.enviado === FALLIDO ? FALLIDO : PENDIENTE
      // basura (p.ej. el cierre mal encolado que bloqueaba la cola) y producto/empleado pendientes
      // con el formato viejo → se eliminan; se reemplazan por la subida completa de abajo
      if (!valido || (enviado === PENDIENTE && (it.tipo === 'producto' || it.tipo === 'empleado'))) {
        await db.cola_sync.delete(it.id); continue
      }
      await db.cola_sync.update(it.id, {
        op_id: it.op_id || crypto.randomUUID(),
        negocio: it.negocio === 'mercaito' ? negocio : it.negocio,
        enviado, intentos: it.intentos ?? 0, error: it.error ?? null
      })
    }

    for (const p of await db.productos.where('negocio').equals(negocio).toArray()) {
      await db.cola_sync.add(nuevoItem(negocio, 'producto', payloadProducto(p)))
    }
    for (const e of await db.empleados.where('negocio').equals(negocio).toArray()) {
      const h = hashes.get(e.id) || e
      if (!h.pin_hash) continue                     // sin PIN no se puede crear en el servidor
      await db.cola_sync.add(nuevoItem(negocio, 'empleado', payloadEmpleado({ ...e, ...h })))
    }
  })

  await setConfig('migracion_sync_v1', new Date().toISOString())
}

// Se ejecuta UNA vez: las ventas y compras que quedaron pendientes (o fallidas) en el formato
// anterior se reconstruyen desde los datos locales y pasan a viajar por sync-push.
// Las anteriores a la migración v1 de este dispositivo se marcan sin_stock: su efecto en el stock
// ya estaba dentro del stock que ese dispositivo subió al servidor (no se descuentan dos veces).
async function migrarV2(negocio) {
  if (await getConfig('migracion_sync_v2')) return
  const corte = Date.parse(await getConfig('migracion_sync_v1') || '')

  await db.transaction('rw', [db.ventas, db.facturas, db.empleados, db.cola_sync], async () => {
    const items = await db.cola_sync.where('negocio').equals(negocio).toArray()
    for (const it of items) {
      if (it.fmt === 2 || (it.tipo !== 'venta' && it.tipo !== 'factura')) continue
      if (it.enviado !== PENDIENTE && it.enviado !== FALLIDO) continue
      const viejo = parseDato(it)
      const anterior = !(Date.parse(it.fecha) >= corte)     // sin fecha válida → se trata como anterior
      let nuevo = null
      if (viejo) {
        const tabla = it.tipo === 'venta' ? db.ventas : db.facturas
        const local = (viejo.uid && await tabla.where('uid').equals(viejo.uid).first())
                   || (viejo.id != null ? await tabla.get(viejo.id) : null)
        if (local) {
          const extra = anterior ? { sin_stock: true } : {}
          nuevo = it.tipo === 'venta' ? await payloadVenta(local, extra) : payloadFactura(local, extra)
        }
      }
      await db.cola_sync.delete(it.id)
      // Se vuelve a encolar AL FINAL: así viaja después de los productos y empleados que referencia
      // (la cola se envía en orden de id). Si ya no existe localmente, simplemente no se reenvía.
      if (nuevo) await db.cola_sync.add(nuevoItem(negocio, it.tipo, nuevo))
    }
  })
  await setConfig('migracion_sync_v2', new Date().toISOString())
}

// ── Sincronización (subida + bajada) ────────────────────────────────────
let corriendo = false
const oyentes = []

// main.js registra aquí lo que debe hacer cuando llegan datos nuevos del servidor
export function alCambiarDatos(fn) { oyentes.push(fn) }

export async function sincronizar() {
  if (corriendo) return
  const negocio_id = await getNegocioId()
  if (!negocio_id || !navigator.onLine) { await refrescarIndicador(false); return }

  corriendo = true
  try {
    await subirPendientes(negocio_id)
    const cambios = await bajarCambios(negocio_id)
    await refrescarIndicador(true)
    if (cambios > 0) {
      for (const fn of oyentes) { try { await fn() } catch (e) { console.warn(e) } }
    }
  } catch (e) {
    console.warn('Sync no disponible:', e.message)
    await refrescarIndicador(false, e.message)
  } finally {
    corriendo = false
  }
}
export const intentarSync = sincronizar   // nombre anterior, por compatibilidad

async function subirPendientes(negocio_id) {
  const device_id = await getDeviceId()
  const pendientes = (await db.cola_sync.where('[negocio+enviado]').equals([negocio_id, PENDIENTE]).toArray())
    .sort((a, b) => a.id - b.id)

  // 1) productos / empleados / ajustes: por lotes, idempotente por op_id
  const delLote = pendientes.filter(i => TIPOS_LOTE.has(i.tipo))
  for (let i = 0; i < delLote.length; i += TAM_LOTE) {
    const lote = []
    for (const it of delLote.slice(i, i + TAM_LOTE)) {
      const dato = parseDato(it)
      if (!dato) { await registrarFallo(it, 'dato ilegible', true); continue }
      lote.push({ it, op: { op_id: it.op_id, tipo: it.tipo, accion: it.accion || 'guardar', dato } })
    }
    if (!lote.length) continue

    const r = await llamar('sync-push', { negocio_id, device_id, ops: lote.map(x => x.op) })
    if (!r.ok || r.json?.ok !== true) {
      const msg = r.json?.error || `HTTP ${r.status}`
      if (msg === 'licencia_inactiva') throw new Error('Licencia inactiva o vencida')
      for (const { it } of lote) await registrarFallo(it, msg, false)
      break    // el servidor está fallando: no seguir insistiendo con más lotes
    }
    const porId = new Map((r.json.resultados || []).map(x => [x.op_id, x]))
    for (const { it } of lote) {
      const x = porId.get(it.op_id)
      if (x?.ok) await db.cola_sync.update(it.id, { enviado: ENVIADO, error: null })
      else await registrarFallo(it, x?.error || 'sin respuesta del servidor', !!x?.permanente)
    }
  }

  // 2) flujos anteriores (ventas, facturas, incidencias): uno a uno
  for (const it of pendientes.filter(i => RUTAS_LEGACY[i.tipo])) {
    const { path, campo } = RUTAS_LEGACY[it.tipo]
    const dato = parseDato(it)
    if (!dato) { await registrarFallo(it, 'dato ilegible', true); continue }
    const r = await llamar(path, { negocio_id, accion: dato.accion || 'crear', [campo]: dato })
    if (r.ok && r.json?.ok !== false) await db.cola_sync.update(it.id, { enviado: ENVIADO, error: null })
    else await registrarFallo(it, r.json?.error || `HTTP ${r.status}`, false)
  }
}

// uids de filas con cambios locales aún sin subir (la bajada no las pisa) y si hay
// operaciones de stock pendientes/fallidas (entonces la bajada tampoco pisa el stock local).
async function pendientesLocales(negocio_id) {
  const uids = new Set()
  let stockPendiente = false
  const todos = await db.cola_sync.where('negocio').equals(negocio_id).toArray()
  for (const it of todos) {
    if (it.enviado === ENVIADO) continue
    if (STOCK_OPS.has(it.tipo)) stockPendiente = true
    if (it.enviado !== PENDIENTE || !TIPOS_LOTE.has(it.tipo)) continue
    const d = parseDato(it)
    const u = d?.uid || d?.producto_uid
    if (u && (it.tipo === 'producto' || it.tipo === 'empleado' || it.tipo === 'ajuste_stock')) uids.add(u)
  }
  return { uids, stockPendiente }
}

export async function bajarCambios(negocio_id) {
  let cursor = Number(await getConfig('sync_cursor')) || 0
  let cambios = 0
  for (let pagina = 0; pagina < 50; pagina++) {
    const r = await llamar('sync-pull', { negocio_id, since: cursor, limit: 500 })
    if (!r.ok || r.json?.ok !== true) {
      const msg = r.json?.error || `HTTP ${r.status}`
      throw new Error(msg === 'licencia_inactiva' ? 'Licencia inactiva o vencida' : `Bajada falló: ${msg}`)
    }
    const j = r.json
    const { uids, stockPendiente } = await pendientesLocales(negocio_id)
    cambios += await aplicarPagina(negocio_id, j, uids, stockPendiente)
    cursor = Number(j.max_seq) || cursor
    await setConfig('sync_cursor', cursor)
    if (!j.has_more) break
  }
  return cambios
}

async function aplicarPagina(negocio_id, j, protegidos, stockPendiente) {
  let n = 0
  await db.transaction('rw', db.productos, db.empleados, async () => {
    for (const r of j.productos || []) {
      if (protegidos.has(r.uid)) continue
      const local = await db.productos.where('uid').equals(r.uid).first()
      if (r.deleted_at || r.activo === false) {
        if (local) { await db.productos.delete(local.id); n++ }
        continue
      }
      const nuevo = {
        negocio: negocio_id, uid: r.uid,
        n: limpiar(r.nombre), cat: limpiarAttr(r.categoria) || 'Alimentos',   // solo la categoría va dentro de un onclick="...'${c}'..."
        price: Number(r.precio_venta), cost: Number(r.costo_unitario || 0),
        stock: (local && stockPendiente) ? local.stock : Number(r.stock || 0),
        expiry: r.fecha_caducidad || ''
      }
      if (local) await db.productos.update(local.id, nuevo)
      else await db.productos.add(nuevo)
      n++
    }

    for (const r of j.empleados || []) {
      if (protegidos.has(r.uid)) continue
      const local = await db.empleados.where('uid').equals(r.uid).first()
      if (r.deleted_at) {
        if (local) { await db.empleados.delete(local.id); n++ }
        continue
      }
      const nuevo = {
        negocio: negocio_id, uid: r.uid,
        nombre: limpiar(r.nombre), telefono: limpiar(r.telefono),
        fechaInicio: r.fecha_inicio || '', activo: r.activo ? 1 : 0,
        pin_hash: r.pin_hash || undefined, pin_salt: r.pin_salt || undefined
      }
      if (local) {
        if (local.pin_hash !== r.pin_hash) nuevo.pin = undefined    // el PIN cambió en otro dispositivo
        await db.empleados.update(local.id, nuevo)
      } else {
        await db.empleados.add(nuevo)
      }
      n++
    }
  })
  return n
}

// ── Indicador de estado ─────────────────────────────────────────────────
export async function refrescarIndicador(conectado, error = null) {
  let pend = 0, fallidos = 0
  const negocio = await getNegocioId()
  if (negocio) {
    const todos = await db.cola_sync.where('negocio').equals(negocio).toArray()
    pend     = todos.filter(i => i.enviado === PENDIENTE && tieneRuta(i.tipo)).length
    fallidos = todos.filter(i => i.enviado === FALLIDO).length
  }
  pintarIndicador(conectado, pend, fallidos, error)
}

function pintarIndicador(conectado, pend, fallidos, error) {
  if (typeof document === 'undefined') return
  const led = document.getElementById('syncLed')
  const txt = document.getElementById('syncTxt')
  if (!led || !txt) return
  const todoOk = conectado && !pend && !fallidos
  led.className = 'sync-led' + (todoOk ? ' ok' : '')
  if (!conectado)      txt.textContent = 'Sin conexión — datos locales' + (pend ? ` · ${pend} por enviar` : '') + (error ? ` (${error})` : '')
  else if (fallidos)   txt.textContent = `⚠ ${fallidos} cambio(s) no se pudieron enviar — toca aquí para reintentar`
  else if (pend)       txt.textContent = `Enviando… ${pend} por enviar`
  else                 txt.textContent = 'Sincronizado con servidor'
}

export function actualizarIndicador(conectado) { refrescarIndicador(conectado) }   // nombre anterior

if (typeof window !== 'undefined' && window.addEventListener) {
  window.addEventListener('online',  () => sincronizar())
  window.addEventListener('offline', () => refrescarIndicador(false))
}
