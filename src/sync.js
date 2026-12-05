import { db, getConfig } from './db.js'

const WEBHOOK_HEADER = 'Mercaitoapp@hsd2026899654123'

async function getBase() {
  return await getConfig('webhook_url') || 'https://development.kronoxlabs.xyz/webhook'
}

async function getNegocioId() {
  return await getConfig('negocio_id')
}

async function llamarWebhook(path, body) {
  const base = await getBase()
  const url  = `${base}/${path}`
  const res  = await fetch(url, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'Mercaitoapp': WEBHOOK_HEADER
    },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(8000)
  })
  return res.ok
}

export async function encolar(tipo, dato) {
  const negocio_id = await getNegocioId()
  if (!negocio_id) return
  try {
    await db.cola_sync.add({
      negocio: negocio_id,
      tipo,
      dato: JSON.stringify(dato),
      enviado: false,
      fecha: new Date().toISOString()
    })
  } catch (e) {
    console.warn('No se pudo encolar:', e)
  }
}

export async function intentarSync() {
  const negocio_id = await getNegocioId()
  if (!negocio_id || !navigator.onLine) {
    actualizarIndicador(false)
    return
  }

  try {
    const pendientes = await db.cola_sync
      .where({ negocio: negocio_id, enviado: false })
      .toArray()

    if (!pendientes.length) {
      actualizarIndicador(true)
      return
    }

    for (const item of pendientes) {
      const dato = JSON.parse(item.dato)
      let ok = false

      if (item.tipo === 'venta') {
        ok = await llamarWebhook('sync-ventas', {
          negocio_id,
          venta: dato
        })
      } else if (item.tipo === 'producto') {
        ok = await llamarWebhook('sync-productos', {
          negocio_id,
          accion: dato.accion || 'crear',
          producto: dato
        })
      } else if (item.tipo === 'empleado') {
        ok = await llamarWebhook('sync-empleados', {
          negocio_id,
          accion: dato.accion || 'crear',
          empleado: dato
        })
      } else if (item.tipo === 'factura') {
        ok = await llamarWebhook('sync-facturas', {
          negocio_id,
          factura: dato
        })
      } else if (item.tipo === 'incidencia') {
        ok = await llamarWebhook('sync-incidencias', {
          negocio_id,
          accion: dato.accion || 'crear',
          incidencia: dato
        })
      } else if (item.tipo === 'cierre_dia') {
        ok = await llamarWebhook('sync-cierres', {
          negocio_id,
          cierre: dato
        })
      }

      if (ok) {
        await db.cola_sync.update(item.id, { enviado: true })
      }
    }

    actualizarIndicador(true)

  } catch (e) {
    actualizarIndicador(false)
    console.warn('Sync no disponible:', e.message)
  }
}

export function actualizarIndicador(conectado) {
  const led = document.getElementById('syncLed')
  const txt = document.getElementById('syncTxt')
  if (!led || !txt) return
  led.className = 'sync-led' + (conectado ? ' ok' : '')
  txt.textContent = conectado
    ? 'Sincronizado con servidor'
    : 'Sin conexión — datos locales'
}

window.addEventListener('online',  () => intentarSync())
window.addEventListener('offline', () => actualizarIndicador(false))
