import { db, getConfig } from './db.js'
import { hashPin } from './pin.js'
export { NEGOCIO, PIN_ADMIN } from './db.js'

export function isAdmin() {
  return sessionStorage.getItem('mercaito_role') === 'admin'
}

export function getEmployee() {
  const raw = sessionStorage.getItem('mercaito_employee')
  return raw ? JSON.parse(raw) : null
}

export async function loginAdmin(pin) {
  const pinGuardado = await getConfig('pin_admin')
  if (!pinGuardado || pin !== pinGuardado) return false
  sessionStorage.setItem('mercaito_role', 'admin')
  sessionStorage.removeItem('mercaito_employee')
  return true
}

export async function loginEmployee(empleadoId, pin) {
  const emp = await db.empleados.get(empleadoId)
  if (!emp || !emp.activo) return false

  // Empleados bajados del servidor solo traen hash+salt; los creados en este
  // dispositivo conservan además el PIN local (para que el admin lo vea).
  const ok = (emp.pin_hash && emp.pin_salt)
    ? (await hashPin(pin, emp.pin_salt)) === emp.pin_hash
    : emp.pin === pin
  if (!ok) return false

  sessionStorage.setItem('mercaito_role', 'employee')
  sessionStorage.setItem('mercaito_employee', JSON.stringify({
    id: emp.id,
    uid: emp.uid,
    nombre: emp.nombre,
    telefono: emp.telefono,
    fechaInicio: emp.fechaInicio
  }))
  return true
}

export function logout() {
  sessionStorage.removeItem('mercaito_role')
  sessionStorage.removeItem('mercaito_employee')
}
