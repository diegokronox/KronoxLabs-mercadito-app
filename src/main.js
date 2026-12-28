import './style.css'
import { db } from './db.js'
import { NEGOCIO, PIN_ADMIN, loginEmployee, getEmployee, logout } from './auth.js'
import { getConfig, setConfig, fijarPinAdmin } from './db.js'
import { encolar, encolarProducto, encolarEmpleado, encolarVenta, encolarVentaCorregida, encolarFactura, encolarConfig, encolarIncidencia, encolarIncidenciaResuelta, encolarCierreReabrir, sincronizar, iniciarDispositivo, alCambiarDatos, alConflicto, reintentarFallidos, actualizarIndicador, dispositivosApi, guardarDispositivo, estadoDispositivo, alNoAutorizado, alAppDesactualizada, empleadoPayload } from './sync.js'
import { hashPin, nuevoSalt } from './pin.js'
import { URL_BASE, SUFIJO_FLUJO, HEADER_NOMBRE, HEADER_VALOR } from './entorno.js'

const CATS = ['Alimentos','Bebidas','Lácteos','Cárnicos','Aseo','Limpieza','Dulcería','Café','Bazar']


const ADMIN_NAV = [
  ['dashboard','Resumen','<svg viewBox="0 0 24 24"><rect x="3" y="3" width="7" height="7" rx="1.5"/><rect x="14" y="3" width="7" height="7" rx="1.5"/><rect x="3" y="14" width="7" height="7" rx="1.5"/><rect x="14" y="14" width="7" height="7" rx="1.5"/></svg>'],
  ['inventory','Inventario','<svg viewBox="0 0 24 24"><path d="M21 16V8a2 2 0 0 0-1-1.73l-7-4a2 2 0 0 0-2 0l-7 4A2 2 0 0 0 3 8v8a2 2 0 0 0 1 1.73l7 4a2 2 0 0 0 2 0l7-4A2 2 0 0 0 21 16z"/></svg>'],
  ['purchases','Compras','<svg viewBox="0 0 24 24"><path d="M6 2L3 6v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2V6l-3-4z"/><line x1="3" y1="6" x2="21" y2="6"/><path d="M16 10a4 4 0 0 1-8 0"/></svg>'],
  ['reports','Reportes','<svg viewBox="0 0 24 24"><line x1="18" y1="20" x2="18" y2="10"/><line x1="12" y1="20" x2="12" y2="4"/><line x1="6" y1="20" x2="6" y2="14"/></svg>'],
  ['issues','Incidencias','<svg viewBox="0 0 24 24"><circle cx="12" cy="12" r="10"/><line x1="12" y1="8" x2="12" y2="12"/><line x1="12" y1="16" x2="12.01" y2="16"/></svg>'],
  ['audit','Auditoría','<svg viewBox="0 0 24 24"><polyline points="22 12 18 12 15 21 9 3 6 12 2 12"/></svg>'],
  ['cierres','Cierres','<svg viewBox="0 0 24 24"><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/><polyline points="14 2 14 8 20 8"/><line x1="9" y1="13" x2="15" y2="13"/><line x1="9" y1="17" x2="15" y2="17"/></svg>'],
  ['dispositivos','Dispositivos','<svg viewBox="0 0 24 24"><rect x="5" y="2" width="14" height="20" rx="2"/><line x1="12" y1="18" x2="12.01" y2="18"/></svg>'],
  ['empleados','Empleados','<svg viewBox="0 0 24 24"><path d="M17 21v-2a4 4 0 0 0-4-4H5a4 4 0 0 0-4 4v2"/><circle cx="9" cy="7" r="4"/><path d="M23 21v-2a4 4 0 0 0-3-3.87"/><path d="M16 3.13a4 4 0 0 1 0 7.75"/></svg>'],
]
const EMP_NAV = [
  ['sale','Nueva venta','<svg viewBox="0 0 24 24"><circle cx="9" cy="21" r="1"/><circle cx="20" cy="21" r="1"/><path d="M1 1h4l2.68 13.39a2 2 0 0 0 2 1.61h9.72a2 2 0 0 0 2-1.61L23 6H6"/></svg>'],
  ['salarios','Mis salarios','<svg viewBox="0 0 24 24"><line x1="12" y1="1" x2="12" y2="23"/><path d="M17 5H9.5a3.5 3.5 0 0 0 0 7h5a3.5 3.5 0 0 1 0 7H6"/></svg>'],
  ['ultimo','Último cierre','<svg viewBox="0 0 24 24"><polyline points="20 6 9 17 4 12"/></svg>'],
  ['history','Mis ventas','<svg viewBox="0 0 24 24"><rect x="5" y="2" width="14" height="20" rx="2"/><line x1="9" y1="9" x2="15" y2="9"/><line x1="9" y1="13" x2="15" y2="13"/><line x1="9" y1="17" x2="13" y2="17"/></svg>'],
  ['issues','Reportar','<svg viewBox="0 0 24 24"><line x1="22" y1="2" x2="11" y2="13"/><polygon points="22 2 15 22 11 13 2 9 22 2"/></svg>'],
]
const TITLES = {
  dashboard:'Resumen general', inventory:'Inventario', purchases:'Compras y facturas',
  reports:'Reportes', issues:'Incidencias', audit:'Auditoría',
  sale:'Nueva venta', history:'Mis ventas', empleados:'Empleados', salarios:'Mis salarios', dispositivos:'Dispositivos', cierres:'Cierres de empleados'
}

let products=[], sales=[], purchases=[], issues=[], auditLog=[]
let role='employee', currentPage='sale', cart=[], saleCat='Todos'
let draftLines=[], payMethod='cash', editingSaleId=null, pinBuffer=''
let globalMargin = 30
let salaryPct = 4

const $       = id => document.getElementById(id)
const money   = n  => 'CUP ' + Number(n || 0).toFixed(2)
const dateISO = () => { const d = new Date(); return d.getFullYear() + '-' + String(d.getMonth()+1).padStart(2,'0') + '-' + String(d.getDate()).padStart(2,'0') }
const nowTime = () => new Date().toLocaleTimeString('es', {hour:'2-digit', minute:'2-digit'})
const stamp   = () => new Date().toLocaleString('es')

// Suma o resta sobre el valor guardado en la base local (no sobre la copia en pantalla)
async function moverStock(id, delta, extra = {}) {
  if (id == null) return
  await db.productos.where(':id').equals(id).modify(r => { r.stock += delta; Object.assign(r, extra) })
  const p = products.find(x => x.id === id), fila = await db.productos.get(id)
  if (p && fila) Object.assign(p, fila)
}
let stockAlAbrir = 0

async function cargarDatos() {
  products  = await db.productos.where('negocio').equals(NEGOCIO).toArray()
  sales     = await db.ventas.where('negocio').equals(NEGOCIO).toArray()
  purchases = await db.facturas.where('negocio').equals(NEGOCIO).toArray()
  issues    = await db.incidencias.where('negocio').equals(NEGOCIO).toArray()
  auditLog  = await db.auditoria.where('negocio').equals(NEGOCIO).toArray()
}

async function registrarAudit(action, detail) {
  const entry = {negocio:NEGOCIO, date:stamp(), action, detail, origin: role==='admin'?'Administrador':'Empleado'}
  await db.auditoria.add(entry)
  auditLog.unshift(entry)
}

function toast(msg, ok=true) {
  $('toastMsg').textContent = msg
  const t = $('toast')
  t.style.display = 'flex'
  t.style.background = ok ? 'var(--ink)' : 'var(--red)'
  clearTimeout(window._toast)
  window._toast = setTimeout(() => t.style.display = 'none', 2500)
}

function toggleSidebar() { $('sidebar').classList.toggle('open'); $('sidebarOverlay').classList.toggle('open') }
function closeSidebar()  { $('sidebar').classList.remove('open'); $('sidebarOverlay').classList.remove('open') }
function openModal(id)   { $(id).classList.add('open') }
function closeModal(id)  { $(id).classList.remove('open') }
// ── CONFIGURACIÓN INICIAL ──────────────────────────────────────────────
// ── Acciones de administración con PIN verificado en el servidor (2B) ──
// Reabrir un cierre, cambiar el % de salario y crear/editar/desactivar/eliminar empleados se hacen EN LÍNEA:
// el servidor comprueba el PIN y aplica el cambio; solo entonces se refleja aquí. No van por la cola sin conexión.
let pinResolver = null
function pedirPinAdmin(titulo) {
  return new Promise(res => {
    pinResolver = res
    $('pinConfirmTitulo').textContent = titulo || 'Confirma con tu PIN de administrador'
    $('pinConfirmInput').value = ''
    openModal('pinConfirmModal'); setTimeout(() => $('pinConfirmInput')?.focus(), 50)
  })
}
function pinConfirmar(acepta) {
  const v = acepta ? String($('pinConfirmInput').value).trim() : null
  if (acepta && !/^\d{4}$/.test(v)) { toast('El PIN tiene 4 dígitos', false); return }
  closeModal('pinConfirmModal'); $('pinConfirmInput').value = ''
  const r = pinResolver; pinResolver = null; if (r) r(v)
}
async function accionAdmin(accion, dato, titulo) {
  const est = await estadoDispositivo()
  if (!est.token || est.rol !== 'admin') { toast('Primero autoriza este dispositivo como administrador (menú Dispositivos)', false); return false }
  if (!navigator.onLine) { toast('Necesitas conexión a internet para esta acción', false); return false }
  for (;;) {
    const pin = await pedirPinAdmin(titulo)
    if (!pin) return false
    const r = await dispositivosApi(accion, { pin, dato })
    if (r.ok) return true
    if (r.error === 'pin_incorrecto') { toast(msgDisp(r), false); continue }          // vuelve a pedir el PIN
    toast(r.error === 'rechazado' ? 'El servidor no aceptó el cambio: ' + (r.detalle || '') : msgDisp(r), false)
    return false
  }
}

const ERR_DISP = {
  pin_nuevo_invalido: () => 'El PIN nuevo debe tener exactamente 4 dígitos.',
  pin_incorrecto: r => `PIN incorrecto. Te quedan ${r.intentos_restantes} intento(s).`,
  pin_bloqueado: r => `Demasiados intentos. Inténtalo de nuevo a las ${hhmm(r.hasta)}.`,
  pin_no_configurado: () => 'Este negocio aún no tiene PIN de administrador en el servidor. Pide a Kronox que lo configure.',
  codigo_invalido: () => 'Código inválido o vencido. Pide uno nuevo al administrador.',
  union_bloqueado: r => `Demasiados intentos. Inténtalo de nuevo a las ${hhmm(r.hasta)}.`,
  empleado_no_encontrado: () => 'Ese empleado ya no existe o está inactivo.',
  licencia_inactiva: () => 'Licencia no válida. Contacta a Kronox.',
  solo_administrador: () => 'Solo un dispositivo de administrador autorizado puede hacer esto.',
  no_puedes_revocar_este_dispositivo: () => 'No puedes revocar el dispositivo que estás usando.',
  dispositivo_no_encontrado: () => 'Ese dispositivo ya no está en la lista.',
  sin_conexion: () => 'Sin conexión. Necesitas internet para esto.'
}
const msgDisp = r => (ERR_DISP[r?.error] ? ERR_DISP[r.error](r) : (r?.error || 'Error desconocido'))

function setupModo(m) {
  $('setup-modo').value = m
  $('setup-admin-box').style.display = m === 'admin' ? 'block' : 'none'
  $('setup-emp-box').style.display   = m === 'empleado' ? 'block' : 'none'
  $('setup-btn-admin').classList.toggle('primary', m === 'admin')
  $('setup-btn-emp').classList.toggle('primary', m === 'empleado')
}

// Activación: licencia + (PIN de administrador DEL SERVIDOR  |  código de 8 dígitos de un administrador) → token del dispositivo
async function guardarConfigInicial() {
  const negocio_id = $('setup-negocio-id').value.trim()
  const modo       = $('setup-modo').value
  const pin        = String($('setup-pin').value).trim()
  const codigo     = String($('setup-codigo').value).trim()
  const nombre     = $('setup-nombre').value.trim()
  const nombreDisp = $('setup-disp-nombre').value.trim()
  const uuidRegex  = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

  if (!negocio_id || !uuidRegex.test(negocio_id)) { $('setup-error').textContent = 'El ID del negocio no es válido'; return }
  if (modo === 'admin' && !/^\d{4}$/.test(pin)) { $('setup-error').textContent = 'El PIN debe ser exactamente 4 dígitos'; return }
  if (modo === 'empleado' && !/^\d{8}$/.test(codigo)) { $('setup-error').textContent = 'El código tiene 8 dígitos'; return }

  $('setup-error').textContent = 'Verificando licencia...'
  try {
      const res = await fetch(URL_BASE + '/verificar-licencia' + SUFIJO_FLUJO, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', [HEADER_NOMBRE]: HEADER_VALOR },
      body: JSON.stringify({ negocio_id }),
      signal: AbortSignal.timeout(8000)
    })
    const data = await res.json()
    if (!data.ok || !data.activo) { $('setup-error').textContent = 'Licencia no válida. Contacta a Kronox.'; return }

    $('setup-error').textContent = 'Autorizando este dispositivo...'
    const r = modo === 'admin'
      ? await dispositivosApi('activar_admin',  { negocio_id, token: null, pin, nombre: nombreDisp })
      : await dispositivosApi('activar_codigo', { negocio_id, token: null, codigo, nombre: nombreDisp })
    if (!r.ok) { $('setup-error').textContent = msgDisp(r); return }

    await guardarDispositivo({ token: r.token, rol: r.rol, empleado_uid: r.empleado_uid })
    // administrador: el PIN local es el del servidor · empleado: no tiene entrada de administrador (PIN local aleatorio)
    const pinLocal = r.rol === 'admin' ? pin : String(crypto.getRandomValues(new Uint32Array(1))[0]).padStart(10, '0').slice(0, 8)
    await setConfig('negocio_id', negocio_id)
    await setConfig('pin_admin', pinLocal)
    await setConfig('negocio_nombre', nombre || data.nombre)
    await setConfig('webhook_url', URL_BASE)
    await setConfig('licencia_verificado_at', new Date().toISOString())
    await setConfig('licencia_fecha_vencimiento', data.fecha_vencimiento)
    await setConfig('sync_cursor', 0)

    // Fija NEGOCIO/PIN en este dispositivo y baja catálogo y empleados del negocio
    await iniciarDispositivo()
    $('setup-error').textContent = 'Descargando datos del negocio...'
    await sincronizar()
    await cargarDatos(); fillSelects(); renderAll()

    $('setupScreen').classList.remove('open')
    toast('¡Mercaito activado! Bienvenido.')
    showRoleScreen()

  } catch (e) {
    $('setup-error').textContent = 'Sin conexión. Necesitas internet para activar.'
  }
}

