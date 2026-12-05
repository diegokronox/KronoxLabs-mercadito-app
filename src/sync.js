import { db, getConfig } from './db.js'

export const WEBHOOK_BASE = 'https://development.kronoxlabs.xyz/webhook'
export const WEBHOOK_HEADER = 'Mercaitoapp@hsd2026899654123'

export async function getWebhookUrl(path) {
  const base = await getConfig('webhook_url') || WEBHOOK_BASE
  return `${base}/${path}`
}

export async function encolar(tipo, dato) {
  const negocio_id = await getConfig('negocio_id')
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
  const negocio_id = await getConfig('negocio_id')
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
    const url = await getWebhookUrl('sync-ventas')
    const res = await fetch(url, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Mercaitoapp': WEBHOOK_HEADER
      },
      body: JSON.stringify({ negocio_id, registros: pendientes }),
      signal: AbortSignal.timeout(6000)
    })
    if (res.ok) {
      for (const p of pendientes) {
        await db.cola_sync.update(p.id, { enviado: true })
      }
      actualizarIndicador(true)
    }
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
