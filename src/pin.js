// Hash de PIN: SHA-256(salt + pin) en hex. Es EXACTAMENTE el mismo cálculo que hace
// la migración SQL (encode(sha256(convert_to(pin_salt || pin,'UTF8')),'hex')).
// Nota: un PIN de 4 dígitos solo tiene 10.000 combinaciones; el hash evita que el PIN
// viaje o se guarde en claro en el servidor, pero no frena a quien tenga el hash offline.
export async function hashPin(pin, salt) {
  if (!globalThis.crypto?.subtle) throw new Error('Se requiere HTTPS para proteger el PIN')
  const data = new TextEncoder().encode(String(salt) + String(pin))
  const buf  = await globalThis.crypto.subtle.digest('SHA-256', data)
  return [...new Uint8Array(buf)].map(b => b.toString(16).padStart(2, '0')).join('')
}

export const nuevoSalt = () => globalThis.crypto.randomUUID().replace(/-/g, '')