// ── Dispositivo que perdió su autorización (revocado, o negocio que empezó a exigir dispositivos) ──
async function reunirDispositivo() {
  const codigo = String($('reunir-codigo').value).trim(), pin = String($('reunir-pin').value).trim()
  if (!codigo && !pin) { $('reunir-error').textContent = 'Escribe el código de 8 dígitos o tu PIN de administrador'; return }
  if (codigo && !/^\d{8}$/.test(codigo)) { $('reunir-error').textContent = 'El código tiene 8 dígitos'; return }
  if (!codigo && !/^\d{4}$/.test(pin))  { $('reunir-error').textContent = 'El PIN tiene 4 dígitos'; return }
  $('reunir-error').textContent = 'Autorizando...'
  const r = codigo ? await dispositivosApi('activar_codigo', { token: null, codigo }) : await dispositivosApi('activar_admin', { token: null, pin })
  if (!r.ok) { $('reunir-error').textContent = msgDisp(r); return }
  await guardarDispositivo({ token: r.token, rol: r.rol, empleado_uid: r.empleado_uid })
  if (r.rol === 'admin' && pin) { await setConfig('pin_admin', pin); fijarPinAdmin(pin) }
  $('reunir-codigo').value = ''; $('reunir-pin').value = ''; $('reunir-error').textContent = ''
  $('reunirScreen').classList.remove('open')
  toast('Dispositivo autorizado')
  showRoleScreen()
  sincronizar()
}

