import React from 'react'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import App from '../App'

// Productos como los entrega el backend Spring (campos en español, ids de Mongo)
const productosDePrueba = [
  {
    id: '665f00000000000000000001',
    nombre: 'Chaqueta de prueba',
    descripcion: 'Una prenda para las pruebas.',
    precio: 25000,
    stock: 3,
    imagen: '',
    categoria: 'Chaquetas',
    porcentajeDescuento: 0
  },
  {
    id: '665f00000000000000000002',
    nombre: 'Polera de prueba',
    descripcion: 'Otra prenda para las pruebas.',
    precio: 12000,
    stock: 2,
    imagen: '',
    categoria: 'Poleras',
    porcentajeDescuento: 0
  }
]

// Usuario que devuelve GET /auth/sesion (null = sin sesión)
let usuarioApi = null
let boletasApi = []

function respuestaJson(body, status = 200) {
  return Promise.resolve({
    ok: status >= 200 && status < 300,
    status,
    json: () => Promise.resolve(body)
  })
}

// Lista en formato HAL, igual que el backend. Si está vacía, HAL omite _embedded.
function listaHal(nombreLista, elementos) {
  const enlaces = { self: { href: `http://localhost:8081/api/v1/${nombreLista}` } }
  return elementos.length
    ? { _embedded: { [nombreLista]: elementos }, _links: enlaces }
    : { _links: enlaces }
}

// Error con el formato nuevo: "error" es el tipo y "descripcion" el mensaje
function errorApi(tipo, descripcion) {
  return { error: tipo, descripcion }
}

function iniciarSesionGuardada(usuario) {
  usuarioApi = usuario
  localStorage.setItem('urbanstyleTokenAcceso', 'token-acceso-prueba')
  localStorage.setItem('urbanstyleTokenRefresco', 'token-refresco-prueba')
}

function prepararApi() {
  spyOn(window, 'fetch').and.callFake((url, options = {}) => {
    if (url === '/api/v1/productos' && !options.method) return respuestaJson(listaHal('productos', productosDePrueba))
    if (url === '/api/v1/auth/sesion') return usuarioApi
      ? respuestaJson({ ...usuarioApi, _links: { self: { href: '/api/v1/auth/sesion' } } })
      : respuestaJson(errorApi('No autenticado', 'Debes iniciar sesión.'), 401)
    if (url === '/api/v1/auth/refrescar') return respuestaJson(errorApi('No autenticado', 'El token de refresco no es válido.'), 401)
    if (url === '/api/v1/usuarios/perfil' && options.method === 'PUT') return respuestaJson({ ...usuarioApi, ...JSON.parse(options.body) })
    if (url === '/api/v1/boletas/mias') return respuestaJson(listaHal('boletas', boletasApi))
    if (url === '/api/v1/boletas' && !options.method) return respuestaJson(listaHal('boletas', boletasApi))
    if (url === '/api/v1/categorias') return respuestaJson(listaHal('categorias', []))
    if (url === '/api/v1/admin/resumen') return respuestaJson(errorApi('Acceso denegado', 'No tienes permisos.'), 403)
    return respuestaJson(errorApi('No encontrado', 'Ruta no configurada en la prueba.'), 404)
  })
}

const clienteDePrueba = {
  id: '665f0000000000000000000a',
  correo: 'cliente@example.test',
  nombre: 'Cliente Prueba',
  rol: 'CLIENTE',
  telefono: '+56 9 1234 5678',
  direccion: 'Av. Providencia 123',
  complementoDireccion: '',
  comuna: 'Santiago',
  region: 'Metropolitana',
  activo: true
}

