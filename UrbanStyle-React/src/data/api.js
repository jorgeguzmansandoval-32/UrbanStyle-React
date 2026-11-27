// Capa de datos: todas las llamadas al backend de Spring Boot (UrbanStyle-BackEnd).
// Todas las rutas van bajo /api/v1 y Vite las redirige a http://localhost:8081.

const URL_BASE = '/api/v1'

// Claves donde guardamos los tokens JWT en el navegador
const CLAVE_TOKEN_ACCESO = 'urbanstyleTokenAcceso'
const CLAVE_TOKEN_REFRESCO = 'urbanstyleTokenRefresco'

// ===== Manejo de tokens =====

export function obtenerTokenAcceso() {
  return localStorage.getItem(CLAVE_TOKEN_ACCESO)
}

function obtenerTokenRefresco() {
  return localStorage.getItem(CLAVE_TOKEN_REFRESCO)
}

// Guarda el par de tokens que entrega el login, el registro o el refresco
export function guardarTokens(respuesta) {
  if (!respuesta?.tokenAcceso) return
  localStorage.setItem(CLAVE_TOKEN_ACCESO, respuesta.tokenAcceso)
  if (respuesta.tokenRefresco) localStorage.setItem(CLAVE_TOKEN_REFRESCO, respuesta.tokenRefresco)
}

// Cerrar sesión = borrar los tokens (el backend no tiene logout)
export function borrarTokens() {
  localStorage.removeItem(CLAVE_TOKEN_ACCESO)
  localStorage.removeItem(CLAVE_TOKEN_REFRESCO)
}

export function haySesionGuardada() {
  return Boolean(obtenerTokenAcceso() || obtenerTokenRefresco())
}

// ===== Peticiones =====

async function leerRespuesta(respuesta) {
  if (respuesta.status === 204) return null

  // Funciona con application/json y application/hal+json
  const datos = await respuesta.json().catch(() => ({}))
  if (!respuesta.ok) {
    // Formato nuevo: { error: 'No encontrado', descripcion: 'Producto no encontrado.' }
    // "error" es solo el tipo; el mensaje para el usuario viene en "descripcion"
    const error = new Error(datos.descripcion || datos.error || `Error del servidor (${respuesta.status}).`)
    error.status = respuesta.status
    throw error
  }
  return datos
}

// Si hay varias peticiones con 401 al mismo tiempo, todas esperan el mismo refresco
let refrescoEnCurso = null

async function refrescarTokens() {
  const tokenRefresco = obtenerTokenRefresco()
  if (!tokenRefresco) return false

  if (!refrescoEnCurso) {
    refrescoEnCurso = fetch(`${URL_BASE}/auth/refrescar`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ tokenRefresco })
    })
      .then(leerRespuesta)
      .then((respuesta) => {
        guardarTokens(respuesta)
        return true
      })
      .catch(() => {
        // El refresco falló: el usuario queda deslogueado
        borrarTokens()
        return false
      })
      .finally(() => {
        refrescoEnCurso = null
      })
  }
  return refrescoEnCurso
}

async function request(ruta, opciones = {}, puedeReintentar = true) {
  const cabeceras = { ...(opciones.headers || {}) }
  const tokenAcceso = obtenerTokenAcceso()
  if (tokenAcceso) cabeceras.Authorization = `Bearer ${tokenAcceso}`

  let respuesta
  try {
    respuesta = await fetch(`${URL_BASE}${ruta}`, { ...opciones, headers: cabeceras })
  } catch {
    throw new Error('No pudimos conectar con UrbanStyle. Verifica tu conexión y que el servidor esté iniciado.')
  }

  // Token vencido: se pide un par nuevo una sola vez y se repite la petición
  // (en login y registro un 401 significa credenciales malas, ahí no se refresca)
  const esRutaDeAcceso = ruta === '/auth/login' || ruta === '/auth/registro'
  if (respuesta.status === 401 && puedeReintentar && !esRutaDeAcceso && obtenerTokenRefresco()) {
    const refrescado = await refrescarTokens()
    if (refrescado) return request(ruta, opciones, false)
  }
  return leerRespuesta(respuesta)
}

// Las listas llegan en formato HAL: { _embedded: { productos: [...] }, _links: {...} }
// Si la lista está vacía, HAL omite _embedded, por eso se devuelve [] en ese caso.
function extraerLista(respuesta, nombreLista) {
  if (Array.isArray(respuesta)) return respuesta
  return respuesta?._embedded?.[nombreLista] ?? []
}

function enviarJson(ruta, metodo, cuerpo) {
  return request(ruta, {
    method: metodo,
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(cuerpo)
  })
}

// ===== Conversión entre los formularios de la tienda y la API =====
// Los formularios de App.jsx usan name, phone, address, etc.; la API usa los campos en español.

export function usuarioComoFormulario(usuario) {
  if (!usuario) return {}
  return {
    name: usuario.nombre || '',
    email: usuario.correo || '',
    phone: usuario.telefono || '',
    address: usuario.direccion || '',
    address2: usuario.complementoDireccion || '',
    city: usuario.comuna || '',
    region: usuario.region || ''
  }
}

function formularioComoPerfil(formulario) {
  return {
    nombre: formulario.name,
    telefono: formulario.phone,
    direccion: formulario.address,
    complementoDireccion: formulario.address2 || '',
    comuna: formulario.city,
    region: formulario.region
  }
}