// ── Página Dispositivos (administrador) ──
const fmtFecha = iso => iso ? new Date(iso).toLocaleString('es', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' }) : '—'
let dispCodigoTimer = null

async function renderDispositivos() {
  const est = await estadoDispositivo()
  const card = $('dispEstadoCard'), lista = $('dispLista'), sel = $('dispDestino')
  if (!card) return
  // destinos del código: cada empleado activo, u otro administrador
  const emps = (await db.empleados.where({ negocio: NEGOCIO, activo: 1 }).toArray()).filter(e => e.uid)
  const previo = sel.value
  sel.innerHTML = emps.map(e => `<option value="${escH(e.uid)}">${escH(e.nombre)} (dispositivo de empleado)</option>`).join('') + '<option value="admin">Otro administrador</option>'
  if (previo) sel.value = previo

  if (!est.token || est.estado === 'no_autorizado') {
    card.innerHTML = `<div class="lock-banner"><strong>Este dispositivo todavía no está autorizado.</strong> Escribe el PIN de administrador del negocio para autorizarlo.</div>
      <div style="display:flex;gap:8px;flex-wrap:wrap;align-items:center;margin-top:10px">
        <input class="field" id="dispPinAuth" type="password" inputmode="numeric" maxlength="4" placeholder="PIN (4 dígitos)" style="width:150px">
        <button class="btn primary" onclick="autorizarEsteDispositivo()">Autorizar este dispositivo</button>
      </div>`
    lista.innerHTML = '<div class="empty">Autoriza este dispositivo para ver la lista.</div>'
    return
  }
  card.innerHTML = `<div class="report-row"><span>Este dispositivo</span><span class="badge ok">Autorizado como ${est.rol === 'admin' ? 'administrador' : 'empleado'} ✓</span></div>`
  lista.innerHTML = '<div class="empty">Cargando…</div>'
  const r = await dispositivosApi('listar')
  if (!r.ok) { lista.innerHTML = `<div class="empty">${escH(msgDisp(r))}</div>`; return }
  card.innerHTML += `<div class="report-row"><span>Exigir autorización en el servidor</span><span class="badge ${r.exigir ? 'ok' : 'warn'}">${r.exigir ? 'Activada' : 'Desactivada (modo de compatibilidad)'}</span></div>`
  const disp = r.dispositivos || []
  lista.innerHTML = disp.length ? `<div class="table-wrap"><table class="table"><thead><tr><th>Dispositivo</th><th>Para</th><th>Último uso</th><th>Versión</th><th></th></tr></thead><tbody>` +
    disp.map(d => `<tr>
      <td class="td-strong">${escH(d.nombre)}${d.este ? ' <span class="badge info">este</span>' : ''}</td>
      <td>${d.rol === 'admin' ? 'Administrador' : escH(d.empleado || 'Empleado')}</td>
      <td class="td-muted">${fmtFecha(d.ultimo_uso)}</td>
      <td class="td-muted">${escH(d.app_version || '—')}</td>
      <td>${d.revocado ? '<span class="badge bad">Revocado</span>' : (d.este ? '' : `<button class="ico-btn" onclick="revocarDispositivo('${escH(d.id)}')">Revocar</button>`)}</td>
    </tr>`).join('') + '</tbody></table></div>' : '<div class="empty">Todavía no hay dispositivos autorizados.</div>'
}

async function autorizarEsteDispositivo() {
  const pin = String($('dispPinAuth')?.value || '').trim()
  if (!/^\d{4}$/.test(pin)) { toast('Escribe el PIN de 4 dígitos', false); return }
  const r = await dispositivosApi('activar_admin', { token: null, pin })
  if (!r.ok) { toast(msgDisp(r), false); return }
  await guardarDispositivo({ token: r.token, rol: 'admin', empleado_uid: null })
  await setConfig('pin_admin', pin); fijarPinAdmin(pin)       // el PIN local pasa a ser el del servidor
  toast('Dispositivo autorizado'); renderDispositivos(); sincronizar()
}

async function cambiarPinAdmin() {
  const actual = String($('pinActual').value).trim(), nuevo = String($('pinNuevo').value).trim(), nuevo2 = String($('pinNuevo2').value).trim()
  if (!/^\d{4}$/.test(actual) || !/^\d{4}$/.test(nuevo)) { toast('Los PIN tienen exactamente 4 dígitos', false); return }
  if (nuevo !== nuevo2) { toast('El PIN nuevo no coincide en las dos casillas', false); return }
  if (nuevo === actual) { toast('El PIN nuevo es igual al actual', false); return }
  const r = await dispositivosApi('cambiar_pin', { pin: actual, pin_nuevo: nuevo })
  if (!r.ok) { toast(msgDisp(r), false); return }
  await setConfig('pin_admin', nuevo); fijarPinAdmin(nuevo)
  for (const id of ['pinActual', 'pinNuevo', 'pinNuevo2']) $(id).value = ''
  await registrarAudit('PIN de administrador cambiado', '')
  toast('PIN cambiado. En otros dispositivos de administrador, escribe el PIN nuevo: se actualiza solo.')
}

// ── Aviso de versión nueva ────────────────────────────────────────────────
// Cada compilación lleva un id (vite.config.js) y publica /version.json con ese mismo id. Si el del servidor cambia, se ofrece actualizar.
const BUILD_ID = typeof __BUILD_ID__ !== 'undefined' ? __BUILD_ID__ : 'dev'
let avisoVersionMostrado = false
async function revisarVersionNueva() {
  if (avisoVersionMostrado || BUILD_ID === 'dev' || !navigator.onLine) return
  try {
    const r = await fetch('./version.json?t=' + Date.now(), { cache: 'no-store' })
    if (!r.ok) return
    const j = await r.json()
    if (j?.id && j.id !== BUILD_ID) mostrarAvisoVersion()
  } catch { /* sin red: se reintenta luego */ }
}
function mostrarAvisoVersion() {
  avisoVersionMostrado = true
  const el = document.createElement('div')
  el.className = 'update-banner'
  el.innerHTML = `
    <div class="ub-ico"><svg viewBox="0 0 24 24"><polyline points="23 4 23 10 17 10"/><path d="M20.49 15a9 9 0 1 1-2.13-9.36L23 10"/></svg></div>
    <div class="ub-txt"><strong>Nueva versión disponible</strong><span>Actualiza para usar las últimas mejoras</span></div>
    <button type="button" id="btnActualizarVersion">Actualizar</button>`
  document.body.appendChild(el)
  $('btnActualizarVersion').onclick = async () => {
    $('btnActualizarVersion').disabled = true; $('btnActualizarVersion').textContent = 'Actualizando…'
    try { await sincronizar() } catch {}          // primero se envía lo pendiente; los datos y la licencia no se tocan
    await actualizarApp()
  }
}
function vigilarVersion() {
  setTimeout(revisarVersionNueva, 5000)
  setInterval(revisarVersionNueva, 10 * 60 * 1000)
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') revisarVersionNueva() })
  window.addEventListener('online', () => setTimeout(revisarVersionNueva, 2000))
}

async function actualizarApp() {
  if ($('appVieja-msg')) $('appVieja-msg').textContent = 'Buscando la versión nueva…'
  try {      // borra solo el caché de archivos de la app; los datos del negocio (IndexedDB) no se tocan
    const regs = (await navigator.serviceWorker?.getRegistrations?.()) || []
    for (const reg of regs) await reg.unregister()
    if (window.caches) for (const k of await caches.keys()) await caches.delete(k)
  } catch (e) { console.warn(e) }
  location.reload()
}

async function generarCodigoUnion() {
  const pin = String($('dispPin').value).trim(), dest = $('dispDestino').value
  if (!/^\d{4}$/.test(pin)) { toast('Escribe tu PIN de administrador (4 dígitos)', false); return }
  const r = await dispositivosApi('crear_codigo', { pin, rol: dest === 'admin' ? 'admin' : 'empleado', empleado_uid: dest === 'admin' ? null : dest })
  $('dispPin').value = ''
  if (!r.ok) { toast(msgDisp(r), false); return }
  clearInterval(dispCodigoTimer)
  let resta = r.expira_en_segundos || 600
  const pinta = () => {
    const el = $('dispCodigo'); if (!el) return clearInterval(dispCodigoTimer)
    el.innerHTML = resta > 0
      ? `<div class="codigo-union">${r.codigo.slice(0, 4)} ${r.codigo.slice(4)}</div><small style="color:var(--muted)">Vale ${Math.floor(resta / 60)}:${String(resta % 60).padStart(2, '0')} más · un solo uso. En el dispositivo nuevo: «Soy empleado» (o «Otro administrador») y este código.</small>`
      : '<small style="color:var(--muted)">El código venció. Genera otro.</small>'
    if (resta-- <= 0) clearInterval(dispCodigoTimer)
  }
  pinta(); dispCodigoTimer = setInterval(pinta, 1000)
}

async function revocarDispositivo(id) {
  const pin = String($('dispPin').value).trim()
  if (!/^\d{4}$/.test(pin)) { toast('Escribe tu PIN de administrador arriba (4 dígitos) para revocar', false); return }
  if (!confirm('¿Revocar este dispositivo?\n\nDejará de recibir y enviar datos del negocio. Los datos que ya tiene guardados no se borran de ese dispositivo.')) return
  const r = await dispositivosApi('revocar', { pin, dispositivo_id: id })
  $('dispPin').value = ''
  if (!r.ok) { toast(msgDisp(r), false); return }
  toast('Dispositivo revocado'); renderDispositivos()
}

let empPinBuffer = ''
let selectedEmployeeId = null

function showRoleScreen() {
  // un dispositivo de empleado no ofrece la entrada de administrador
  estadoDispositivo().then(e => { const b = $('btnRolAdmin'); if (b) b.style.display = e.rol === 'empleado' ? 'none' : '' })
  $('roleScreen').classList.add('open')
  $('pinScreen').classList.remove('open')
  $('employeeListScreen').classList.remove('open')
  $('employeePinScreen').classList.remove('open')
}

function showAdminPin() {
  pinBuffer = ''; updatePinDots()
  $('pinError').textContent = ''
  $('roleScreen').classList.remove('open')
  $('pinScreen').classList.add('open')
}

async function showEmployeeList() {
  const todos = await db.empleados.where({ negocio: NEGOCIO, activo: 1 }).toArray()
  const est = await estadoDispositivo()
  // dispositivo de empleado: solo aparece SU empleado
  const empleados = est.rol === 'empleado' && est.empleado_uid ? todos.filter(e => e.uid === est.empleado_uid) : todos
  const cont = $('employeeListItems')
  cont.innerHTML = ''
  if (!empleados.length) {
    cont.innerHTML = '<p style="color:var(--muted);text-align:center;font-size:14px">No hay empleados registrados.<br>Pide al administrador que te agregue.</p>'
  } else {
    for (const e of empleados) {
      const b = document.createElement('button')
      b.className = 'btn full'
      b.style.cssText = 'background:var(--surface2);justify-content:flex-start;gap:10px'
      b.textContent = e.nombre
      b.addEventListener('click', () => showEmployeePin(e.id, e.nombre))
      cont.appendChild(b)
    }
  }
  $('roleScreen').classList.remove('open')
  $('employeeListScreen').classList.add('open')
}

function showEmployeePin(id, nombre) {
  selectedEmployeeId = id
  empPinBuffer = ''; updateEmpPinDots()
  $('empPinTitle').textContent = nombre
  $('empPinError').textContent = ''
  $('employeeListScreen').classList.remove('open')
  $('employeePinScreen').classList.add('open')
}

function openPinScreen() { showAdminPin() }
function closePinScreen() { showRoleScreen() }

function pinKey(k) {
  if (k === 'del')     { pinBuffer = pinBuffer.slice(0, -1) }
  else if (k === 'ok') { checkPin(); return }
  else if (pinBuffer.length < 4) { pinBuffer += k }
  updatePinDots()
  if (pinBuffer.length === 4) setTimeout(checkPin, 120)
}

function updatePinDots() {
  for (let i = 0; i < 4; i++) $('pd' + i).classList.toggle('filled', i < pinBuffer.length)
}

async function checkPin() {
  const intento = pinBuffer
  let valido = intento === PIN_ADMIN, msg = 'PIN incorrecto. Intenta de nuevo.'
  if (!valido && /^\d{4}$/.test(intento) && navigator.onLine) {
    const est = await estadoDispositivo()
    if (est.token && est.rol === 'admin') {
      const r = await dispositivosApi('verificar_pin', { pin: intento })
      if (r.ok) { valido = true; await setConfig('pin_admin', intento); fijarPinAdmin(intento) }     // el PIN cambió en otro dispositivo
      else if (r.error === 'pin_bloqueado') msg = msgDisp(r)
    }
  }
  if (valido) { $('pinScreen').classList.remove('open'); activateAdmin(); return }
  $('pinError').textContent = msg
  pinBuffer = ''; updatePinDots()
  const box = $('pinScreen').querySelector('.pin-box')
  box.style.animation = 'none'
  setTimeout(() => { box.style.animation = 'shake .4s ease' }, 10)
}

function empPinKey(k) {
  if (k === 'del')     { empPinBuffer = empPinBuffer.slice(0, -1) }
  else if (k === 'ok') { checkEmpPin(); return }
  else if (empPinBuffer.length < 4) { empPinBuffer += k }
  updateEmpPinDots()
  if (empPinBuffer.length === 4) setTimeout(checkEmpPin, 120)
}

function updateEmpPinDots() {
  for (let i = 0; i < 4; i++) $('epd' + i).classList.toggle('filled', i < empPinBuffer.length)
}

async function checkEmpPin() {
  const ok = await loginEmployee(selectedEmployeeId, empPinBuffer)
  if (ok) {
    $('employeePinScreen').classList.remove('open')
    const emp = getEmployee()
    activateEmployee(emp)
  } else {
    $('empPinError').textContent = 'PIN incorrecto. Intenta de nuevo.'
    empPinBuffer = ''; updateEmpPinDots()
    const box = $('employeePinScreen').querySelector('.pin-box')
    box.style.animation = 'none'
    setTimeout(() => { box.style.animation = 'shake .4s ease' }, 10)
  }
}

function activateAdmin() {
  role = 'admin'; currentPage = 'dashboard'
  $('roleTag').textContent = 'Administrador'
  $('roleTag').classList.remove('emp')
  buildNav(); showPage('dashboard')
  toast('Bienvenido, administrador')
}

function activateEmployee(emp) {
  role = 'employee'; currentPage = 'sale'
  $('roleTag').textContent = emp.nombre
  $('roleTag').classList.add('emp')
  buildNav(); showPage('sale')
  toast('Bienvenido, ' + emp.nombre)
  verUltimoCierre(true)      // el empleado que entra ve el último cierre (sin salario) para contrastar datos
}

function switchToEmployee() { showRoleScreen() }

function buildNav() {
  const list = role === 'admin' ? ADMIN_NAV : EMP_NAV
  $('nav').innerHTML = list.map(x => `
    <button class="nav-btn${currentPage === x[0] ? ' active' : ''}" data-page="${x[0]}" onclick="${x[0]==='ultimo' ? 'verUltimoCierre()' : `showPage('${x[0]}')`}">
      <span class="dot"></span>${x[2]}<span>${x[1]}</span>
    </button>`).join('')
  if (role === 'admin') {
    $('nav').innerHTML += `
    <button class="nav-btn" onclick="switchToEmployee()" style="border-top:1px solid #1E2A3D;padding-top:14px;margin-top:12px">
      <span class="dot"></span>
      <svg viewBox="0 0 24 24" style="width:17px;height:17px;stroke:currentColor;fill:none;stroke-width:1.8;stroke-linecap:round"><path d="M17 21v-2a4 4 0 0 0-4-4H5a4 4 0 0 0-4 4v2"/><circle cx="9" cy="7" r="4"/></svg>
      <span>Vista empleado</span>
    </button>`
  }
}

function showPage(p) {
  currentPage = p
  document.querySelectorAll('.page').forEach(x => x.classList.remove('active'))
  const target = (role === 'admin' ? 'admin-' : 'employee-') + p
  $(target)?.classList.add('active')
  document.querySelectorAll('.nav-btn').forEach(b => b.classList.toggle('active', b.dataset.page === p))
  $('topTitle').textContent = TITLES[p] || 'Mercaito'
  closeSidebar(); renderAll()
}

function todaySales()  { return sales.filter(s => s.date === dateISO() && s.status !== 'void') }
function sum(arr)      { return arr.reduce((a, x) => a + x.total, 0) }
function stockBadge(p) { return p.stock < 0 ? '<span class="badge bad">Faltante: revisar</span>' : p.stock === 0 ? '<span class="badge bad">Agotado</span>' : p.stock <= 5 ? '<span class="badge warn">Stock bajo</span>' : '<span class="badge ok">Disponible</span>' }
// Número de transacción bajo el método de pago (solo si la venta lo tiene)
const refTx = s => s.transferRef ? `<div class="ref-tx" title="N.º de transacción">${escH(s.transferRef)}</div>` : ''
function methodBadge(m){ return m==='cash'?'<span class="badge ok">Efectivo</span>':m==='transfer'?'<span class="badge info">Transferencia</span>':'<span class="badge purple">Mixto</span>' }

async function renderDashboard() {
  const ss = todaySales(), total = sum(ss)
  const cash     = ss.reduce((a,s) => a + (s.cashAmount     ?? (s.method==='cash'     ? s.total : 0)), 0)
  const transfer = ss.reduce((a,s) => a + (s.transferAmount ?? (s.method==='transfer' ? s.total : 0)), 0)
  $('a-total').textContent    = money(total)
  $('a-count').textContent    = ss.length
  $('a-cash').textContent     = money(cash)
  $('a-transfer').textContent = money(transfer)
  $('a-products').textContent = products.length
  $('a-issues').textContent   = issues.filter(i => i.status === 'open').length
  $('a-stockvalue').textContent = money(products.reduce((a,p) => a + p.cost * Math.max(0, p.stock), 0))
  const cierresHoy = (await db.cierres.where({ negocio: NEGOCIO, fecha: dateISO() }).toArray()).filter(c => c.estado !== 'reabierto')
  const empleadosActivos = await db.empleados.where({ negocio: NEGOCIO, activo: 1 }).toArray()
  const salHoy     = cierresHoy.reduce((a, c) => a + c.salario, 0)
  const pendientes = empleadosActivos.filter(e => !cierresHoy.find(c => c.empleadoId === e.id)).length
  $('a-sal-total').textContent   = money(salHoy)
  $('a-sal-count').textContent   = cierresHoy.length
  $('a-sal-pending').textContent = pendientes
  $('a-sal-detail').innerHTML = cierresHoy.length
    ? cierresHoy.map(c => `
        <div class="report-row">
          <span>${c.empleadoNombre}</span>
          <div style="text-align:right">
            <b class="td-green">${money(c.salario)}</b>
            <small style="display:block;color:var(--muted)">Vendió ${money(c.totalVentas)}</small>
          </div>
        </div>`).join('')
    : '<div class="empty">Ningún empleado ha cerrado su día aún.</div>'
  $('recentSales').innerHTML = ss.length
    ? ss.slice().reverse().slice(0,8).map(s => `
      <tr>
        <td class="td-muted">${s.time}</td>
        <td>${s.items.map(i => i.n + (i.qty>1?' ×'+i.qty:'')).join(', ')}</td>
        <td>${methodBadge(s.method)}${refTx(s)}</td>
        <td class="td-green">${money(s.total)}</td>
      </tr>`).join('')
    : '<tr><td colspan="4" class="empty">Sin ventas hoy.</td></tr>'
  const alerts = products.filter(p => p.stock <= 5 || (p.expiry && p.expiry <= dateISO()))
  $('alerts').innerHTML = alerts.length
    ? alerts.map(p => `
      <div class="report-row">
        <div><b style="font-size:13px">${p.n}</b><br><small style="color:var(--muted)">${p.stock<0?'Faltan '+(-p.stock)+' por revisar':p.stock===0?'Sin existencias':p.stock+' unidades'}${p.expiry&&p.expiry<=dateISO()?' · Revisar caducidad':''}</small></div>
        ${stockBadge(p)}
      </div>`).join('')
    : '<div class="empty">Sin alertas de inventario.</div>'
}

function renderInventory() {
  const q   = ($('adminSearch').value || '').toLowerCase()
  const cat = $('adminCat').value
  const arr = products.filter(p => (!cat || p.cat === cat) && p.n.toLowerCase().includes(q))
  $('inventoryRows').innerHTML = arr.map(p => `
    <tr>
      <td class="td-strong">${p.n}</td><td>${p.cat}</td>
      <td class="td-price">${money(p.price)}</td><td>${money(p.cost)}</td>
      <td>${p.stock} ${stockBadge(p)}</td><td>${p.expiry || '—'}</td>
      <td>
        <button class="ico-btn" onclick="openProduct(${p.id})">Editar</button>
        <button class="ico-btn del" onclick="deleteProduct(${p.id})">Eliminar</button>
      </td>
    </tr>`).join('') || '<tr><td colspan="7" class="empty">Sin productos.</td></tr>'
}

function fillSelects() {
  const opts = CATS.map(c => `<option>${c}</option>`).join('')
  $('prodCat').innerHTML          = opts
  $('adminCat').innerHTML         = '<option value="">Todas las categorías</option>' + opts
  $('issueProduct').innerHTML     = '<option value="">Producto no especificado</option>' + products.map(p => `<option value="${p.id}">${p.n}</option>`).join('')
  $('purchaseProduct').innerHTML  = '<option value="">Selecciona producto existente</option>' + products.map(p => `<option value="${p.id}">${p.n}</option>`).join('')
  $('purchaseCategory').innerHTML = opts
}

function openProduct(id) {
  $('editId').value = id || ''
  $('productModalTitle').textContent = id ? 'Editar producto' : 'Agregar producto'
  const p = products.find(x => x.id === id)
  $('prodName').value   = p?.n      || ''
  $('prodCat').value    = p?.cat    || CATS[0]
  $('prodPrice').value  = p?.price  ?? ''
  $('prodCost').value   = p?.cost   ?? ''
  $('prodStock').value  = p?.stock  ?? 0
  stockAlAbrir = p?.stock ?? 0
  $('prodExpiry').value = p?.expiry || ''
  openModal('productModal')
}

async function saveProduct() {
  const id    = Number($('editId').value)
  const n     = $('prodName').value.trim()
  const price = Number($('prodPrice').value)
  const cost  = Number($('prodCost').value)
  const escrito = Number($('prodStock').value)
  if (!n || $('prodPrice').value === '' || price < 0 || cost < 0 || (escrito < 0 && !(id && escrito === stockAlAbrir))) {
    toast('Revisa los campos obligatorios', false); return
  }
  const prev = id ? await db.productos.get(id) : null
  // Solo cuenta lo que la persona cambió en el formulario
  const stock = prev ? prev.stock + (escrito - stockAlAbrir) : escrito
  const p = {negocio:NEGOCIO, uid: prev?.uid || crypto.randomUUID(), n, cat:$('prodCat').value, price, cost, stock, expiry:$('prodExpiry').value, cat_ver: prev?.cat_ver}
  if (id) {
    p.id = id; await db.productos.put(p)
    products = products.map(x => x.id === id ? p : x)
    await registrarAudit('Producto editado', n)
  } else {
    const newId = await db.productos.add(p); p.id = newId; products.push(p)
    await registrarAudit('Producto agregado', n)
  }
  await encolarProducto(p, 'guardar', prev ? prev.stock : null)
  closeModal('productModal'); fillSelects(); renderAll(); toast('Producto guardado')
}

async function deleteProduct(id) {
  const p = products.find(x => x.id === id)
  if (!confirm('Eliminar ' + p.n + ' del catálogo?')) return
  await encolarProducto(p, 'eliminar')
  await db.productos.delete(id)
  products = products.filter(x => x.id !== id)
  await registrarAudit('Producto eliminado', p.n)
  fillSelects(); renderAll(); toast('Producto eliminado')
}

function renderSaleCats() {
  $('saleCats').innerHTML = ['Todos', ...new Set(products.map(p => p.cat))].map(c => `
    <button class="tab${saleCat===c?' active':''}" data-cat="${escH(c)}" onclick="setSaleCat(this.dataset.cat)">${escH(c)}</button>`).join('')
}
function setSaleCat(c) { saleCat = c; renderSaleCats(); renderSaleProducts() }

function renderSaleProducts() {
  const q   = ($('saleSearch').value || '').toLowerCase()
  const arr = products.filter(p => (saleCat==='Todos' || p.cat===saleCat) && p.n.toLowerCase().includes(q))
  $('saleProducts').innerHTML = arr.map(p => `
    <div class="product${p.stock<=0?' disabled':''}" onclick="addCart(${p.id})">
      <div class="product-name">${p.n}</div>
      <div class="product-price">${money(p.price)}</div>
      <div class="product-stock">
        <span class="stock-dot${p.stock===0?' out':p.stock<=5?' low':''}"></span>
        ${p.stock<=0?'Sin stock':p.stock+' disponibles'}
      </div>
    </div>`).join('') || '<div class="empty">Sin productos.</div>'
}

function addCart(id) {
  const p = products.find(x => x.id === id)
  const it = cart.find(x => x.id === id)
  if (!p || p.stock < 1) return
  if (it) { if (it.qty >= p.stock) return; it.qty++ }
  else cart.push({id, n:p.n, price:p.price, qty:1})
  renderTicket()
}

function cartQty(id, d) {
  const it = cart.find(x => x.id === id)
  const p  = products.find(x => x.id === id)
  if (!it) return; it.qty += d
  if (it.qty < 1) cart = cart.filter(x => x.id !== id)
  else if (it.qty > p.stock) it.qty = p.stock
  renderTicket()
}

function clearTicket() { cart = []; renderTicket() }

function setPayMethod(m) {
  payMethod = m
  ;['cash','transfer','mixed'].forEach(x => $('payOpt' + x.charAt(0).toUpperCase() + x.slice(1))?.classList.remove('sel-'+x))
  $('payOpt' + m.charAt(0).toUpperCase() + m.slice(1))?.classList.add('sel-' + m)
  $('payFields').innerHTML = m === 'cash' ? `
    <div class="form-group">
      <label class="field-label">Efectivo recibido (CUP)</label>
      <input class="field" id="received" type="number" min="0" step=".01" placeholder="0.00" oninput="updateChange()">
    </div>
    <div id="changeRow" class="change-row" style="display:none">
      <span>Vuelto</span><strong id="changeAmt">CUP 0.00</strong>
    </div>`
  : m === 'transfer' ? `
    <div class="form-group">
      <label class="field-label">N.º de transacción <span style="font-weight:400;color:var(--muted)">(opcional)</span></label>
      <input class="field" id="transferRef" type="text" inputmode="text" autocapitalize="characters" maxlength="40" autocomplete="off" spellcheck="false" placeholder="Números y letras, ej. 1234567890123 o AB12CD34">
    </div>`
  : `
    <div class="form-group">
      <label class="field-label">Parte en transferencia (CUP)</label>
      <input class="field" id="transferAmount" type="number" min="0" step=".01" value="0" oninput="updateChange()">
    </div>
    <div class="form-group">
      <label class="field-label">Efectivo recibido (CUP)</label>
      <input class="field" id="received" type="number" min="0" step=".01" placeholder="0.00" oninput="updateChange()">
    </div>
    <div id="changeRow" class="change-row" style="display:none">
      <span>Vuelto</span><strong id="changeAmt">CUP 0.00</strong>
    </div>
    <div class="form-group">
      <label class="field-label">N.º de transacción <span style="font-weight:400;color:var(--muted)">(opcional)</span></label>
      <input class="field" id="transferRef" type="text" inputmode="numeric" maxlength="40" autocomplete="off" placeholder="Ej. 1234567890123">
    </div>`
  updateChange()
}

const limpiarRef = v => String(v ?? '').replace(/[^A-Za-z0-9._\/-]/g, '').slice(0, 40)   // letras, números y guiones; hasta 40 caracteres

// Cálculo único de pago. En mixto la transferencia puede superar el total: el vuelto sale de (transferencia + efectivo − total).
function calcPago(total, transfer, received) {
  transfer = Math.max(0, Number(transfer) || 0); received = Math.max(0, Number(received) || 0)
  const pagado = transfer + received
  return {
    transfer, received, pagado,
    transferAplicada: Number(Math.min(transfer, total).toFixed(2)),
    cashDue: Number(Math.max(0, total - transfer).toFixed(2)),
    faltante: Number(Math.max(0, total - pagado).toFixed(2)),
    change: Number(Math.max(0, pagado - total).toFixed(2))
  }
}

function updateChange() {
  const total = cart.reduce((a,x) => a + x.price * x.qty, 0)
  const p = calcPago(total, $('transferAmount')?.value, $('received')?.value)
  const changeRow = $('changeRow')
  if (changeRow) {
    changeRow.style.display = (p.received > 0 || p.transfer > 0) ? 'flex' : 'none'
    if ($('changeAmt')) {
      const falta = p.faltante > 0
      $('changeAmt').textContent = falta ? 'Faltan ' + money(p.faltante) : money(p.change)
      $('changeAmt').style.color = falta ? 'var(--red)' : 'var(--green)'
    }
  }
}

function renderTicket() {
  const total = cart.reduce((a,x) => a + x.price * x.qty, 0)
  $('ticketItems').innerHTML = cart.length
    ? cart.map(x => `
      <div class="t-item">
        <div class="t-name">${x.n}<small>${money(x.price)} c/u</small></div>
        <div class="qty-ctrl">
          <button class="qty-btn" onclick="cartQty(${x.id},-1)">−</button>
          <span class="t-qty">${x.qty}</span>
          <button class="qty-btn" onclick="cartQty(${x.id},1)">+</button>
        </div>
        <div class="t-price">${money(x.price * x.qty)}</div>
        <button class="t-del" onclick="cartQty(${x.id},-${x.qty})">
          <svg viewBox="0 0 24 24"><line x1="18" y1="6" x2="6" y2="18"/><line x1="6" y1="6" x2="18" y2="18"/></svg>
        </button>
      </div>`).join('')
    : '<div class="ticket-empty">Selecciona productos del catálogo</div>'
  $('ticketTotal').textContent = money(total)
  updateChange()
}

async function checkout() {
  if (await ventasBloqueadas()) { toast('Ya hiciste tu cierre de hoy. No puedes registrar más ventas.', false); return }
  if (!cart.length) { toast('Añade al menos un producto', false); return }
  const total = cart.reduce((a,x) => a + x.price * x.qty, 0)
  let transfer, cashDue, received, change
  if (payMethod === 'transfer') {                         // transferencia pura: todo va a transferencia, sin efectivo ni vuelto
    transfer = total; cashDue = 0; received = 0; change = 0
  } else {
    const p = calcPago(total, payMethod === 'mixed' ? $('transferAmount')?.value : 0, $('received')?.value)
    if (p.faltante > 0.001) { toast('El pago no cubre el total. Faltan ' + money(p.faltante), false); return }
    transfer = p.transferAplicada; cashDue = Number((total - transfer).toFixed(2)); received = p.received; change = p.change
  }
  for (const it of cart) {
    const p = products.find(x => x.id === it.id)
    if (!p || p.stock < it.qty) { toast('Stock insuficiente: ' + it.n, false); return }
  }
  const method = payMethod === 'transfer' ? 'transfer' : transfer > 0 ? (cashDue > 0 || received > 0 ? 'mixed' : 'transfer') : 'cash'
  const emp = getEmployee()
  const sale = {
    uid: crypto.randomUUID(), ts: new Date().toISOString(),
    negocio:NEGOCIO, date:dateISO(), time:nowTime(),
    items: cart.map(x => ({...x, producto_uid: products.find(p => p.id === x.id)?.uid})), total, method,
    cashAmount:cashDue, transferAmount:transfer, received, change,
    transferRef: payMethod === 'cash' ? '' : limpiarRef($('transferRef')?.value),
    empleadoId:     emp?.id || null,
    empleado_uid:   emp?.uid || null,
    empleadoNombre: emp?.nombre || 'Empleado',
    employee:       emp?.nombre || 'Empleado',
    status: 'active'
  }
  const id = await db.ventas.add(sale); sale.id = id; sales.push(sale)
  for (const it of cart) {
    const p = products.find(x => x.id === it.id)
    await moverStock(p.id, -it.qty)
  }
  await registrarAudit('Venta registrada', money(total) + ' · ' + sale.employee)
  await encolarVenta(sale)
  showCobroModal(sale)
  cart = []
  if ($('received'))       $('received').value = ''
  if ($('transferAmount')) $('transferAmount').value = '0'
  if ($('transferRef')) $('transferRef').value = ''
  renderAll()
}

function showCobroModal(sale) {
  $('cobroEmp').textContent = sale.employee + ' · ' + sale.time
  $('cobroItems').innerHTML = '<p>Productos</p>' + sale.items.map(i =>
    `<div class="cobro-item-row"><span>${i.n} × ${i.qty}</span><span>${money(i.price * i.qty)}</span></div>`).join('')
  let grid = `
    <div class="cobro-box"><div class="cobro-box-label">Total cobrado</div><div class="cobro-box-val big">${money(sale.total)}</div></div>
    <div class="cobro-box"><div class="cobro-box-label">Método</div><div class="cobro-box-val">${sale.method==='cash'?'Efectivo':sale.method==='transfer'?'Transferencia':'Mixto'}</div></div>`
  if (sale.cashAmount > 0 || sale.received > 0) grid += `
    <div class="cobro-box"><div class="cobro-box-label">Efectivo recibido</div><div class="cobro-box-val">${money(sale.received)}</div></div>
    <div class="cobro-box"><div class="cobro-box-label">Vuelto</div><div class="cobro-box-val" style="color:var(--green)">${money(sale.change)}</div></div>`
  if (sale.transferAmount > 0) grid += `
    <div class="cobro-box"><div class="cobro-box-label">Transferencia</div><div class="cobro-box-val" style="color:var(--blue)">${money(sale.transferAmount)}</div></div>`
  if (sale.transferRef) grid += `
    <div class="cobro-box" style="grid-column:1/3"><div class="cobro-box-label">N.º de transacción</div><div class="cobro-box-val" style="font-size:15px;word-break:break-all">${escH(sale.transferRef)}</div></div>`
  $('cobroGrid').innerHTML = grid
  openModal('cobroModal')
}

function renderEmployeeHistory() {
  const emp = getEmployee()
  const ss  = emp ? todaySales().filter(s => s.empleadoId === emp.id) : todaySales()
  $('e-count').textContent    = ss.length
  $('e-total').textContent    = money(sum(ss))
  $('e-cash').textContent     = money(ss.reduce((a,s) => a + (s.cashAmount     ?? (s.method==='cash'     ? s.total : 0)), 0))
  $('e-transfer').textContent = money(ss.reduce((a,s) => a + (s.transferAmount ?? (s.method==='transfer' ? s.total : 0)), 0))
  $('employeeSales').innerHTML = ss.slice().reverse().map(s => `
    <tr>
      <td class="td-muted">${s.time}</td>
      <td>${s.employee || '—'}</td>
      <td style="font-size:12px">${s.items.map(i => i.n + ' ×' + i.qty).join(', ')}</td>
      <td>${methodBadge(s.method)}${refTx(s)}</td>
      <td class="td-green">${money(s.total)}</td>
      <td>${s.status==='void'
        ? '<span class="badge bad">Anulada</span>'
        : `<button class="ico-btn" onclick="openSaleEdit(${s.id})">Editar</button>`}</td>
    </tr>`).join('') || '<tr><td colspan="6" class="empty">Sin ventas hoy.</td></tr>'
}

async function renderMisSalarios() {
  const emp = getEmployee()
  if (!emp) return
  const p   = $('salarioPeriod')?.value || 'month'
  const now = new Date()
  const all = (await db.cierres.where({ negocio: NEGOCIO, empleadoId: emp.id }).toArray()).filter(c => c.estado !== 'reabierto')
  const filtered = all.filter(c => {
    const d = new Date(c.fecha + 'T12:00:00')
    if (p === 'all') return true
    if (p === 'month') return d.getMonth() === now.getMonth() && d.getFullYear() === now.getFullYear()
    const q = Math.floor(now.getMonth() / 3)
    return Math.floor(d.getMonth() / 3) === q && d.getFullYear() === now.getFullYear()
  }).sort((a, b) => b.fecha.localeCompare(a.fecha))
  const totalSalario = filtered.reduce((a, c) => a + c.salario, 0)
  const totalVentas  = filtered.reduce((a, c) => a + c.totalVentas, 0)
  const maxSalario   = filtered.length ? Math.max(...filtered.map(c => c.salario)) : 0
  $('sal-total').textContent  = money(totalSalario)
  $('sal-dias').textContent   = filtered.length
  $('sal-max').textContent    = money(maxSalario)
  $('sal-ventas').textContent = money(totalVentas)
  $('salariosRows').innerHTML = filtered.length
    ? filtered.map(c => `
        <tr>
          <td class="td-muted">${c.fecha}</td>
          <td>${c.cantidadVentas}</td>
          <td class="td-strong">${money(c.totalVentas)}</td>
          <td>${money(c.desglose?.cash || 0)}</td>
          <td>${money(c.desglose?.transfer || 0)}</td>
          <td class="td-green"><strong>${money(c.salario)}</strong></td>
        </tr>`).join('')
    : '<tr><td colspan="6" class="empty">Sin cierres en este período.</td></tr>'
}

async function submitIssue() {
  const id   = Number($('issueProduct').value)
  const p    = products.find(x => x.id === id)
  const desc = $('issueDesc').value.trim()
  if (!desc) { toast('Describe el problema', false); return }
  const issue = {uid: crypto.randomUUID(), negocio:NEGOCIO, date:stamp(), product:p?.n || 'No especificado', producto_uid:p?.uid || null,
    empleado_uid:getEmployee()?.uid || null, type:$('issueType').value, desc, status:'open', enviada:false, resuelta_enviada:false}
  const issueId = await db.incidencias.add(issue); issue.id = issueId; issues.unshift(issue)
  $('issueDesc').value = ''
  await registrarAudit('Incidencia reportada', p?.n || 'Sin producto')
  await encolarIncidencia(issue)
  renderIssues(); renderMyIssues()
  toast(navigator.onLine ? 'Incidencia guardada. Enviando a administración…' : 'Incidencia guardada. Se enviará cuando haya conexión')
  sincronizar()
}

// Estado honesto: "Sin enviar" hasta que el servidor confirma.
function badgeIncidencia(i) {
  if (i.status === 'resolved') return i.resuelta_enviada === false ? '<span class="badge ok">Resuelta</span> <small>(cambio sin enviar)</small>' : '<span class="badge ok">Resuelta</span>'
  return i.enviada === false ? '<span class="badge warn">Sin enviar</span>' : '<span class="badge warn">Pendiente</span>'
}

const tipoIncidencia = t => t === 'reabrir_cierre' ? 'Reapertura de cierre' : t

function renderMyIssues() {
  $('myIssues').innerHTML = issues.length
    ? issues.slice(0,8).map(i => `
      <div class="report-row">
        <div><b style="font-size:13px">${i.product}</b><br><small style="color:var(--muted)">${tipoIncidencia(i.type)} · ${i.date}</small><br><span style="font-size:12px">${i.desc}</span></div>
        ${badgeIncidencia(i)}
      </div>`).join('')
    : '<div class="empty">Sin incidencias enviadas.</div>'
}

function renderIssues() {
  renderCorrections()
  const f   = $('issueFilter')?.value || 'all'
  const arr = issues.filter(i => f==='all' || i.status===f)
  $('issueRows').innerHTML = arr.map(i => `
    <tr>
      <td class="td-muted" style="font-size:12px">${i.date}</td>
      <td class="td-strong">${i.product}</td><td>${tipoIncidencia(i.type)}</td><td>${i.desc}</td>
      <td>${badgeIncidencia(i)}</td>
      <td>${i.status!=='open' ? '—' : (i.type==='reabrir_cierre' && i.cierre_uid
        ? `<button class="ico-btn" onclick="reabrirCierre(${i.id})">Reabrir cierre</button> <button class="ico-btn" onclick="resolveIssue(${i.id})">Descartar</button>`
        : `<button class="ico-btn" onclick="resolveIssue(${i.id})">Resolver</button>`)}</td>
    </tr>`).join('') || '<tr><td colspan="6" class="empty">Sin incidencias.</td></tr>'
}

async function resolveIssue(id) {
  const i = issues.find(x => x.id === id)
  if (!i) return
  i.status = 'resolved'; i.resuelta_enviada = false; await db.incidencias.put(i)
  await registrarAudit('Incidencia resuelta', i.product || '')
  await encolarIncidenciaResuelta(i)
  renderIssues(); renderDashboard(); toast('Incidencia resuelta')
  sincronizar()
}

// ── COMPRAS ────────────────────────────────────────────────────────────
function renderPurchases() {
  const total = purchases.reduce((a,p) => a + p.total, 0)
  const units = purchases.reduce((a,p) => a + p.lines.reduce((b,l) => b + l.qty, 0), 0)
  $('p-count').textContent     = purchases.length
  $('p-total').textContent     = money(total)
  $('p-suppliers').textContent = new Set(purchases.map(p => p.supplier)).size
  $('p-units').textContent     = units
  $('purchaseRows').innerHTML  = purchases.slice().reverse().map(p => `
    <tr>
      <td class="td-muted">${p.date}</td><td class="td-strong">${p.invoice ? escH(p.invoice) : '<span class="td-muted">—</span>'}</td><td>${p.supplier}</td>
      <td style="font-size:12px">${p.lines.map(l => l.name + ' ×' + l.qty).join(', ')}</td>
      <td class="td-price">${money(p.total)}</td>
      <td><button class="ico-btn del" onclick="deletePurchase(${p.id})">Eliminar</button></td>
    </tr>`).join('') || '<tr><td colspan="6" class="empty">Sin facturas registradas.</td></tr>'
}

function openPurchase() {
  draftLines   = []
  globalMargin = 30
  $('supplier').value = ''; $('invoice').value = ''; $('purchaseDate').value = dateISO()
  $('newPurchaseProduct').value = ''; $('purchaseQty').value = 1
  $('purchaseCost').value = ''; $('purchasePrice').value = ''
  if ($('globalMarginInput')) $('globalMarginInput').value = ''
  if ($('purchasePrice')) { $('purchasePrice').disabled = true; $('purchasePrice').placeholder = 'Selecciona el margen primero' }
  if ($('globalMarginLabel')) $('globalMarginLabel').textContent = ' (30%)'
  fillSelects(); renderPurchaseDraft(); openModal('purchaseModal')
}

// Al elegir un producto que ya existe se cargan su costo y su precio actuales: el precio solo cambia si TÚ lo cambias.
function onPurchaseProductChange() {
  const p = products.find(x => x.id === Number($('purchaseProduct').value))
  if (!p) return
  $('newPurchaseProduct').value = ''
  $('purchaseCost').value = p.cost ?? ''
  const pp = $('purchasePrice')
  pp.disabled = false; pp.placeholder = 'Precio de venta'; pp.value = p.price ?? ''
  if (p.cat && $('purchaseCategory')) $('purchaseCategory').value = p.cat
}

function setGlobalMargin(pct) {
  pct = parseFloat(String(pct).replace(',', '.'))
  if (!pct || pct <= 0) { toast('Porcentaje no válido', false); return }
  globalMargin = pct
  if ($('globalMarginLabel')) $('globalMarginLabel').textContent = ' (' + pct + '%)'
  if ($('globalMarginInput')) $('globalMarginInput').value = pct
  // Recalcular precio sugerido si hay costo escrito
  const cost = Number($('purchaseCost')?.value || 0)
  if (cost > 0 && $('purchasePrice') && !$('purchaseProduct')?.value) {      // con producto existente no se pisa su precio
    $('purchasePrice').value = (cost * (1 + pct / 100)).toFixed(2)
  }
  // Recalcular precios de todas las líneas del borrador
  draftLines = draftLines.map(l => l.keepPrice ? l : ({      // los productos existentes con su precio actual no se tocan
    ...l,
    margin: pct,
    price: Number((l.cost * (1 + pct / 100)).toFixed(2))
  }))
  renderPurchaseDraft()
  const pp = $('purchasePrice')
if (pp) { pp.disabled = false; pp.placeholder = 'Precio de venta' }
  toast('Margen aplicado: ' + pct + '%')
}

function suggestPurchasePrice() {
  if ($('purchaseProduct')?.value) return          // producto existente: se conserva su precio actual
  const c = Number($('purchaseCost').value || 0)
  if (c > 0 && $('purchasePrice')) {
    $('purchasePrice').value = (c * (1 + globalMargin / 100)).toFixed(2)
  }
}

function removeDraftLine(index) {
  draftLines.splice(index, 1)
  renderPurchaseDraft()
}

function updateDraftLineMargin(index, pct) {
  pct = Number(pct)
  if (!pct || pct <= 0) return
  if (draftLines[index]) {
    draftLines[index].keepPrice = false
    draftLines[index].margin = pct
    draftLines[index].price  = Number((draftLines[index].cost * (1 + pct / 100)).toFixed(2))
    // Actualizar el campo de precio en el DOM sin re-renderizar todo
    const priceInput = document.querySelector(`.draft-price-input[data-index="${index}"]`)
    if (priceInput) priceInput.value = draftLines[index].price
  }
}

function updateDraftLinePrice(index, newPrice) {
  if (draftLines[index]) {
    draftLines[index].keepPrice = false
    draftLines[index].price = Number(newPrice) || 0
    // Recalcular el margen implícito para mostrarlo
    const cost = draftLines[index].cost
    if (cost > 0) {
      const impliedMargin = ((draftLines[index].price / cost - 1) * 100).toFixed(1)
      const marginInput = document.querySelector(`.draft-margin-input[data-index="${index}"]`)
      if (marginInput) marginInput.value = impliedMargin
    }
  }
}

function addPurchaseLine() {
  const id      = Number($('purchaseProduct').value)
  const newName = $('newPurchaseProduct').value.trim()
  // un nombre nuevo que ya existe es ese mismo producto: se trata como existente (conserva su precio)
  const p       = products.find(x => x.id === id) || (newName ? products.find(x => x.n.toLowerCase() === newName.toLowerCase()) : null)
  const qty     = Number($('purchaseQty').value)
  const cost    = Number($('purchaseCost').value)
  const price   = $('purchasePrice').value !== ''
    ? Number($('purchasePrice').value)
    : (p ? Number(p.price) : Number((cost * (1 + globalMargin / 100)).toFixed(2)))
  if ((!p && !newName) || qty <= 0 || $('purchaseCost').value === '' || cost < 0 || price < 0) {
    toast('Completa producto, cantidad y costo', false); return
  }
  draftLines.push({
    id: p?.id || null,
    name: p?.n || newName,
    cat: p?.cat || $('purchaseCategory').value || 'Alimentos',
    qty, cost, price,
    margin: p && cost > 0 ? Number(((price / cost - 1) * 100).toFixed(1)) : globalMargin,
    keepPrice: !!p && price === Number(p.price)      // existente y sin tocar el precio
  })
  $('purchaseProduct').value = ''; $('newPurchaseProduct').value = ''; $('purchaseQty').value = 1
  $('purchaseCost').value = ''; $('purchasePrice').value = ''
  renderPurchaseDraft()
}

function renderPurchaseDraft() {
  if (!draftLines.length) {
    $('purchaseDraft').innerHTML = '<div class="empty" style="padding:16px">Añade artículos a la factura.</div>'
    $('purchaseDraftTotal').textContent = 'CUP 0.00'
    return
  }
  $('purchaseDraft').innerHTML = draftLines.map((l, i) => `
    <div style="background:var(--surface2);border-radius:8px;padding:10px 12px;margin-bottom:8px">
      <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:8px">
        <b style="font-size:13px">${l.name}</b>
        <button class="ico-btn del" onclick="removeDraftLine(${i})">Quitar</button>
      </div>
      <div style="font-size:12px;color:var(--muted);margin-bottom:8px">
        ${l.qty} unid. · Costo: ${money(l.cost)} · Subtotal costo: ${money(l.qty * l.cost)}${l.keepPrice ? ' · <span style="color:var(--green);font-weight:600">Precio actual conservado</span>' : ''}
      </div>
      <div style="display:flex;gap:8px;align-items:center;flex-wrap:wrap">
        <div style="display:flex;align-items:center;gap:4px">
          <small style="color:var(--muted);font-size:11px;white-space:nowrap">Margen %</small>
          <input class="field draft-margin-input" data-index="${i}" type="number" min="0" step="0.1"
            value="${l.margin || globalMargin}" style="width:70px;padding:4px 8px;font-size:12px"
            oninput="updateDraftLineMargin(${i}, this.value)">
        </div>
        <div style="display:flex;align-items:center;gap:4px">
          <small style="color:var(--muted);font-size:11px;white-space:nowrap">Precio venta</small>
          <input class="field draft-price-input" data-index="${i}" type="number" min="0" step=".01"
            value="${l.price}" style="width:90px;padding:4px 8px;font-size:12px"
            oninput="updateDraftLinePrice(${i}, this.value)">
        </div>
        <b style="margin-left:auto;color:var(--accent)">${money(l.price)}</b>
      </div>
    </div>`).join('')
  $('purchaseDraftTotal').textContent = money(draftLines.reduce((a, l) => a + l.qty * l.cost, 0))
}

async function savePurchase() {
  const supplier = $('supplier').value.trim()
  const invoice  = $('invoice').value.trim()
  if (!supplier || !draftLines.length) {
    toast('Completa proveedor y artículos', false); return
  }
  const clave = t => t.trim().toLowerCase()
  if (invoice && (await db.facturas.where('negocio').equals(NEGOCIO)
      .filter(f => clave(f.invoice || '') === clave(invoice) && clave(f.supplier) === clave(supplier)).count())) {
    toast('Ese proveedor ya tiene una factura con ese número', false); return
  }
  for (const l of draftLines) {
    const p = l.id
      ? products.find(x => x.id === l.id)
      : products.find(x => x.n.toLowerCase() === l.name.toLowerCase())
    if (p) { await moverStock(p.id, l.qty, { cost: l.cost, price: l.price }); l.producto_uid = p.uid }
    else {
      const np = {negocio:NEGOCIO, uid: crypto.randomUUID(), n:l.name, cat:l.cat||'Alimentos', price:l.price, cost:l.cost, stock:l.qty, expiry:''}
      const newId = await db.productos.add(np); np.id = newId; products.push(np)
      l.producto_uid = np.uid
    }
  }
  const purchase = {
    uid: crypto.randomUUID(), v2: 1,
    negocio:NEGOCIO, date:$('purchaseDate').value||dateISO(), supplier, invoice,
    lines: draftLines.map(x => ({...x})),
    total: draftLines.reduce((a,l) => a + l.qty * l.cost, 0)
  }
  const fId = await db.facturas.add(purchase); purchase.id = fId; purchases.push(purchase)
  await registrarAudit('Factura registrada', (invoice || 'sin número') + ' · ' + supplier)
  await encolarFactura(purchase)
  closeModal('purchaseModal'); fillSelects(); renderAll(); toast('Factura registrada — inventario actualizado')
}

async function deletePurchase(id) {
  const purchase = purchases.find(x => x.id === id)
  if (!purchase) return
  if (!confirm('¿Eliminar la factura ' + (purchase.invoice || 'sin número') + '? Se descontará el stock de los productos que entró.')) return
  for (const l of purchase.lines) {
    const p = l.id
      ? products.find(x => x.id === l.id)
      : products.find(x => x.n.toLowerCase() === l.name.toLowerCase())
    if (p) await moverStock(p.id, -l.qty)
  }
  await encolarFactura(purchase, 'eliminar')
  await db.facturas.delete(id)
  purchases = purchases.filter(x => x.id !== id)
  await registrarAudit('Factura eliminada', purchase.invoice + ' · ' + purchase.supplier)
  fillSelects(); renderAll(); toast('Factura eliminada — inventario ajustado')
}

async function openSaleEdit(id) {
  const sale = sales.find(x => x.id === id)
  if (!sale || sale.status === 'void') return
  if (role === 'employee' && await cierreVigenteDe(getEmployee(), sale.date)) {
    toast('Ese día ya está cerrado. Pide al administrador que reabra el cierre para corregirlo.', false); return
  }
  editingSaleId = id; $('editReason').value = ''
  $('editTransfer').value = Number(sale.transferAmount ?? (sale.method==='transfer' ? sale.total : 0))
  $('editReceived').value = Number(sale.received ?? sale.cashAmount ?? 0)
  $('editTransferRef').value = sale.transferRef || ''
  $('editSaleItems').innerHTML = sale.items.map((it,i) => `
    <div class="report-row" style="align-items:center;gap:12px">
      <span style="flex:1"><b>${it.n}</b><br><small style="color:var(--muted)">Precio: ${money(it.price)}</small></span>
      <label style="font-size:13px;font-weight:600">Cant.
        <input class="field edit-item-qty" data-index="${i}" type="number" min="0" step="1" value="${it.qty}" style="width:80px;margin-top:4px" oninput="updateEditSaleTotals()">
      </label>
    </div>`).join('')
  updateEditSaleTotals(); openModal('editSaleModal')
}

function getEditedItems() {
  const sale = sales.find(x => x.id === editingSaleId)
  if (!sale) return []
  return sale.items.map((it,i) => ({
    ...it,
    qty: Math.max(0, Math.floor(Number(document.querySelector(`.edit-item-qty[data-index="${i}"]`)?.value || 0)))
  })).filter(it => it.qty > 0)
}

function updateEditSaleTotals() {
  if (!editingSaleId) return
  const items    = getEditedItems()
  const total    = items.reduce((a,x) => a + x.price * x.qty, 0)
  const p = calcPago(total, $('editTransfer').value, $('editReceived').value)
  $('editTotal').textContent   = money(total)
  $('editCashDue').textContent = money(p.cashDue)
  $('editChange').textContent  = p.faltante > 0 ? 'Faltan ' + money(p.faltante) : money(p.change)
  $('editChange').style.color  = p.faltante > 0 ? 'var(--red)' : 'var(--green)'
}

async function saveSaleEdit() {
  const sale = sales.find(x => x.id === editingSaleId)
  if (!sale) return
  const reason = $('editReason').value.trim()
  if (!reason) { toast('Explica el motivo del cambio', false); $('editReason').focus(); return }
  const oldItems = sale.items.map(x => ({...x})), oldTotal = sale.total
  const newItems = getEditedItems()
  const newTotal = Number(newItems.reduce((a,x) => a + x.price * x.qty, 0).toFixed(2))
  const pg = calcPago(newTotal, $('editTransfer').value, $('editReceived').value)
  const transfer = pg.transferAplicada, cashDue = Number((newTotal - transfer).toFixed(2)), received = pg.received
  if (!newItems.length) { toast('La venta debe tener al menos un producto', false); return }
  if (pg.faltante > 0.001) { toast('El pago no cubre el total. Faltan ' + money(pg.faltante), false); return }
  // Diferencia por producto: + devuelve al inventario, - saca más
  const neto = new Map()
  oldItems.forEach(it => neto.set(it.id, (neto.get(it.id) || 0) + it.qty))
  newItems.forEach(it => neto.set(it.id, (neto.get(it.id) || 0) - it.qty))
  for (const [pid, d] of neto) {
    const p = products.find(x => x.id === pid)
    if (d < 0 && (!p || p.stock < -d)) { toast('Stock insuficiente: ' + (p?.n || 'producto'), false); return }
  }
  for (const [pid, d] of neto) if (d) await moverStock(pid, d)
  const change = pg.change
  const method = transfer > 0 ? (cashDue > 0 || received > 0 ? 'mixed' : 'transfer') : 'cash'
  const changeRecord = {
    date:stamp(), employee:sale.employee||'Empleado', reason,
    before:{items:oldItems, total:oldTotal},
    after:{items:newItems.map(x=>({...x})), total:newTotal, transfer, cash:cashDue, received, change}
  }
  sale.changes = sale.changes || []; sale.changes.push(changeRecord)
  sale.items = newItems; sale.total = newTotal; sale.transferAmount = transfer
  sale.transferRef = limpiarRef($('editTransferRef').value)
  sale.cashAmount = cashDue; sale.received = received; sale.change = change; sale.method = method
  await db.ventas.put(sale)
  await encolarVentaCorregida(sale, reason)
  await registrarAudit('Venta corregida', 'Venta #' + sale.id + ' · ' + reason)
  closeModal('editSaleModal'); renderAll(); toast('Cambio guardado y registrado')
}

function renderCorrections() {
  const el = $('correctionRows'); if (!el) return
  const rows = []
  sales.forEach(s => (s.changes || []).forEach(c => rows.push({sale:s, change:c})))
  rows.sort((a,b) => b.change.date.localeCompare(a.change.date))
  el.innerHTML = rows.map(x => `
    <tr>
      <td class="td-muted" style="font-size:12px">${x.change.date}</td>
      <td>${x.change.employee}</td><td>#${x.sale.id}</td><td>${x.change.reason}</td>
      <td><button class="ico-btn" onclick="showSaleChange(${x.sale.id},'${encodeURIComponent(x.change.date)}')">Ver</button></td>
    </tr>`).join('') || '<tr><td colspan="5" class="empty">Sin correcciones.</td></tr>'
}

function showSaleChange(id, dateEncoded) {
  const s = sales.find(x => x.id === id)
  const d = decodeURIComponent(dateEncoded)
  const c = s?.changes?.find(x => x.date === d); if (!c) return
  alert('VENTA #' + id + '\nMotivo: ' + c.reason +
    '\nAntes: ' + c.before.items.map(x => x.n + ' ×' + x.qty).join(', ') + ' — ' + money(c.before.total) +
    '\nDespues: ' + c.after.items.map(x => x.n + ' ×' + x.qty).join(', ') + ' — ' + money(c.after.total))
}

function periodSales() {
  const p = $('reportPeriod').value, now = new Date()
  return sales.filter(s => s.status !== 'void').filter(s => {
    const d = new Date(s.date + 'T12:00:00')
    if (p === 'all') return true
    if (p === 'month') return d.getMonth() === now.getMonth() && d.getFullYear() === now.getFullYear()
    const q = Math.floor(now.getMonth() / 3)
    return Math.floor(d.getMonth() / 3) === q && d.getFullYear() === now.getFullYear()
  })
}

async function renderReports() {
  const p   = $('reportPeriod').value
  const now = new Date()
  const ss  = periodSales(), total = sum(ss)
  const units = ss.reduce((a,s) => a + s.items.reduce((b,i) => b + i.qty, 0), 0)
  $('rep-total').textContent   = money(total)
  $('rep-count').textContent   = ss.length
  $('rep-average').textContent = money(ss.length ? total / ss.length : 0)
  $('rep-units').textContent   = units
  const cash     = ss.reduce((a,s) => a + (s.cashAmount     ?? (s.method==='cash'     ? s.total : 0)), 0)
  const transfer = ss.reduce((a,s) => a + (s.transferAmount ?? (s.method==='transfer' ? s.total : 0)), 0)
  const maxPay   = Math.max(cash, transfer, 1)
  $('rep-pay').innerHTML = [['Efectivo',cash],['Transferencia',transfer]].map(x => `
    <div class="report-row"><span>${x[0]}</span><b>${money(x[1])}</b></div>
    <div class="bar" style="margin:0 0 14px"><span style="width:${x[1]/maxPay*100}%"></span></div>`).join('')
  const top = {}
  ss.forEach(s => s.items.forEach(i => top[i.n] = (top[i.n] || 0) + i.qty))
  const ranked = Object.entries(top).sort((a,b) => b[1]-a[1]).slice(0,6)
  $('rep-products').innerHTML = ranked.map((x,i) =>
    `<div class="report-row"><span>${i+1}. ${x[0]}</span><b>${x[1]} ud</b></div>`).join('')
    || '<div class="empty">Sin ventas en este período.</div>'
  $('reportRows').innerHTML = ss.slice().reverse().map(s => `
    <tr>
      <td>${s.date}</td><td>${s.time}</td>
      <td>${s.items.map(i => i.n + ' x' + i.qty).join(', ')}</td>
      <td>${s.method==='mixed'?'Mixto':s.method==='cash'?'Efectivo':'Transferencia'}${refTx(s)}</td>
      <td class="td-strong">${money(s.total)}</td>
    </tr>`).join('') || '<tr><td colspan="5" class="empty">Sin operaciones.</td></tr>'
  const cierres = (await db.cierres.where({ negocio: NEGOCIO }).toArray()).filter(c => c.estado !== 'reabierto')
  const cierresFiltrados = cierres.filter(c => {
    const d = new Date(c.fecha + 'T12:00:00')
    if (p === 'all') return true
    if (p === 'month') return d.getMonth() === now.getMonth() && d.getFullYear() === now.getFullYear()
    const q = Math.floor(now.getMonth() / 3)
    return Math.floor(d.getMonth() / 3) === q && d.getFullYear() === now.getFullYear()
  })
  const salTotalGeneral = cierresFiltrados.reduce((a, c) => a + c.salario, 0)
  const salMaxGeneral   = cierresFiltrados.length ? Math.max(...cierresFiltrados.map(c => c.salario)) : 0
  $('rep-sal-total').textContent = money(salTotalGeneral)
  $('rep-sal-dias').textContent  = cierresFiltrados.length
  $('rep-sal-max').textContent   = money(salMaxGeneral)
  const porEmpleado = {}
  cierresFiltrados.forEach(c => {
    if (!porEmpleado[c.empleadoId]) {
      porEmpleado[c.empleadoId] = { nombre: c.empleadoNombre, dias: 0, totalVentas: 0, totalSalario: 0, maxVenta: 0, maxFecha: '' }
    }
    const e = porEmpleado[c.empleadoId]
    e.dias++; e.totalVentas += c.totalVentas; e.totalSalario += c.salario
    if (c.totalVentas > e.maxVenta) { e.maxVenta = c.totalVentas; e.maxFecha = c.fecha }
  })
  const empArr = Object.values(porEmpleado).sort((a, b) => b.totalVentas - a.totalVentas)
  $('rep-sal-rows').innerHTML = empArr.length
    ? empArr.map(e => `
        <tr>
          <td class="td-strong">${e.nombre}</td><td>${e.dias}</td>
          <td>${money(e.totalVentas)}</td>
          <td class="td-green"><strong>${money(e.totalSalario)}</strong></td>
          <td>${e.maxFecha ? money(e.maxVenta) + ' (' + e.maxFecha + ')' : '—'}</td>
        </tr>`).join('')
    : '<tr><td colspan="5" class="empty">Sin cierres en este período.</td></tr>'
  $('rep-ranking').innerHTML = empArr.length
    ? empArr.map((e, i) => `
        <div class="report-row">
          <span>${i + 1}. ${e.nombre}</span>
          <div style="text-align:right">
            <b>${money(e.totalVentas)}</b>
            <small style="display:block;color:var(--muted)">Salario: ${money(e.totalSalario)}</small>
          </div>
        </div>`).join('')
    : '<div class="empty">Sin datos en este período.</div>'
}

function download(content, name, type) {
  const a = document.createElement('a'), url = URL.createObjectURL(new Blob([content],{type}))
  a.href = url; a.download = name; a.click(); URL.revokeObjectURL(url)
}

function exportReport() {
  const ss   = periodSales()
  const rows = ['Fecha,Hora,Productos,Método,Total', ...ss.map(s =>
    [s.date,s.time,'"'+s.items.map(i=>i.n+' x'+i.qty).join('; ')+'"',s.method,s.total,s.transferRef||''].join(','))]
  download(rows.join('\n'), 'reporte_ventas.csv', 'text/csv'); toast('Reporte exportado')
}

async function loadConfig() {
  const cfg = await db.config.where({ clave: 'salaryPct' }).first()
  if (cfg) salaryPct = cfg.valor
}

const leerPct = v => Number(String(v ?? '').trim().replace(',', '.'))   // acepta 4.5 y 4,5

function guardarPctManual() { return saveSalaryPct(leerPct(document.getElementById('config-sal-input').value)) }

async function saveSalaryPct(pct) {
  pct = Math.round(Number(pct) * 100) / 100        // admite 4.5, 4.25…
  if (!pct || pct <= 0 || pct > 100) { toast('Porcentaje no válido', false); return }
 if (!(await accionAdmin('config_salario', { valor: pct }, 'Cambiar el porcentaje de salario'))) return
  const cfg = await db.config.where({ clave: 'salaryPct' }).first()
  if (cfg) await db.config.update(cfg.id, { valor: pct })
  else await db.config.add({ clave: 'salaryPct', valor: pct })
  salaryPct = pct
  renderConfigSalarios()
  await registrarAudit('Configuración de salario', 'Nuevo porcentaje: ' + pct + '%')
  toast('Porcentaje actualizado: ' + pct + '%')
}

function renderConfigSalarios() {
  const el = $('config-sal-pct'); if (!el) return
  el.textContent = salaryPct + '%'
  const input = $('config-sal-input'); if (input) input.value = salaryPct
  document.querySelectorAll('[data-pct]').forEach(b => b.classList.toggle('pct-on', Number(b.dataset.pct) === Number(salaryPct)))
}

function calcSalary(total) {
  return Math.round(total * salaryPct) / 100        // al centavo: con 4.5% no se pierde la fracción
}

// ── Cierre del día (opción B) ─────────────────────────────────────────────
// Un cierre vigente por empleado y día. Tras cerrar, ese empleado no puede vender más ese día.
// Solo el administrador puede reabrirlo (a partir de una incidencia 'reabrir_cierre'); el cierre reabierto queda como historial.
const escH = x => String(x ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]))
const hhmm = ts => { const d = new Date(ts); return isNaN(d) ? '' : d.toLocaleTimeString('es', { hour: '2-digit', minute: '2-digit' }) }
const esDe = (c, emp) => !!emp && ((c.empleado_uid && c.empleado_uid === emp.uid) || c.empleadoId === emp.id)