describe('Interfaz de la tienda', () => {
  beforeEach(() => {
    localStorage.clear()
    usuarioApi = null
    boletasApi = []
    prepararApi()
  })

  afterEach(() => cleanup())

  it('muestra la marca, el banner y el catálogo cargado desde la API', async () => {
    render(<App />)

    expect(await screen.findByText(/Streetwear/)).toBeTruthy()
    expect(await screen.findByText('2 prendas seleccionadas')).toBeTruthy()
    expect(screen.getByText('Chaqueta de prueba')).toBeTruthy()
  })

  it('mantiene visible el catálogo y borra los tokens cuando la sesión guardada ya no es válida', async () => {
    localStorage.setItem('urbanstyleTokenAcceso', 'token-vencido')
    localStorage.setItem('urbanstyleTokenRefresco', 'refresco-vencido')
    render(<App />)

    expect(await screen.findByText('Chaqueta de prueba')).toBeTruthy()
    expect(screen.queryByText(/No se pudo cargar el catálogo/)).toBeNull()
    await waitFor(() => expect(localStorage.getItem('urbanstyleTokenAcceso')).toBeNull())
    expect(screen.getByRole('button', { name: 'Iniciar sesión' })).toBeTruthy()
  })

  it('filtra los productos al elegir una categoría', async () => {
    render(<App />)
    await screen.findByText('2 prendas seleccionadas')

    fireEvent.click(screen.getByRole('button', { name: 'Poleras' }))

    expect(screen.getByText('1 prendas seleccionadas')).toBeTruthy()
    expect(screen.getByText('Polera de prueba')).toBeTruthy()
    expect(screen.queryByText('Chaqueta de prueba')).toBeNull()
  })

  it('busca productos por texto sin distinguir mayúsculas ni tildes', async () => {
    render(<App />)
    await screen.findByText('Chaqueta de prueba')
    fireEvent.change(screen.getByRole('searchbox', { name: /Buscar productos/i }), { target: { value: 'chaqueta' } })

    expect(screen.getByText('1 prendas seleccionadas')).toBeTruthy()
    expect(screen.getByText('Chaqueta de prueba')).toBeTruthy()
    expect(screen.queryByText('Polera de prueba')).toBeNull()
  })

  it('agrega una prenda y actualiza la bolsa', async () => {
    render(<App />)
    await screen.findByText('Chaqueta de prueba')

    fireEvent.click(screen.getAllByRole('button', { name: 'Añadir' })[0])

    expect(screen.getByRole('status').textContent).toContain('Prenda agregada')
    expect(screen.getByLabelText('Abrir bolsa de compras, 1 prenda')).toBeTruthy()
  })

  it('exige iniciar sesión como cliente antes de continuar al checkout', async () => {
    render(<App />)
    await screen.findByText('Chaqueta de prueba')
    fireEvent.click(screen.getAllByRole('button', { name: 'Añadir' })[0])
    fireEvent.click(screen.getByLabelText('Abrir bolsa de compras, 1 prenda'))
    fireEvent.click(screen.getByRole('button', { name: /Revisar compra/i }))

    expect(await screen.findByRole('dialog', { name: /Bienvenido/i })).toBeTruthy()
    expect(screen.getByText(/Inicia sesión o crea una cuenta de cliente/i)).toBeTruthy()
    expect(screen.queryByRole('dialog', { name: /¿A dónde lo enviamos/i })).toBeNull()
  })

  it('recupera la sesión guardada y muestra el perfil del cliente y su historial de boletas', async () => {
    iniciarSesionGuardada(clienteDePrueba)
    boletasApi = [{
      id: '665f000000000000000000b1',
      numero: 42,
      nombreCliente: clienteDePrueba.nombre,
      estado: 'PENDIENTE_PAGO',
      fechaCreacion: '2026-10-20T12:00:00Z',
      comunaEnvio: clienteDePrueba.comuna,
      regionEnvio: clienteDePrueba.region,
      detalles: [{ productoId: productosDePrueba[0].id, nombreProducto: 'Chaqueta de prueba', cantidad: 1, totalLinea: 25000 }],
      total: 27000
    }]
    render(<App />)

    fireEvent.click(await screen.findByRole('button', { name: 'Mi cuenta' }))
    expect(await screen.findByDisplayValue(clienteDePrueba.correo)).toBeTruthy()
    expect(screen.getByDisplayValue(clienteDePrueba.direccion)).toBeTruthy()

    fireEvent.click(screen.getByRole('tab', { name: /Mis pedidos/i }))
    expect(await screen.findByText('Pedido #42')).toBeTruthy()
    expect(screen.getByText('Pendiente de pago')).toBeTruthy()
    expect(screen.getAllByText(/Chaqueta de prueba/).length).toBe(2)

    // Cada petición protegida lleva el token en la cabecera Authorization
    const llamadaBoletas = window.fetch.calls.allArgs().find(([url]) => url === '/api/v1/boletas/mias')
    expect(llamadaBoletas[1].headers.Authorization).toBe('Bearer token-acceso-prueba')
  })

  it('muestra al vendedor el panel en solo lectura, sin dashboard ni acciones de edición', async () => {
    iniciarSesionGuardada({ ...clienteDePrueba, correo: 'vendedor@example.test', rol: 'VENDEDOR' })
    render(<App />)

    fireEvent.click((await screen.findAllByRole('button', { name: 'Administrar' }))[0])
    expect(await screen.findByRole('dialog', { name: /Administrar catálogo/i })).toBeTruthy()
    expect(screen.queryByRole('button', { name: 'Dashboard' })).toBeNull()
    expect(screen.getByRole('button', { name: 'Catálogo' })).toBeTruthy()
    expect(screen.getByRole('button', { name: /Pedidos/ })).toBeTruthy()
    expect(screen.queryByText('Agregar una prenda')).toBeNull()
    expect(screen.queryByRole('button', { name: 'Guardar stock' })).toBeNull()
    expect(screen.queryByRole('button', { name: /^Eliminar/ })).toBeNull()

    fireEvent.click(screen.getAllByRole('button', { name: 'Ver detalle' }).at(-1))
    expect(screen.getByText(/Precio final/)).toBeTruthy()
    expect(window.fetch.calls.allArgs().some(([url]) => url === '/api/v1/admin/resumen')).toBeFalse()
  })

  it('rechaza en la pestaña Cliente una cuenta del personal y no guarda los tokens', async () => {
    window.fetch.and.callFake((url, options = {}) => {
      if (url === '/api/v1/productos') return respuestaJson(listaHal('productos', productosDePrueba))
      if (url === '/api/v1/auth/login' && options.method === 'POST') {
        return respuestaJson({ tokenAcceso: 'a', tokenRefresco: 'r', tipoToken: 'Bearer', usuario: { ...clienteDePrueba, rol: 'ADMIN' } })
      }
      return respuestaJson(errorApi('No encontrado', 'Ruta no configurada en la prueba.'), 404)
    })
    render(<App />)
    await screen.findByText('Chaqueta de prueba')
    fireEvent.click(screen.getByRole('button', { name: 'Iniciar sesión' }))
    fireEvent.change(screen.getByLabelText('Correo electrónico'), { target: { value: 'admin@example.test' } })
    fireEvent.change(screen.getByLabelText('Contraseña'), { target: { value: 'clave-segura-123' } })
    fireEvent.submit(document.querySelector('.login-dialog form'))

    expect(await screen.findByText(/Usa la pestaña Admin/)).toBeTruthy()
    expect(localStorage.getItem('urbanstyleTokenAcceso')).toBeNull()
  })

  it('muestra el estado vacío cuando un cliente nuevo no tiene boletas (HAL sin _embedded)', async () => {
    iniciarSesionGuardada(clienteDePrueba)
    boletasApi = []
    render(<App />)

    fireEvent.click(await screen.findByRole('button', { name: 'Mi cuenta' }))
    await screen.findByDisplayValue(clienteDePrueba.correo)
    fireEvent.click(screen.getByRole('tab', { name: /Mis pedidos \(0\)/i }))

    expect(await screen.findByText('Todavía no tienes compras registradas.')).toBeTruthy()
    expect(screen.queryByText(/No se pudo cargar tu cuenta/)).toBeNull()
  })

  it('muestra la descripción del error que envía el backend', async () => {
    window.fetch.and.callFake((url, options = {}) => {
      if (url === '/api/v1/productos') return respuestaJson(listaHal('productos', productosDePrueba))
      if (url === '/api/v1/auth/login' && options.method === 'POST') {
        return respuestaJson(errorApi('No autenticado', 'Correo o contraseña incorrectos.'), 401)
      }
      return respuestaJson(errorApi('No encontrado', 'Ruta no configurada en la prueba.'), 404)
    })
    render(<App />)
    await screen.findByText('Chaqueta de prueba')
    fireEvent.click(screen.getByRole('button', { name: 'Iniciar sesión' }))
    fireEvent.change(screen.getByLabelText('Correo electrónico'), { target: { value: 'cliente@example.test' } })
    fireEvent.change(screen.getByLabelText('Contraseña'), { target: { value: 'clave-incorrecta' } })
    fireEvent.submit(document.querySelector('.login-dialog form'))

    expect(await screen.findByText('Correo o contraseña incorrectos.')).toBeTruthy()
    expect(screen.queryByText('No autenticado')).toBeNull()
  })

  it('muestra errores accesibles y no envía el login si los datos son inválidos', async () => {
    render(<App />)
    fireEvent.click(screen.getByRole('button', { name: 'Iniciar sesión' }))
    fireEvent.submit(document.querySelector('.login-dialog form'))

    expect(await screen.findByText(/Correo electrónico: Ingresa un correo/i)).toBeTruthy()
    expect(screen.getByLabelText('Correo electrónico').getAttribute('aria-invalid')).toBe('true')
    expect(screen.getByText(/Contraseña: La contraseña debe tener/i)).toBeTruthy()
    expect(window.fetch.calls.allArgs().filter(([, options]) => options?.method === 'POST').length).toBe(0)
  })

  it('presenta un mensaje claro cuando el servidor no responde', async () => {
    window.fetch.and.callFake(() => Promise.reject(new Error('Network failure')))
    render(<App />)

    await waitFor(() => {
      expect(screen.getByRole('alert').textContent).toContain('No pudimos conectar con UrbanStyle')
    })
  })
})