// ===== Autenticación =====

// Un solo login para todos los roles. No guarda los tokens: App.jsx revisa el rol primero.
export function iniciarSesion(correo, contrasena) {
  return enviarJson('/auth/login', 'POST', { correo, contrasena })
}

// Se mantienen los nombres antiguos para tocar lo menos posible App.jsx
export function iniciarSesionAdmin(correo, contrasena) {
  return iniciarSesion(correo, contrasena)
}

export function iniciarSesionCliente(correo, contrasena) {
  return iniciarSesion(correo, contrasena)
}

export async function registrarCliente(formulario) {
  const respuesta = await enviarJson('/auth/registro', 'POST', {
    ...formularioComoPerfil(formulario),
    correo: formulario.email,
    contrasena: formulario.password
  })
  guardarTokens(respuesta)
  return respuesta
}

// Recupera el usuario dueño del token guardado (sirve para mantener la sesión al recargar)
export async function obtenerSesion() {
  if (!haySesionGuardada()) return null
  try {
    return await request('/auth/sesion')
  } catch (error) {
    if (error.status === 401) {
      borrarTokens()
      return null
    }
    throw error
  }
}

export async function obtenerSesionAdmin() {
  const usuario = await obtenerSesion()
  return usuario && (usuario.rol === 'ADMIN' || usuario.rol === 'VENDEDOR') ? usuario : null
}

export async function obtenerSesionCliente() {
  const usuario = await obtenerSesion()
  return usuario?.rol === 'CLIENTE' ? usuario : null
}

export function cerrarSesionAdmin() {
  borrarTokens()
  return Promise.resolve(null)
}

export function cerrarSesionCliente() {
  borrarTokens()
  return Promise.resolve(null)
}

// ===== Perfil =====

export function actualizarPerfilCliente(formulario) {
  return enviarJson('/usuarios/perfil', 'PUT', formularioComoPerfil(formulario))
}

// ===== Productos y categorías =====

export function obtenerProductosApi() {
  return request('/productos').then((datos) => extraerLista(datos, 'productos'))
}

export function obtenerProductoApi(id) {
  return request(`/productos/${encodeURIComponent(id)}`)
}

export function obtenerCategoriasApi() {
  return request('/categorias').then((datos) => extraerLista(datos, 'categorias'))
}

// Sube el archivo y devuelve la url (/uploads/xxx.jpg) que se guarda en el producto
export async function subirImagenApi(archivo) {
  const datosFormulario = new FormData()
  datosFormulario.append('imagen', archivo)
  const respuesta = await request('/imagenes', { method: 'POST', body: datosFormulario })
  return respuesta.url
}

// Arma el cuerpo que espera el backend; si no hay imagen nueva se omite y se conserva la actual
function productoComoCuerpo(producto, urlImagen) {
  const cuerpo = {
    nombre: producto.nombre,
    descripcion: producto.descripcion,
    precio: Number(producto.precio),
    stock: Number(producto.stock),
    categoria: producto.categoria,
    porcentajeDescuento: Number(producto.porcentajeDescuento || 0)
  }
  if (urlImagen) cuerpo.imagen = urlImagen
  return cuerpo
}

export async function crearProductoApi(producto, archivoImagen) {
  const urlImagen = archivoImagen ? await subirImagenApi(archivoImagen) : null
  return enviarJson('/productos', 'POST', productoComoCuerpo(producto, urlImagen))
}

export async function actualizarProductoApi(id, producto, archivoImagen) {
  const urlImagen = archivoImagen ? await subirImagenApi(archivoImagen) : null
  return enviarJson(`/productos/${encodeURIComponent(id)}`, 'PUT', productoComoCuerpo(producto, urlImagen))
}

export function eliminarProductoApi(id) {
  return request(`/productos/${encodeURIComponent(id)}`, { method: 'DELETE' })
}

// ===== Boletas (antes "pedidos") =====

export function crearPedido({ datosEnvio, items }) {
  return enviarJson('/boletas', 'POST', {
    datosEnvio: {
      nombre: datosEnvio.name,
      telefono: datosEnvio.phone,
      direccion: datosEnvio.address,
      complementoDireccion: datosEnvio.address2 || '',
      comuna: datosEnvio.city,
      region: datosEnvio.region,
      notas: datosEnvio.notes || ''
    },
    items: items.map((item) => ({ productoId: String(item.id), cantidad: Number(item.quantity) }))
  })
}

export function obtenerPedidosCliente() {
  return request('/boletas/mias').then((datos) => extraerLista(datos, 'boletas'))
}

export function obtenerPedidosAdmin() {
  return request('/boletas').then((datos) => extraerLista(datos, 'boletas'))
}

export function obtenerBoletaApi(id) {
  return request(`/boletas/${encodeURIComponent(id)}`)
}

export function cambiarEstadoBoletaApi(id, estado) {
  return enviarJson(`/boletas/${encodeURIComponent(id)}/estado`, 'PATCH', { estado })
}

export function eliminarBoletaApi(id) {
  return request(`/boletas/${encodeURIComponent(id)}`, { method: 'DELETE' })
}

// ===== Panel de administración =====

export function obtenerDashboardAdmin() {
  return request('/admin/resumen')
}