async function cierreVigenteDe(emp, fecha) {
  if (!emp) return null
  const arr = await db.cierres.where('negocio').equals(NEGOCIO).filter(c => c.fecha === fecha && c.estado !== 'reabierto' && esDe(c, emp)).toArray()
  return arr.sort((a, b) => (b.timestamp || 0) - (a.timestamp || 0))[0] || null
}
async function ventasBloqueadas() {
  const emp = getEmployee()
  return !!(emp && await cierreVigenteDe(emp, dateISO()))
}
async function ventasDeCierre(c) {
  const v = await db.ventas.where('negocio').equals(NEGOCIO)
    .filter(x => x.date === c.fecha && ((c.empleado_uid && x.empleado_uid === c.empleado_uid) || (c.empleadoId != null && x.empleadoId === c.empleadoId))).toArray()
  return v.sort((a, b) => String(a.time).localeCompare(String(b.time)))
}
function tablaVentasCierre(ventas) {
  if (!ventas.length) return '<p class="td-muted" style="font-size:13px">Este dispositivo no tiene ventas de este cierre.</p>'
  return `<div style="max-height:220px;overflow:auto;margin-top:6px"><table style="width:100%;font-size:13px"><thead><tr>
      <th style="text-align:left">Hora</th><th style="text-align:left">Productos</th><th>Pago</th><th style="text-align:right">Total</th></tr></thead><tbody>` +
    ventas.map(v => `<tr>
      <td class="td-muted">${escH(v.time)}</td>
      <td style="font-size:12px">${(v.items || []).map(i => escH(i.n) + ' ×' + escH(i.qty)).join(', ')}</td>
      <td>${methodBadge(v.method)}</td>
      <td style="text-align:right">${v.status === 'void' ? '<span class="badge bad">Anulada</span>' : money(v.total) + (v.changes?.length ? ' <span class="badge info">Corregida</span>' : '')}</td>
    </tr>`).join('') + '</tbody></table></div>'
}

