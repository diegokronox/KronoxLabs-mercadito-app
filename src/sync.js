import { db, getConfig, setConfig, fijarNegocio, fijarPinAdmin } from './db.js'
import { hashPin, nuevoSalt } from './pin.js'

// ── Ajustes ─────────────────────────────────────────────────────────────
import { URL_BASE, SUFIJO_FLUJO, HEADER_NOMBRE, HEADER_VALOR } from './entorno.js'
const WEBHOOK_HEADER   = HEADER_VALOR
const URL_BASE_DEFECTO = URL_BASE
const TIMEOUT_MS       = 20000
const TAM_LOTE         = 50
const MAX_INTENTOS     = 25      // respuestas de error del servidor antes de dar la operación por fallida
export const APP_VERSION = '2026.12.28-stock'   // viaja en cada operación y queda en sync_ops.app_version

// Operaciones que cambian stock: mientras haya alguna pendiente (o fallida) en este dispositivo,
// la bajada NO pisa el stock local (el servidor aún no la ha contado).
const STOCK_OPS = new Set(['venta', 'venta_corregir', 'factura', 'ajuste_stock'])

// Estados de cola_sync.enviado
const PENDIENTE = 0, ENVIADO = 1, FALLIDO = 2

// Un solo endpoint por lotes (sync-push) para todo esto:
const TIPOS_LOTE = new Set(['producto', 'empleado', 'ajuste_stock', 'venta', 'venta_corregir', 'factura', 'cierre_dia', 'config', 'incidencia', 'incidencia_resolver', 'cierre_reabrir'])
// Operaciones cuyo uid protege la fila local mientras estén pendientes (la bajada no la pisa)
const PROTEGE = new Set(['producto', 'empleado', 'ajuste_stock', 'venta', 'venta_corregir', 'factura', 'cierre_dia', 'incidencia', 'incidencia_resolver', 'cierre_reabrir'])
// flujos anteriores: todavía no migrados a sync-push
const RUTAS_LEGACY = {}      // las incidencias ya viajan por sync-push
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
  // Fase 2: cada dispositivo se identifica con su token (el servidor guarda solo su hash)
  if (path === 'sync-push' || path === 'sync-pull') {
    const t = await getConfig('device_token')
    body = { ...body, app_ver: APP_VERSION, ...(t ? { token: t } : {}) }      // la versión permite al servidor pedir una app más nueva
  }
  const res = await fetch(`${base}/${path}${SUFIJO_FLUJO}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', [HEADER_NOMBRE]: WEBHOOK_HEADER },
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
  uid: p.uid, n: p.n, cat: p.cat, price: p.price, cost: p.cost, stock: p.stock, expiry: p.expiry || '',
  base_ver: p.cat_ver ?? null     // versión del producto que este dispositivo veía al editar (null = creación o dato sin versión)
})
export const empleadoPayload = e => payloadEmpleado(e)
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
    transferRef: s.transferRef || null,
    empleado_uid: await empleadoUidDe(s),
    items: (s.items || []).map(it => ({
      producto_uid: it.producto_uid, n: it.n, price: it.price, cost: it.cost || 0, qty: it.qty })),
    ...extra
  }
}

function payloadFactura(p, extra = {}) {
  return {
    uid: p.uid, invoice: p.invoice || '', supplier: p.supplier, date: p.date, total: p.total,
    lines: (p.lines || []).map(l => ({
      producto_uid: l.producto_uid, name: l.name, cat: l.cat || 'Alimentos', qty: l.qty, cost: l.cost, price: l.price })),
    ...extra
  }
}

// El servidor exige un número de factura. Si el usuario no lo escribió, se envía uno interno único (SN-xxxxxxxx)
// y al bajar se vuelve a mostrar vacío. Se aplica al ENVIAR, así también arregla lo que ya estaba en la cola.
const SIN_NUMERO = /^SN-[0-9A-F]{8}$/
const numeroInterno = uid => 'SN-' + String(uid || crypto.randomUUID()).replace(/-/g, '').slice(0, 8).toUpperCase()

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
  if (accion === 'guardar' && p.id != null) {
    // Versión local: así dos ediciones seguidas sin internet no chocan entre sí. La bajada la corrige con la del servidor.
    //   creación → 0 (el servidor la crea en 0) · edición con versión conocida → +1 · edición sin versión → se deja sin versión
    let nueva
    if (stockAnterior === null) nueva = 0
    else if (p.cat_ver != null) nueva = Number(p.cat_ver) + 1
    if (nueva !== undefined) { p.cat_ver = nueva; await db.productos.update(p.id, { cat_ver: nueva }) }
  }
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

// Incidencias: crear y resolver viajan por sync-push (idempotentes por uid).
export async function encolarIncidencia(i) {
  await encolar('incidencia', {
    uid: i.uid, type: i.type, desc: i.desc,
    product: i.product && i.product !== 'No especificado' ? i.product : null,
    producto_uid: i.producto_uid || null, empleado_uid: i.empleado_uid || null,
    cierre_uid: i.cierre_uid || null      // solo en las solicitudes de reabrir_cierre
  }, 'guardar')
}
export async function encolarIncidenciaResuelta(i) {
  await encolar('incidencia_resolver', { uid: i.uid }, 'guardar')
}

// El admin reabre el cierre de un empleado (y el servidor resuelve la incidencia que lo pidió).
// El cierre no se borra: queda como historial y el empleado puede volver a vender y a cerrar.
export async function encolarCierreReabrir(cierreUid, incidenciaUid) {
  await encolar('cierre_reabrir', { uid: cierreUid, incidencia_uid: incidenciaUid || null }, 'guardar')
}

// Incidencias guardadas en este dispositivo que nunca llegaron al servidor (p. ej. las de versiones anteriores).
async function encolarIncidenciasSinEnviar(negocio) {
  const cola = await db.cola_sync.where('negocio').equals(negocio).toArray()
  const hay = (tipo, uid) => cola.some(c => c.tipo === tipo && c.enviado !== FALLIDO && parseDato(c)?.uid === uid)
  for (const i of await db.incidencias.where('negocio').equals(negocio).toArray()) {
    if (!i.uid || !i.desc) continue
    if (!i.enviada && !hay('incidencia', i.uid)) await encolarIncidencia(i)
    if (i.status === 'resolved' && !i.resuelta_enviada && !hay('incidencia_resolver', i.uid)) await encolarIncidenciaResuelta(i)
  }
}

// Configuración compartida del negocio (hoy solo el porcentaje de salario).
export async function encolarConfig(clave, valor) {
  await encolar('config', { clave, valor }, 'guardar')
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
  const yaMigrado = !!(await getConfig('migracion_sync_v1'))      // ¿este dispositivo ya subió su catálogo con una versión anterior?
  await migrarLocal(id)
  await migrarV2(id)
  // Dispositivos ya activos: su catálogo ya está en el servidor; no se vuelve a sembrar ni a reconciliar.
  if (yaMigrado && !(await getConfig('siembra_catalogo'))) await setConfig('siembra_catalogo', 'previa')
  await encolarIncidenciasSinEnviar(id)
  // Reparación única: volver a bajar todo para corregir stock desfasado
  if (!(await getConfig('reparacion_cursor_v1'))) {
    await setConfig('sync_cursor', 0)
    await setConfig('reparacion_cursor_v1', '1')
  }
  return id
}

// Se ejecuta UNA vez por dispositivo:
//  - datos locales guardados con negocio:'mercaito' pasan a llevar el UUID real
//  - cada fila sincronizable recibe un uid
//  - la cola vieja se limpia (items corruptos, booleanos → números)
//  - el catálogo local NO se sube aquí: lo decide resolverSiembra() con el servidor delante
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

    // El catálogo local YA NO se sube aquí: resolverSiembra() decide, con el servidor delante, si este
    // dispositivo siembra un negocio vacío o se alinea con el catálogo que ya existe.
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

// ── Dispositivo autorizado (Fase 2A) ───────────────────────────────────
// Los datos locales NO se tocan si el dispositivo deja de estar autorizado: solo se detiene la sincronización
// hasta que se vuelva a unir (código del administrador o su PIN).
const oyentesNoAutorizado = []
export function alNoAutorizado(fn) { oyentesNoAutorizado.push(fn) }
async function marcarNoAutorizado() {
  if ((await getConfig('dispositivo_estado')) !== 'no_autorizado') await setConfig('dispositivo_estado', 'no_autorizado')
  for (const fn of oyentesNoAutorizado) { try { fn() } catch (e) { console.warn(e) } }
}
// ── Versión mínima (Fase 2C) ───────────────────────────────────────────
// Si el servidor exige una versión más nueva, esta app deja de sincronizar (sin tocar los datos locales ni la cola) y
// avisa al usuario. Al recargar con la versión nueva, sigue sola.
let appDesactualizada = false
const oyentesVersion = []
export function alAppDesactualizada(fn) { oyentesVersion.push(fn) }
function marcarDesactualizada(minima) {
  appDesactualizada = true
  for (const fn of oyentesVersion) { try { fn(minima) } catch (e) { console.warn(e) } }
}

export async function guardarDispositivo({ token, rol, empleado_uid }) {
  await setConfig('device_token', token)
  await setConfig('device_rol', rol)
  await setConfig('device_empleado_uid', empleado_uid || '')
  await setConfig('dispositivo_estado', 'ok')
}
export async function estadoDispositivo() {
  return {
    token: !!(await getConfig('device_token')),
    rol: (await getConfig('device_rol')) || null,
    empleado_uid: (await getConfig('device_empleado_uid')) || null,
    estado: (await getConfig('dispositivo_estado')) || null
  }
}
// accion: activar_admin | activar_codigo | crear_codigo | listar | revocar | estado
export async function dispositivosApi(accion, datos = {}) {
  const negocio_id = datos.negocio_id || await getNegocioId()
  const token = datos.token !== undefined ? datos.token : ((await getConfig('device_token')) || null)
  try {
    const r = await llamar('dispositivos', { app_ver: APP_VERSION, ...datos, negocio_id, accion, token })
    return r.json || { ok: false, error: `HTTP ${r.status}` }
  } catch (e) {
    return { ok: false, error: 'sin_conexion' }
  }
}

// main.js avisa al usuario cuando el servidor no aplicó un cambio porque otro dispositivo ya lo había modificado
const oyentesConflicto = []
export function alConflicto(fn) { oyentesConflicto.push(fn) }
let bajadaCompleta = false

let repetir = false          // se pidió sincronizar mientras ya había una en curso: se repite al terminar
let reintento = null         // temporizador de reintento tras un fallo (sin red real, servidor ocupado…)
let fallosSeguidos = 0
function programarReintento() {
  clearTimeout(reintento)
  const espera = Math.min(60000, 4000 * 2 ** Math.min(fallosSeguidos, 4))      // 4s, 8s, 16s, 32s, 60s…
  reintento = setTimeout(() => { if (navigator.onLine) sincronizar() }, espera)
}
function pintarGirando(si) {
  if (typeof document === 'undefined') return
  document.getElementById('syncBtn')?.classList.toggle('girando', !!si)
}

// Devuelve {ok, error?, cambios}. Nunca lanza: un fallo deja los datos locales intactos y reintenta solo.
export async function sincronizar(opciones = {}) {
  if (corriendo) { repetir = true; return { ok: true, enCurso: true } }
  const negocio_id = await getNegocioId()
  if (!negocio_id) { await refrescarIndicador(false); return { ok: false, error: 'Sin configurar' } }
  if (!navigator.onLine) { await refrescarIndicador(false); return { ok: false, error: 'Sin conexión' } }

  if ((await getConfig('dispositivo_estado')) === 'no_autorizado') { await refrescarIndicador(false, 'Dispositivo no autorizado'); return { ok: false, error: 'Dispositivo no autorizado' } }
  if (appDesactualizada) { await refrescarIndicador(false, 'App desactualizada: actualiza Mercaito'); return { ok: false, error: 'App desactualizada' } }

  corriendo = true; pintarGirando(true)
  let resultado = { ok: true, cambios: 0 }
  try {
    let cambios = 0
    // PRIMERO BAJAR: un dispositivo no sube nada hasta haber decidido, con el servidor delante, qué hacer con su catálogo local.
    let estado = await getConfig('siembra_catalogo')
    if (!estado) estado = await resolverSiembra(negocio_id)
    let sigueBajando = false
    if (estado === 'remap') {
      cambios += await bajarCambios(negocio_id)
      if (bajadaCompleta) { cambios += await remapearTrasBajada(negocio_id) }
      else sigueBajando = true                                // la bajada inicial aún no termina: se sigue en el próximo ciclo
    }
    if (!sigueBajando) {
      await subirPendientes(negocio_id)
      cambios += await bajarCambios(negocio_id)
      if (!bajadaCompleta) sigueBajando = true
    }
    await refrescarIndicador(true)
    fallosSeguidos = 0; clearTimeout(reintento)
    resultado = { ok: true, cambios }
    // Lo descargado SIEMPRE se muestra en pantalla, también cuando la bajada quedó a medias
    if (cambios > 0) {
      for (const fn of oyentes) { try { await fn() } catch (e) { console.warn(e) } }
    }
    if (sigueBajando) repetir = true                          // quedan datos por bajar: siguiente vuelta inmediata
  } catch (e) {
    console.warn('Sync no disponible:', e.message)
    fallosSeguidos++
    await refrescarIndicador(false, e.message)
    resultado = { ok: false, error: e.message }
    if (!/autorizado|desactualizada|Licencia/i.test(e.message)) programarReintento()
  } finally {
    corriendo = false; pintarGirando(false)
  }
  if (repetir && resultado.ok) { repetir = false; return sincronizar() }
  repetir = false
  return resultado
}
export const intentarSync = sincronizar   // nombre anterior, por compatibilidad

async function subirPendientes(negocio_id) {
  const device_id = await getDeviceId()
  const pendientes = (await db.cola_sync.where('[negocio+enviado]').equals([negocio_id, PENDIENTE]).toArray())
    .sort((a, b) => (b.semilla ? 1 : 0) - (a.semilla ? 1 : 0) || a.id - b.id)   // la siembra del catálogo va antes que lo demás
  let conflictos = 0

  // 1) productos / empleados / ajustes: por lotes, idempotente por op_id
  const delLote = pendientes.filter(i => TIPOS_LOTE.has(i.tipo))
  for (let i = 0; i < delLote.length; i += TAM_LOTE) {
    const lote = []
    for (const it of delLote.slice(i, i + TAM_LOTE)) {
      const dato = parseDato(it)
      if (!dato) { await registrarFallo(it, 'dato ilegible', true); continue }
      // cierres hechos antes de esta versión: solo traen el id local del empleado → se completa con su uid
      if (it.tipo === 'cierre_dia' && !dato.empleado_uid && dato.empleadoId != null) {
        const e = await db.empleados.get(dato.empleadoId)
        if (e?.uid) dato.empleado_uid = e.uid
      }
      if (it.tipo === 'factura' && !String(dato.invoice || '').trim()) dato.invoice = numeroInterno(dato.uid)
      lote.push({ it, op: { op_id: it.op_id, tipo: it.tipo, accion: it.accion || 'guardar', dato, app_ver: APP_VERSION } })
    }
    if (!lote.length) continue

    const r = await llamar('sync-push', { negocio_id, device_id, ops: lote.map(x => x.op) })
    if (!r.ok || r.json?.ok !== true) {
      const msg = r.json?.error || `HTTP ${r.status}`
      if (msg === 'licencia_inactiva') throw new Error('Licencia inactiva o vencida')
      if (msg === 'dispositivo_no_autorizado') { await marcarNoAutorizado(); throw new Error('Dispositivo no autorizado') }
      if (msg === 'app_desactualizada') { marcarDesactualizada(r.json?.minima); throw new Error('App desactualizada') }
      for (const { it } of lote) await registrarFallo(it, msg, false)
      break    // el servidor está fallando: no seguir insistiendo con más lotes
    }
    const porId = new Map((r.json.resultados || []).map(x => [x.op_id, x]))
    for (const { it } of lote) {
      const x = porId.get(it.op_id)
      if (x?.ok) {
        await db.cola_sync.update(it.id, { enviado: ENVIADO, error: null })
        await marcarEnviada(it)
        if (x.conflicto) conflictos++
      } else await registrarFallo(it, x?.error || 'sin respuesta del servidor', !!x?.permanente)
    }
  }

  if (conflictos) for (const fn of oyentesConflicto) { try { fn(conflictos) } catch (e) { console.warn(e) } }

  // 2) flujos anteriores: uno a uno
  for (const it of pendientes.filter(i => RUTAS_LEGACY[i.tipo])) {
    const { path, campo } = RUTAS_LEGACY[it.tipo]
    const dato = parseDato(it)
    if (!dato) { await registrarFallo(it, 'dato ilegible', true); continue }
    const r = await llamar(path, { negocio_id, accion: dato.accion || 'crear', [campo]: dato })
    if (r.ok && r.json?.ok !== false) await db.cola_sync.update(it.id, { enviado: ENVIADO, error: null })
    else await registrarFallo(it, r.json?.error || `HTTP ${r.status}`, false)
  }
}

// Marca la fila local cuando el servidor confirma: así la app puede decir con honestidad "sin enviar".
async function marcarEnviada(it) {
  const d = parseDato(it)
  if (it.tipo === 'cierre_reabrir') {
    if (d?.incidencia_uid) await db.incidencias.where('uid').equals(d.incidencia_uid).modify({ resuelta_enviada: true })
    return
  }
  if (it.tipo !== 'incidencia' && it.tipo !== 'incidencia_resolver') return
  if (!d?.uid) return
  await db.incidencias.where('uid').equals(d.uid).modify(it.tipo === 'incidencia' ? { enviada: true } : { resuelta_enviada: true })
}

// ── Catálogo al unirse a un negocio ─────────────────────────────────────
// Se decide UNA vez por dispositivo, con el servidor delante:
//   · negocio vacío   → este dispositivo siembra su catálogo ('sembrada')
//   · negocio con datos → NO sube su catálogo local; baja el del servidor y reajusta lo pendiente ('remap' → 'omitida')
// Las ventas y compras pendientes de este dispositivo SÍ se suben siempre (son trabajo real).
async function resolverSiembra(negocio_id) {
  const r = await llamar('sync-pull', { negocio_id, since: 0, limit: 1 })
  if (!r.ok || r.json?.ok !== true) {
    const msg = r.json?.error || `HTTP ${r.status}`
    if (msg === 'dispositivo_no_autorizado') { await marcarNoAutorizado(); throw new Error('Dispositivo no autorizado') }
    if (msg === 'app_desactualizada') { marcarDesactualizada(r.json?.minima); throw new Error('App desactualizada') }
    throw new Error(msg === 'licencia_inactiva' ? 'Licencia inactiva o vencida' : `No se pudo consultar el negocio: ${msg}`)
  }
  if (!(Number(r.json.max_seq) > 0)) {                       // el negocio no tiene nada: primer dispositivo
    await sembrarCatalogo(negocio_id)
    await setConfig('siembra_catalogo', 'sembrada')
    return 'sembrada'
  }
  // el negocio ya tiene datos: se guarda qué había en este dispositivo para reconciliarlo tras la bajada
  const prods = await db.productos.where('negocio').equals(negocio_id).toArray()
  const emps  = await db.empleados.where('negocio').equals(negocio_id).toArray()
  await setConfig('catalogo_previo', JSON.stringify({
    productos: prods.map(p => ({ id: p.id, uid: p.uid, n: p.n })),
    empleados: emps.map(e => ({ id: e.id, uid: e.uid, nombre: e.nombre }))
  }))
  await setConfig('siembra_catalogo', 'remap')
  return 'remap'
}

async function sembrarCatalogo(negocio) {
  for (const p of await db.productos.where('negocio').equals(negocio).toArray()) {
    await db.cola_sync.add({ ...nuevoItem(negocio, 'producto', payloadProducto(p)), semilla: true })
  }
  for (const e of await db.empleados.where('negocio').equals(negocio).toArray()) {
    if (!e.pin_hash) continue                                 // sin PIN no se puede crear en el servidor
    await db.cola_sync.add({ ...nuevoItem(negocio, 'empleado', payloadEmpleado(e)), semilla: true })
  }
}

const normNombre = s => String(s ?? '').trim().toLowerCase().replace(/\s+/g, ' ')

// Cambia producto_uid / empleado_uid dentro de cualquier estructura
function remapUids(x, mapa) {
  if (Array.isArray(x)) { x.forEach(v => remapUids(v, mapa)); return }
  if (!x || typeof x !== 'object') return
  for (const k of Object.keys(x)) {
    if ((k === 'producto_uid' || k === 'empleado_uid') && mapa.has(x[k])) x[k] = mapa.get(x[k])
    else remapUids(x[k], mapa)
  }
}

// Tras la primera bajada completa: lo del dispositivo se empareja con lo del servidor por NOMBRE.
// Lo pendiente (ventas, compras, cierres…) se reapunta a los uids del servidor; lo que no existe en el negocio
// no se sube: se descarta y queda anotado en la configuración (catalogo_descartado).
async function remapearTrasBajada(negocio) {
  const previo = JSON.parse(await getConfig('catalogo_previo') || '{"productos":[],"empleados":[]}')
  const viejosP = new Set(previo.productos.map(p => p.id)), viejosE = new Set(previo.empleados.map(e => e.id))
  const nuevosP = (await db.productos.where('negocio').equals(negocio).toArray()).filter(p => !viejosP.has(p.id))
  const nuevosE = (await db.empleados.where('negocio').equals(negocio).toArray()).filter(e => !viejosE.has(e.id))
  const porNombreP = new Map(nuevosP.map(p => [normNombre(p.n), p]))
  const porNombreE = new Map(nuevosE.map(e => [normNombre(e.nombre), e]))

  const mapaUid = new Map(), mapaIdP = new Map(), mapaIdE = new Map(), sinPar = new Set(), descartados = []
  const uidViejoE = new Map(previo.empleados.map(e => [e.id, e.uid]))
  for (const v of previo.productos) {
    const nv = porNombreP.get(normNombre(v.n))
    if (nv) { mapaUid.set(v.uid, nv.uid); mapaIdP.set(v.id, nv.id) } else { sinPar.add(v.uid); descartados.push(v.n) }
  }
  for (const v of previo.empleados) {
    const nv = porNombreE.get(normNombre(v.nombre))
    if (nv) { mapaUid.set(v.uid, nv.uid); mapaIdE.set(v.id, nv.id) } else { sinPar.add(v.uid); descartados.push('(empleado) ' + v.nombre) }
  }

  await db.transaction('rw', [db.productos, db.empleados, db.ventas, db.facturas, db.cierres, db.cola_sync, db.config], async () => {
    // operaciones pendientes
    for (const it of await db.cola_sync.where('negocio').equals(negocio).toArray()) {
      if (it.enviado === ENVIADO) continue
      const d = parseDato(it); if (!d) continue
      if (it.tipo === 'ajuste_stock' && sinPar.has(d.producto_uid)) {
        await db.cola_sync.update(it.id, { enviado: FALLIDO, error: 'el producto de este dispositivo no existe en el negocio' }); continue
      }
      remapUids(d, mapaUid)
      // El servidor nunca recibió el stock de este dispositivo: sus ventas y compras pendientes SÍ deben contar.
      if (it.tipo === 'venta' || it.tipo === 'factura') delete d.sin_stock
      await db.cola_sync.update(it.id, { dato: JSON.stringify(d) })
    }
    // copias locales (para que lo que se ve en pantalla apunte a las filas nuevas)
    for (const v of await db.ventas.where('negocio').equals(negocio).toArray()) {
      let c = false
      if (v.empleado_uid && mapaUid.has(v.empleado_uid)) { v.empleado_uid = mapaUid.get(v.empleado_uid); c = true }
      if (v.empleadoId != null && mapaIdE.has(v.empleadoId)) {
        v.empleado_uid = mapaUid.get(uidViejoE.get(v.empleadoId)) || v.empleado_uid
        v.empleadoId = mapaIdE.get(v.empleadoId); c = true
      }
      for (const i of v.items || []) {
        if (i.producto_uid && mapaUid.has(i.producto_uid)) { i.producto_uid = mapaUid.get(i.producto_uid); c = true }
        if (i.id != null && mapaIdP.has(i.id)) { i.id = mapaIdP.get(i.id); c = true }
      }
      if (c) await db.ventas.put(v)
    }
    for (const f of await db.facturas.where('negocio').equals(negocio).toArray()) {
      let c = false
      for (const l of f.lines || []) {
        if (l.producto_uid && mapaUid.has(l.producto_uid)) { l.producto_uid = mapaUid.get(l.producto_uid); c = true }
        if (l.id != null && mapaIdP.has(l.id)) { l.id = mapaIdP.get(l.id); c = true }
      }
      if (c) await db.facturas.put(f)
    }
    for (const ci of await db.cierres.where('negocio').equals(negocio).toArray()) {
      let c = false
      if (ci.empleado_uid && mapaUid.has(ci.empleado_uid)) { ci.empleado_uid = mapaUid.get(ci.empleado_uid); c = true }
      if (ci.empleadoId != null && mapaIdE.has(ci.empleadoId)) {
        ci.empleado_uid = mapaUid.get(uidViejoE.get(ci.empleadoId)) || ci.empleado_uid
        ci.empleadoId = mapaIdE.get(ci.empleadoId); c = true
      }
      if (c) await db.cierres.put(ci)
    }
    // el catálogo viejo del dispositivo se retira: manda el del servidor
    await db.productos.bulkDelete([...viejosP])
    await db.empleados.bulkDelete([...viejosE])
    await setConfig('catalogo_descartado', JSON.stringify(descartados))
    await setConfig('catalogo_previo', '')
    await setConfig('siembra_catalogo', 'omitida')
  })
  return 1 + descartados.length      // >0: la interfaz se refresca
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
    if (it.tipo === 'config') { if (d?.clave) uids.add('config:' + d.clave); continue }
    const u = d?.uid || d?.producto_uid
    if (u && PROTEGE.has(it.tipo)) uids.add(u)
  }
  return { uids, stockPendiente }
}

export async function bajarCambios(negocio_id) {
  let cursor = Number(await getConfig('sync_cursor')) || 0
  let cambios = 0
  bajadaCompleta = false
  let congelado = false      // si se omitió algo, el cursor no avanza para volver a pedirlo
  for (let pagina = 0; pagina < 50; pagina++) {
    const r = await llamar('sync-pull', { negocio_id, since: cursor, limit: 500 })
    if (!r.ok || r.json?.ok !== true) {
      const msg = r.json?.error || `HTTP ${r.status}`
      if (msg === 'dispositivo_no_autorizado') { await marcarNoAutorizado(); throw new Error('Dispositivo no autorizado') }
      if (msg === 'app_desactualizada') { marcarDesactualizada(r.json?.minima); throw new Error('App desactualizada') }
      throw new Error(msg === 'licencia_inactiva' ? 'Licencia inactiva o vencida' : `Bajada falló: ${msg}`)
    }
    const j = r.json
    const { uids, stockPendiente } = await pendientesLocales(negocio_id)
    cambios += await aplicarPagina(negocio_id, j, uids, stockPendiente)
    cursor = Number(j.max_seq) || cursor
    const filas = [j.productos, j.empleados, j.ventas, j.facturas, j.cierres, j.incidencias].flat().filter(Boolean)
    congelado ||= filas.some(r => uids.has(r.uid)) || (stockPendiente && !!j.productos?.length)
    if (!congelado) await setConfig('sync_cursor', cursor)
    bajadaCompleta = !j.has_more
    if (!j.has_more) break
  }
  return cambios
}

const METODO_LOCAL = { efectivo: 'cash', transferencia: 'transfer', mixto: 'mixed' }
const horaCorta = iso => new Date(iso).toLocaleTimeString('es', { hour: '2-digit', minute: '2-digit' })   // igual que nowTime() de main.js
const fechaHora = iso => new Date(iso).toLocaleString('es')                                               // igual que stamp() de main.js

async function aplicarPagina(negocio_id, j, protegidos, stockPendiente) {
  let n = 0
  await db.transaction('rw', [db.productos, db.empleados, db.ventas, db.facturas, db.cierres, db.incidencias, db.config], async () => {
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
        expiry: r.fecha_caducidad || '',
        cat_ver: Number(r.cat_ver ?? 0)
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

    // uid → fila local, para reconstruir ventas, compras y cierres con los ids de ESTE dispositivo
    const hayRelacionados = (j.ventas?.length || 0) + (j.facturas?.length || 0) + (j.cierres?.length || 0) > 0
    const prodPorUid = new Map(), empPorUid = new Map()
    if (hayRelacionados) {
      for (const p of await db.productos.where('negocio').equals(negocio_id).toArray()) prodPorUid.set(p.uid, p)
      for (const e of await db.empleados.where('negocio').equals(negocio_id).toArray()) empPorUid.set(e.uid, e)
    }

    // ── ventas (con sus artículos y su historial de correcciones). NUNCA tocan stock ni encolan nada.
    const firmaVenta = v => JSON.stringify([v.total, v.method, v.cashAmount, v.transferAmount, v.received, v.change,
      v.status, v.empleadoId ?? null, (v.items || []).map(i => [i.n, i.qty, i.price]), (v.changes || []).length])
    for (const r of j.ventas || []) {
      if (protegidos.has(r.uid)) continue
      const emp = r.empleado_uid ? empPorUid.get(r.empleado_uid) : null
      const quien = emp?.nombre || limpiar(r.empleado_nombre) || 'Empleado'
      const venta = {
        negocio: negocio_id, uid: r.uid, date: r.fecha, time: horaCorta(r.hora), ts: r.hora,
        items: (r.items || []).map(i => ({
          id: prodPorUid.get(i.producto_uid)?.id ?? null, producto_uid: i.producto_uid || null,
          n: limpiar(i.nombre), price: Number(i.precio_unitario), cost: Number(i.costo_unitario || 0), qty: Number(i.cantidad) })),
        total: Number(r.total), method: METODO_LOCAL[r.metodo_pago] || 'cash',
        cashAmount: Number(r.monto_efectivo || 0), transferAmount: Number(r.monto_transferencia || 0),
        received: Number(r.efectivo_recibido || 0), change: Number(r.vuelto || 0),
        empleadoId: emp?.id ?? null, empleado_uid: r.empleado_uid || null,
        empleadoNombre: quien, employee: quien,
        status: r.estado === 'anulada' ? 'void' : 'active',
        ...(r.referencia_transferencia != null ? { transferRef: String(r.referencia_transferencia) } : {})
      }
      const cambios = (r.correcciones || []).map(c => ({
        date: fechaHora(c.fecha), employee: limpiar(c.empleado) || 'Empleado', reason: limpiar(c.motivo),
        before: c.antes || { items: [], total: 0 }, after: c.despues || { items: [], total: 0 } }))
      const local = await db.ventas.where('uid').equals(r.uid).first()
      if (cambios.length > (local?.changes || []).length) venta.changes = cambios     // si el local tiene el mismo historial, se conserva
      if (local) {
        if (firmaVenta({ ...local, ...venta }) === firmaVenta(local)) continue
        await db.ventas.update(local.id, venta)
      } else {
        await db.ventas.add(venta)
      }
      n++
    }

    // ── compras (facturas). Eliminar una compra en otro dispositivo la quita aquí; el stock llega con los productos.
    for (const r of j.facturas || []) {
      if (protegidos.has(r.uid)) continue
      let local = await db.facturas.where('uid').equals(r.uid).first()
      const invRemota = SIN_NUMERO.test(String(r.invoice || '')) ? '' : (r.invoice || '')
      if (!local && invRemota) local = await db.facturas.where('negocio').equals(negocio_id).filter(f => !f.v2 && f.invoice === invRemota && f.supplier === limpiar(r.supplier)).first()   // sin número no se puede emparejar por número
      if (r.deleted_at) {
        if (local) { await db.facturas.delete(local.id); n++ }
        continue
      }
      const factura = {
        negocio: negocio_id, uid: r.uid, date: r.fecha, v2: 1, supplier: limpiar(r.supplier), invoice: limpiar(invRemota),
        total: Number(r.total),
        lines: (r.lines || []).map(l => {
          const p = prodPorUid.get(l.producto_uid)
          return { id: p?.id, producto_uid: l.producto_uid || null, name: limpiar(l.nombre), cat: p?.cat || 'Alimentos',
                   qty: Number(l.cantidad), cost: Number(l.costo_unitario), price: Number(l.precio_venta) }
        })
      }
      if (local) {
        if (local.uid === factura.uid && local.invoice === factura.invoice && Number(local.total) === factura.total
            && (local.lines || []).length === factura.lines.length) continue
        await db.facturas.update(local.id, factura)
      } else {
        await db.facturas.add(factura)
      }
      n++
    }

    // ── cierres de día
    for (const r of j.cierres || []) {
      if (protegidos.has(r.uid)) continue
      const emp = r.empleado_uid ? empPorUid.get(r.empleado_uid) : null
      const cierre = {
        negocio: negocio_id, uid: r.uid, empleadoId: emp?.id ?? null, empleado_uid: r.empleado_uid || null,
        empleadoNombre: emp?.nombre || limpiar(r.empleado_nombre) || 'Empleado', fecha: r.fecha,
        totalVentas: Number(r.total_ventas), cantidadVentas: Number(r.cantidad_ventas), salario: Number(r.salario),
        pctSalario: Number(r.porcentaje_salario),
        desglose: { cash: Number(r.monto_efectivo), transfer: Number(r.monto_transferencia) },
        estado: r.estado === 'reabierto' ? 'reabierto' : 'cerrado',
        timestamp: Date.parse(r.cerrado_at || r.created_at) || Date.now()
      }
      const local = await db.cierres.where('uid').equals(r.uid).first()
      if (local) {
        if (local.totalVentas === cierre.totalVentas && local.salario === cierre.salario
            && local.cantidadVentas === cierre.cantidadVentas && local.empleadoId === cierre.empleadoId
            && (local.estado || 'cerrado') === cierre.estado) continue
        await db.cierres.update(local.id, cierre)
      } else {
        await db.cierres.add(cierre)
      }
      n++
    }

    // ── incidencias (texto de otros dispositivos: siempre limpio)
    for (const r of j.incidencias || []) {
      if (protegidos.has(r.uid)) continue
      const fila = {
        negocio: negocio_id, uid: r.uid,
        date: r.created_at ? fechaHora(r.created_at) : '',
        product: limpiar(r.producto) || 'No especificado', type: limpiar(r.tipo), desc: limpiar(r.descripcion),
        status: r.estado === 'resuelta' ? 'resolved' : 'open',
        empleadoNombre: limpiar(r.empleado_nombre), cierre_uid: r.cierre_uid || null, enviada: true, resuelta_enviada: true
      }
      const local = await db.incidencias.where('uid').equals(r.uid).first()
      if (local) {
        if (local.status === fila.status && local.desc === fila.desc && local.enviada && local.resuelta_enviada) continue
        await db.incidencias.update(local.id, { ...fila, date: local.date || fila.date })
      } else {
        await db.incidencias.add(fila)
      }
      n++
    }

    // ── configuración compartida (porcentaje de salario)
    for (const r of j.config || []) {
      if (r.clave !== 'salaryPct' || protegidos.has('config:salaryPct')) continue
      const valor = Number(r.valor)
      if (!(valor > 0 && valor <= 100)) continue
      const local = await db.config.where({ clave: 'salaryPct' }).first()
      if (local && Number(local.valor) === valor) continue
      if (local) await db.config.update(local.id, { valor }); else await db.config.add({ clave: 'salaryPct', valor, negocio: 'local' })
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
  const btn = document.getElementById('syncBtn')
  const lbl = document.getElementById('syncBtnTxt')
  const todoOk = conectado && !pend && !fallidos
  const estado = !conectado ? 'off' : (fallidos ? 'err' : pend ? 'warn' : 'ok')
  if (led) led.className = 'sync-led' + (todoOk ? ' ok' : '')
  let mensaje
  if (!conectado)      mensaje = 'Sin conexión — datos locales' + (pend ? ` · ${pend} por enviar` : '') + (error ? ` (${error})` : '')
  else if (fallidos)   mensaje = `⚠ ${fallidos} cambio(s) no se pudieron enviar — toca aquí para reintentar`
  else if (pend)       mensaje = `Enviando… ${pend} por enviar`
  else                 mensaje = 'Sincronizado con servidor'
  if (txt) txt.textContent = mensaje
  if (btn) {
    btn.dataset.estado = estado
    btn.title = mensaje + ' · toca para sincronizar ahora'
    if (lbl) lbl.textContent = estado === 'ok' ? 'Sincronizado' : estado === 'off' ? 'Sin conexión' : estado === 'err' ? 'Reintentar' : `Enviando ${pend}`
  }
}

export function actualizarIndicador(conectado) { refrescarIndicador(conectado) }   // nombre anterior

if (typeof window !== 'undefined' && window.addEventListener) {
  // Al volver la conexión: sincroniza ya, y reintenta si la red aún no está lista (el evento 'online' llega antes que el internet real)
  window.addEventListener('online', () => { fallosSeguidos = 0; sincronizar(); setTimeout(() => sincronizar(), 3000) })
  window.addEventListener('offline', () => refrescarIndicador(false))
  // Al volver a abrir/enfocar la app (PWA en segundo plano) se pone al día enseguida
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible' && navigator.onLine) sincronizar() })
  window.addEventListener('focus', () => { if (navigator.onLine) sincronizar() })
}