async function mostrarCierre(c, { propio, admin = false }) {
  const ventas = await ventasDeCierre(c)
  const activas = ventas.filter(v => v.status !== 'void')
  const incompleto = activas.length < Number(c.cantidadVentas || 0)
  $('cierreDiaModal').querySelector('.modal-head h3').textContent = admin ? 'Detalle del cierre' : propio ? 'Cierre del día' : 'Último cierre'
  let cabecera, pie = ''
  if (propio) {
    cabecera = `
      <div style="text-align:center;padding:4px 0 14px">
        <div class="cobro-ok"><div class="check-circle"><svg viewBox="0 0 24 24"><polyline points="20 6 9 17 4 12"/></svg></div></div>
        <h3 style="margin:0 0 4px">Cierre hecho ✓</h3>
        <p style="color:var(--muted);margin:0">${escH(c.fecha)} · ${hhmm(c.timestamp)}</p>
        <p style="margin:8px 0 0;font-size:13px">Ya no puedes registrar más ventas hoy. Tu cierre no se puede editar.</p>
      </div>`
    const abierta = await db.incidencias.where('negocio').equals(NEGOCIO).filter(i => i.cierre_uid === c.uid && i.status === 'open').first()
    pie = abierta
      ? `<div class="lock-banner" style="margin-top:12px">Solicitud de corrección ${abierta.enviada === false ? 'guardada (se enviará cuando haya conexión)' : 'enviada'}. Espera a que el administrador reabra tu cierre.</div>`
      : `<details style="margin-top:12px"><summary style="cursor:pointer;font-size:13px">¿Te equivocaste? Solicitar corrección</summary>
           <textarea class="field" id="reaperturaMotivo" rows="2" placeholder="Qué quieres corregir" style="margin:8px 0"></textarea>
           <button class="btn" onclick="solicitarReapertura('${escH(c.uid)}')">Pedir al administrador que reabra mi cierre</button></details>`
  } else {
    cabecera = `
      <div style="padding:2px 0 12px">
        <h3 style="margin:0 0 4px">Cierre de ${escH(c.empleadoNombre)}</h3>
        <p style="color:var(--muted);margin:0">${escH(c.fecha)} · ${hhmm(c.timestamp)} · ${admin ? (c.estado === 'reabierto' ? 'reabierto (historial)' : 'cierre vigente') : 'solo lectura, para contrastar con tu inventario y tu caja'}</p>
      </div>`
  }
  $('cierreDiaBody').innerHTML = `${cabecera}
    <div class="stats" style="grid-template-columns:1fr 1fr">
      <div class="stat"><label>Ventas</label><strong>${c.cantidadVentas}</strong></div>
      <div class="stat"><label>Total vendido</label><strong>${money(c.totalVentas)}</strong></div>
      <div class="stat s-green"><label>Efectivo</label><strong>${money(c.desglose?.cash || 0)}</strong></div>
      <div class="stat s-blue"><label>Transferencias</label><strong>${money(c.desglose?.transfer || 0)}</strong></div>
      ${(propio || admin) ? `<div class="stat" style="grid-column:1/3"><label>${admin ? 'Salario (' + escH(c.pctSalario ?? '') + '%)' : 'Tu salario'}</label><strong>${money(c.salario)} CUP</strong></div>` : ''}
    </div>
    <h4 style="margin:16px 0 4px">Ventas de este cierre</h4>
    ${tablaVentasCierre(ventas)}
    ${incompleto ? `<p class="td-muted" style="font-size:12px;margin-top:6px">Este dispositivo solo tiene ${activas.length} de ${c.cantidadVentas} ventas de este cierre. Conéctate para ver todas.</p>` : ''}
    ${pie}`
  $('cierreDiaFoot').innerHTML = admin
    ? `<button class="btn" onclick="descargarCierre('${escH(c.uid)}')">⬇ Descargar</button><button class="btn primary" onclick="closeModal('cierreDiaModal')">Cerrar</button>`
    : `<button class="btn primary full" onclick="closeModal('cierreDiaModal')">Entendido</button>`
  openModal('cierreDiaModal')
}

async function sincronizarAhora() {
  if (!navigator.onLine) { toast('Sin conexión. Los datos se enviarán solos cuando vuelva internet', false); return }
  toast('Sincronizando…')
  await reintentarFallidos()
  const r = await sincronizar({ forzar: true })
  toast(r?.ok === false ? 'No se pudo sincronizar: ' + (r.error || 'inténtalo de nuevo') : 'Sincronizado ✓', r?.ok !== false)
}

async function openCierreDia() {
  const emp = getEmployee()
  if (!emp) { toast('No hay sesión de empleado activa', false); return }
  const hoy = dateISO()
  const vigente = await cierreVigenteDe(emp, hoy)
  if (vigente) { await mostrarCierre(vigente, { propio: true }); return }
  $('cierreDiaModal').querySelector('.modal-head h3').textContent = 'Cierre del día'
  const ss       = todaySales().filter(s => s.empleadoId === emp.id)
  const total    = sum(ss)
  const cash     = ss.reduce((a,s) => a + (s.cashAmount     ?? (s.method==='cash'     ? s.total : 0)), 0)
  const transfer = ss.reduce((a,s) => a + (s.transferAmount ?? (s.method==='transfer' ? s.total : 0)), 0)
  const salario  = calcSalary(total)
  $('cierreDiaBody').innerHTML = `
    <div class="stats" style="grid-template-columns:1fr 1fr">
      <div class="stat"><label>Ventas realizadas</label><strong>${ss.length}</strong></div>
      <div class="stat"><label>Total vendido</label><strong>${money(total)}</strong></div>
      <div class="stat s-green"><label>Efectivo</label><strong>${money(cash)}</strong></div>
      <div class="stat s-blue"><label>Transferencias</label><strong>${money(transfer)}</strong></div>
    </div>
    <div style="margin-top:16px;padding:16px;background:var(--surface2);border-radius:12px;text-align:center">
      <p style="color:var(--muted);margin-bottom:4px;font-size:13px">Tu salario de hoy (${salaryPct}%)</p>
      <strong style="font-size:28px;color:var(--green)">${money(salario)} CUP</strong>
      <p style="color:var(--muted);font-size:12px;margin-top:4px">Basado en ${money(total)} vendidos</p>
    </div>
    <div class="lock-banner" style="margin-top:14px">
      <strong>Antes de confirmar:</strong> al cerrar tu día <strong>no podrás registrar más ventas hoy</strong> ni editar tu cierre.
      Si te equivocas, tendrás que pedir al administrador que lo reabra.
      ${cart.length ? '<br><strong>Tienes productos en el ticket sin cobrar.</strong>' : ''}
    </div>`
  $('cierreDiaFoot').innerHTML = `
    <button class="btn" onclick="closeModal('cierreDiaModal')">Cancelar</button>
    <button class="btn primary" onclick="confirmarCierreDia()">Sí, cerrar mi día</button>`
  openModal('cierreDiaModal')
}

async function confirmarCierreDia() {
  const emp = getEmployee()
  if (!emp) return
  const hoy = dateISO()
  if (await cierreVigenteDe(emp, hoy)) { await openCierreDia(); return }       // doble toque: no se cierra dos veces
  const ss       = todaySales().filter(s => s.empleadoId === emp.id)
  const total    = sum(ss)
  const cash     = ss.reduce((a,s) => a + (s.cashAmount     ?? (s.method==='cash'     ? s.total : 0)), 0)
  const transfer = ss.reduce((a,s) => a + (s.transferAmount ?? (s.method==='transfer' ? s.total : 0)), 0)
  const salario  = calcSalary(total)
  const cierreUid = crypto.randomUUID()
  const ts = new Date().toISOString()          // la hora del cierre decide qué ventas llegan "tarde pero válidas"
  await db.cierres.add({
    uid: cierreUid, estado: 'cerrado',
    negocio:NEGOCIO, empleadoId:emp.id, empleado_uid:emp.uid || null, empleadoNombre:emp.nombre,
    fecha:hoy, totalVentas:total, cantidadVentas:ss.length,
    salario, pctSalario:salaryPct, desglose:{cash, transfer}, timestamp:Date.parse(ts)
  })
  marcarCierreVisto(emp, cierreUid)
  await registrarAudit('Cierre de día', `${emp.nombre} · Ventas: ${money(total)} · Salario: ${money(salario)} CUP (${salaryPct}%)`)
  await encolar('cierre_dia', { uid:cierreUid, ts, empleado_uid:emp.uid, empleadoId:emp.id, empleadoNombre:emp.nombre, fecha:hoy, totalVentas:total, cantidadVentas:ss.length, salario, pctSalario:salaryPct, desglose:{cash, transfer} })
  renderAll()
  await openCierreDia()                        // muestra la pantalla "Cierre hecho ✓"
  sincronizar()
}

async function solicitarReapertura(cierreUid) {
  const emp = getEmployee()
  if (!emp) return
  const c = await db.cierres.where('uid').equals(cierreUid).first()
  if (!c) return
  const motivo = ($('reaperturaMotivo')?.value || '').trim()
  if (motivo.length < 5) { toast('Explica brevemente qué quieres corregir', false); return }
  const issue = {
    uid: crypto.randomUUID(), negocio:NEGOCIO, date:stamp(), product:'No especificado', producto_uid:null,
    empleado_uid:emp.uid || null, empleadoNombre:emp.nombre, type:'reabrir_cierre', cierre_uid:c.uid,
    desc:`Reabrir el cierre de ${emp.nombre} del ${c.fecha}. Motivo: ${motivo}`.slice(0, 1900),
    status:'open', enviada:false, resuelta_enviada:false
  }
  issue.id = await db.incidencias.add(issue); issues.unshift(issue)
  await registrarAudit('Solicitud de reapertura de cierre', `${emp.nombre} · ${c.fecha}`)
  await encolarIncidencia(issue)
  toast(navigator.onLine ? 'Solicitud guardada. Enviando al administrador…' : 'Solicitud guardada. Se enviará cuando haya conexión')
  sincronizar()
  await mostrarCierre(c, { propio: true })
}

// Último cierre vigente del negocio, sea de quien sea (un mismo empleado puede trabajar dos días seguidos).
async function ultimoCierreNegocio() {
  const todos = (await db.cierres.where('negocio').equals(NEGOCIO).toArray()).filter(c => c.estado !== 'reabierto')
  return todos.sort((a, b) => (b.timestamp || 0) - (a.timestamp || 0))[0] || null
}
const claveVisto = emp => 'mercaito_ult_visto:' + NEGOCIO + ':' + (emp?.uid || emp?.id || 'x')   // localStorage: sobrevive al cierre de la app
function marcarCierreVisto(emp, uid) { try { localStorage.setItem(claveVisto(emp), uid) } catch {} }
function cierreYaVisto(emp, uid) { try { return localStorage.getItem(claveVisto(emp)) === uid } catch { return false } }

// auto=true: aviso al entrar; solo sale si ese cierre aún no se le mostró a este empleado en este dispositivo.
async function verUltimoCierre(auto = false) {
  const emp = getEmployee()
  if (!emp) return
  const ult = await ultimoCierreNegocio()
  if (!ult) { if (!auto) toast('Todavía no hay ningún cierre', false); return }
  if (auto) {
    if (cierreYaVisto(emp, ult.uid) || esDe(ult, emp)) { marcarCierreVisto(emp, ult.uid); return }   // el propio cierre ya lo vio al hacerlo
    marcarCierreVisto(emp, ult.uid)
  }
  await mostrarCierre(ult, { propio: false })
}

// Admin: reabre el cierre pedido en una incidencia 'reabrir_cierre'.
async function reabrirCierre(issueId) {
  const i = issues.find(x => x.id === issueId)
  if (!i || !i.cierre_uid) return
  const c = await db.cierres.where('uid').equals(i.cierre_uid).first()
  const quien = c?.empleadoNombre || i.empleadoNombre || 'el empleado'
  if (!confirm(`¿Reabrir el cierre de ${quien}${c ? ' del ' + c.fecha : ''}?\n\nPodrá volver a vender y tendrá que cerrar de nuevo. El cierre actual queda como historial.`)) return
  if (!(await accionAdmin('reabrir_cierre', { uid: i.cierre_uid, incidencia_uid: i.uid }, 'Reabrir cierre'))) return
  if (c) { c.estado = 'reabierto'; await db.cierres.put(c) }
  i.status = 'resolved'; i.resuelta_enviada = true; await db.incidencias.put(i)      // el servidor ya resolvió la incidencia
  await registrarAudit('Cierre reabierto', `${quien}${c ? ' · ' + c.fecha : ''}`)
  renderIssues(); renderDashboard(); toast('Cierre reabierto')
  sincronizar()
}

async function actualizarBloqueoVentas() {
  const b = $('saleLockBanner'); if (!b) return
  const c = role === 'employee' ? await cierreVigenteDe(getEmployee(), dateISO()) : null
  b.style.display = c ? 'block' : 'none'
  if (c) b.innerHTML = `<strong>Cierre hecho a las ${hhmm(c.timestamp)}.</strong> Ya no puedes registrar más ventas hoy. <a href="#" onclick="openCierreDia();return false">Ver mi cierre</a>`
  if ($('checkoutBtn')) $('checkoutBtn').disabled = !!c
}

function openClose() { openCierreDia() }

// ── Admin: lista de cierres, detalle y descarga ───────────────────────────
const csvCelda = v => { const t = String(v ?? ''); return /[",;\n]/.test(t) ? '"' + t.replace(/"/g, '""') + '"' : t }
const csvFila = a => a.map(csvCelda).join(',')

async function filtrarCierres() {
  const emp = $('cierresEmp')?.value || '', desde = $('cierresDesde')?.value || '', hasta = $('cierresHasta')?.value || ''
  return (await db.cierres.where('negocio').equals(NEGOCIO).toArray())
    .filter(c => (!emp || c.empleadoNombre === emp) && (!desde || c.fecha >= desde) && (!hasta || c.fecha <= hasta))
    .sort((a, b) => (b.timestamp || 0) - (a.timestamp || 0))
}

async function renderCierres() {
  if (!$('cierresRows')) return
  const todos = await db.cierres.where('negocio').equals(NEGOCIO).toArray()
  const sel = $('cierresEmp'), actual = sel.value
  sel.innerHTML = '<option value="">Todos los empleados</option>' + [...new Set(todos.map(c => c.empleadoNombre).filter(Boolean))].sort().map(n => `<option value="${escH(n)}">${escH(n)}</option>`).join('')
  sel.value = actual
  const lista = await filtrarCierres()
  $('cierresRows').innerHTML = lista.map(c => `
    <tr>
      <td>${escH(c.fecha)}<br><small class="td-muted">${hhmm(c.timestamp)}</small></td>
      <td class="td-strong">${escH(c.empleadoNombre)}</td>
      <td>${c.cantidadVentas}</td>
      <td>${money(c.totalVentas)}</td>
      <td>${money(c.salario)}</td>
      <td>${c.estado === 'reabierto' ? '<span class="badge warn">Reabierto</span>' : '<span class="badge ok">Vigente</span>'}</td>
      <td style="white-space:nowrap">
        <button class="btn-sm" onclick="verCierreAdmin('${escH(c.uid)}')">Ver detalle</button>
        <button class="btn-sm" onclick="descargarCierre('${escH(c.uid)}')">⬇ Descargar</button>
      </td>
    </tr>`).join('') || '<tr><td colspan="7" class="empty">No hay cierres con estos filtros.</td></tr>'
}

async function verCierreAdmin(uid) {
  const c = await db.cierres.where('uid').equals(uid).first()
  if (c) await mostrarCierre(c, { propio: false, admin: true })
}

async function csvDeCierre(c) {
  const ventas = await ventasDeCierre(c)
  const filas = [
    ['CIERRE DEL DIA'], ['Empleado', c.empleadoNombre], ['Fecha', c.fecha], ['Hora de cierre', hhmm(c.timestamp)],
    ['Estado', c.estado === 'reabierto' ? 'Reabierto (historial)' : 'Vigente'],
    ['Ventas', c.cantidadVentas], ['Total vendido', Number(c.totalVentas).toFixed(2)],
    ['Efectivo', Number(c.desglose?.cash || 0).toFixed(2)], ['Transferencias', Number(c.desglose?.transfer || 0).toFixed(2)],
    ['Porcentaje salario', c.pctSalario ?? ''], ['Salario', Number(c.salario).toFixed(2)], [],
    ['Hora', 'Productos', 'Metodo', 'Efectivo', 'Transferencia', 'N. transaccion', 'Vuelto', 'Total', 'Estado']
  ]
  for (const v of ventas) filas.push([v.time, (v.items || []).map(i => i.n + ' x' + i.qty).join(' | '),
    v.method === 'cash' ? 'Efectivo' : v.method === 'transfer' ? 'Transferencia' : 'Mixto',
    Number(v.cashAmount ?? 0).toFixed(2), Number(v.transferAmount ?? 0).toFixed(2), v.transferRef || '', Number(v.change ?? 0).toFixed(2),
    Number(v.total).toFixed(2), v.status === 'void' ? 'Anulada' : 'Activa'])
  return filas.map(csvFila).join('\r\n')
}
const descargarCsv = (txt, nombre) => download('\ufeff' + txt, nombre, 'text/csv;charset=utf-8')   // BOM: Excel respeta tildes

async function descargarCierre(uid) {
  const c = await db.cierres.where('uid').equals(uid).first()
  if (!c) return
  descargarCsv(await csvDeCierre(c), `cierre_${c.fecha}_${String(c.empleadoNombre).replace(/\W+/g, '_')}.csv`)
  toast('Cierre descargado')
}

async function descargarCierresFiltrados() {
  const lista = await filtrarCierres()
  if (!lista.length) { toast('No hay cierres para descargar', false); return }
  const filas = [['Fecha', 'Hora', 'Empleado', 'Ventas', 'Total vendido', 'Efectivo', 'Transferencias', 'Salario', 'Estado']]
  for (const c of lista) filas.push([c.fecha, hhmm(c.timestamp), c.empleadoNombre, c.cantidadVentas, Number(c.totalVentas).toFixed(2),
    Number(c.desglose?.cash || 0).toFixed(2), Number(c.desglose?.transfer || 0).toFixed(2), Number(c.salario).toFixed(2), c.estado === 'reabierto' ? 'Reabierto' : 'Vigente'])
  descargarCsv(filas.map(csvFila).join('\r\n'), 'cierres_' + dateISO() + '.csv')
  toast('Descargados ' + lista.length + ' cierres')
}

function calcDifference(expected) {
  const v = $('cashCount')?.value; if (!v) return
  const d = Number(v) - expected
  $('cashDiff').textContent = money(d)
  $('cashDiff').style.color = Math.abs(d) < .005 ? 'var(--green)' : 'var(--red)'
}

function exportClose() {
  const ss       = todaySales(), total = sum(ss)
  const cash     = ss.reduce((a,s) => a + (s.cashAmount     ?? (s.method==='cash'     ? s.total : 0)), 0)
  const transfer = ss.reduce((a,s) => a + (s.transferAmount ?? (s.method==='transfer' ? s.total : 0)), 0)
  const txt = `CIERRE DE CAJA\nFecha: ${dateISO()}\nVentas: ${money(total)}\nEfectivo: ${money(cash)}\nTransferencias: ${money(transfer)}\nTransacciones: ${ss.length}\n`
  download(txt, 'cierre_' + dateISO() + '.txt', 'text/plain'); toast('Cierre exportado')
}

function renderAudit() {
  $('auditRows').innerHTML = auditLog.map(a => `
    <tr>
      <td class="td-muted" style="font-size:12px">${a.date}</td>
      <td class="td-strong">${a.action}</td><td>${a.detail}</td><td>${a.origin}</td>
    </tr>`).join('') || '<tr><td colspan="4" class="empty">Sin movimientos registrados.</td></tr>'
}

function openEmpleadoModal(id = null) {
  $('empleadoId').value = id || ''
  $('empleadoNombre').value = ''; $('empleadoTelefono').value = ''
  $('empleadoFechaInicio').value = ''; $('empleadoPin').value = ''
  $('empleadoModalTitle').textContent = id ? 'Editar empleado' : 'Nuevo empleado'
  if (id) {
    db.empleados.get(id).then(e => {
      if (!e) return
      $('empleadoNombre').value      = e.nombre
      $('empleadoTelefono').value    = e.telefono || ''
      $('empleadoFechaInicio').value = e.fechaInicio || ''
      $('empleadoPin').value         = e.pin ?? ''
    })
  }
  openModal('empleadoModal')
}

async function saveEmpleado() {
  const nombre = $('empleadoNombre').value.trim()
  const pin    = String($('empleadoPin').value).trim()
  const id     = $('empleadoId').value
  const prev   = id ? await db.empleados.get(Number(id)) : null
  if (!nombre)                          { toast('El nombre es obligatorio', false); return }
  if (!prev && !/^\d{4}$/.test(pin))    { toast('El PIN debe ser exactamente 4 dígitos', false); return }
  if (pin && !/^\d{4}$/.test(pin))      { toast('El PIN debe ser exactamente 4 dígitos', false); return }

  // El servidor solo recibe hash+salt. Si se edita sin escribir PIN, se conserva el actual.
  let pin_salt = prev?.pin_salt, pin_hash = prev?.pin_hash
  if (pin) { pin_salt = nuevoSalt(); pin_hash = await hashPin(pin, pin_salt) }

  const data = {
    negocio:NEGOCIO, uid: prev?.uid || crypto.randomUUID(), nombre,
    telefono:$('empleadoTelefono').value.trim(), fechaInicio:$('empleadoFechaInicio').value,
    pin: pin || prev?.pin, pin_hash, pin_salt,
    activo: prev ? prev.activo : 1          // antes: editar SIEMPRE reactivaba al empleado
  }
  if (!(await accionAdmin('empleado_guardar', empleadoPayload({ ...(prev || {}), ...data }), prev ? 'Guardar cambios del empleado' : 'Crear empleado'))) return
  let emp
  if (prev) {
    await db.empleados.update(prev.id, data); emp = {...prev, ...data}
    await registrarAudit('Empleado editado', nombre); toast('Empleado actualizado')
  } else {
    const nuevoId = await db.empleados.add(data); emp = {...data, id: nuevoId}
    await registrarAudit('Empleado creado', nombre); toast('Empleado creado')
  }
  closeModal('empleadoModal'); renderEmpleados()
}

async function toggleEmpleado(id) {
  const e = await db.empleados.get(id); if (!e) return
  const nuevoEstado = e.activo ? 0 : 1
  if (!(await accionAdmin('empleado_guardar', empleadoPayload({ ...e, activo: nuevoEstado }), nuevoEstado ? 'Reactivar empleado' : 'Desactivar empleado'))) return
  await db.empleados.update(id, { activo: nuevoEstado })
  await registrarAudit(nuevoEstado ? 'Empleado reactivado' : 'Empleado desactivado', e.nombre)
  toast(nuevoEstado ? e.nombre + ' reactivado' : e.nombre + ' desactivado')
  renderEmpleados()
}

async function deleteEmpleado(id) {
  const e = await db.empleados.get(id); if (!e) return
  if (!confirm('¿Eliminar a ' + e.nombre + '? Sus ventas y cierres históricos se conservan.')) return
  if (!(await accionAdmin('empleado_eliminar', { uid: e.uid }, 'Eliminar empleado'))) return
  await db.empleados.delete(id)
  await registrarAudit('Empleado eliminado', e.nombre); toast('Empleado eliminado'); renderEmpleados()
}

async function renderEmpleados() {
  const lista = await db.empleados.where({ negocio: NEGOCIO }).toArray()
  $('empleadosRows').innerHTML = lista.length
    ? lista.map(e => `
        <tr>
          <td class="td-strong">${e.nombre}</td><td>${e.telefono || '—'}</td>
          <td>${e.fechaInicio || '—'}</td><td><code>${e.pin ?? '••••'}</code></td>
          <td><span class="badge ${e.activo ? 'badge-green' : 'badge-red'}">${e.activo ? 'Activo' : 'Inactivo'}</span></td>
          <td>
            <button class="btn-sm" onclick="openEmpleadoModal(${e.id})">Editar</button>
            <button class="btn-sm" onclick="toggleEmpleado(${e.id})">${e.activo ? 'Desactivar' : 'Reactivar'}</button>
            <button class="btn-sm danger" onclick="deleteEmpleado(${e.id})">Eliminar</button>
          </td>
        </tr>`).join('')
    : '<tr><td colspan="6" class="empty">No hay empleados registrados.</td></tr>'
  renderConfigSalarios()
}

function renderAll() {
  fillSelects()
  if (role === 'admin') {
    if (currentPage==='dashboard')  renderDashboard()
    if (currentPage==='inventory')  renderInventory()
    if (currentPage==='purchases')  renderPurchases()
    if (currentPage==='reports')    renderReports()
    if (currentPage==='issues')     renderIssues()
    if (currentPage==='audit')      renderAudit()
    if (currentPage==='empleados')  renderEmpleados()
    if (currentPage==='dispositivos') renderDispositivos()
    if (currentPage==='cierres')    renderCierres()
  } else {
    if (currentPage==='sale')      { renderSaleCats(); renderSaleProducts(); renderTicket(); actualizarBloqueoVentas() }
    if (currentPage==='history')     renderEmployeeHistory()
    if (currentPage==='salarios')    renderMisSalarios()
    if (currentPage==='issues')      renderMyIssues()
  }
}

Object.assign(window, {
  pinKey, openPinScreen, closePinScreen,
  showRoleScreen, showAdminPin, showEmployeeList, showEmployeePin, empPinKey,
  toggleSidebar, closeSidebar, openModal, closeModal,
  showPage, switchToEmployee,
  openProduct, saveProduct, deleteProduct,
  addCart, cartQty, clearTicket,
  setPayMethod, updateChange, checkout,
  openSaleEdit, updateEditSaleTotals, saveSaleEdit, showSaleChange,
  submitIssue, resolveIssue,
  openPurchase, addPurchaseLine, suggestPurchasePrice, savePurchase, deletePurchase,
  setGlobalMargin, onPurchaseProductChange, removeDraftLine, updateDraftLineMargin, updateDraftLinePrice,
  renderInventory, renderReports, renderIssues,
  openClose, calcDifference, exportClose, exportReport,
  openEmpleadoModal, saveEmpleado, toggleEmpleado, deleteEmpleado, renderEmpleados,
  setSaleCat, renderCierres, verCierreAdmin, descargarCierre, descargarCierresFiltrados,
  sincronizarAhora,
  openCierreDia, confirmarCierreDia, verUltimoCierre, solicitarReapertura, reabrirCierre, renderMisSalarios,
  saveSalaryPct, guardarPctManual, renderConfigSalarios,
  pinConfirmar, cambiarPinAdmin, actualizarApp, guardarConfigInicial, setupModo, reunirDispositivo, renderDispositivos, autorizarEsteDispositivo, generarCodigoUnion, revocarDispositivo,
})

;(async () => {
  try {
    await iniciarDispositivo()      // fija NEGOCIO/PIN reales y migra los datos locales viejos
    await cargarDatos()
    await loadConfig()
  } catch (e) {
    console.error('Error al cargar datos:', e)
    toast('Error al cargar la base de datos', false)
  }
  $('today').textContent = new Date().toLocaleDateString('es', {weekday:'long', day:'numeric', month:'long'})
  if ($('purchaseDate')) $('purchaseDate').value = dateISO()
  buildNav(); fillSelects()
  setPayMethod('cash')

  // Verificar si ya está configurado
  const negocioGuardado = await getConfig('negocio_id')
  if (!negocioGuardado) {
    $('setupScreen').classList.add('open')
  } else {
    showRoleScreen()
  }

  renderAll()
  actualizarIndicador(navigator.onLine)
  alAppDesactualizada(min => { $('appVieja-msg').textContent = 'Esta versión de Mercaito ya no es compatible' + (min ? ' (mínima: ' + min + ')' : '') + '. Tus datos y ventas pendientes están a salvo en este dispositivo.'; $('appVieja').classList.add('open') })
  alNoAutorizado(() => $('reunirScreen').classList.add('open'))
  if ((await getConfig('dispositivo_estado')) === 'no_autorizado') $('reunirScreen').classList.add('open')
  alConflicto(n => toast(n + ' cambio(s) no se aplicaron: otro dispositivo ya había modificado ese producto. Se restauró la versión actual.', false))
  alCambiarDatos(async () => {
    await cargarDatos(); await loadConfig(); renderConfigSalarios(); fillSelects(); renderAll()
    // llegó un cierre nuevo de otro empleado mientras la app estaba abierta: se avisa (una sola vez) si no hay nada a medias
    if (role === 'employee' && getEmployee() && !cart.length && !document.querySelector('.modal-bg.open')) verUltimoCierre(true)
  })
  $('syncTxt')?.addEventListener('click', sincronizarAhora)
  $('syncBtn')?.addEventListener('click', sincronizarAhora)
  setTimeout(() => sincronizar(), 1500)
  setInterval(() => { if (navigator.onLine) sincronizar() }, 30000)
  vigilarVersion()
})()

if ('serviceWorker' in navigator && location.protocol !== 'file:') {
  window.addEventListener('load', () => navigator.serviceWorker.register('./sw.js').catch(() => {}))
}
