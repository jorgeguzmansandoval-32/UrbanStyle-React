import express from 'express'
import multer from 'multer'
import fs from 'node:fs'
import path from 'node:path'
import {
  createHash,
  randomBytes,
  scryptSync,
  timingSafeEqual
} from 'node:crypto'
import { fileURLToPath } from 'node:url'
import {
  products,
  adminUsers,
  adminSessions,
  customers,
  customerSessions,
  orders,
  ensureAdminCredentials,
  publicCustomer,
  projectDirectory,
  nextSequence,
  closeDatabase
} from './db.js'

const serverDirectory = path.dirname(fileURLToPath(import.meta.url))
const uploadDirectory = path.join(serverDirectory, 'uploads')
fs.mkdirSync(uploadDirectory, { recursive: true })

const envPath = path.join(projectDirectory, '.env')
const port = Number(process.env.PORT) || 8081
const sessionDurationMs = 8 * 60 * 60 * 1000
const adminEmail = (process.env.ADMIN_EMAIL || 'admin@urbanstyle.cl').trim().toLowerCase()
let adminPassword = process.env.ADMIN_PASSWORD?.trim()

if (!adminPassword) {
  adminPassword = randomBytes(18).toString('base64url')
  const current = fs.existsSync(envPath) ? fs.readFileSync(envPath, 'utf8') : ''
  fs.writeFileSync(envPath, `${current.trim()}${current.trim() ? '\n' : ''}ADMIN_PASSWORD=${adminPassword}\n`, { mode: 0o600 })
  process.env.ADMIN_PASSWORD = adminPassword
}

await ensureAdminCredentials(adminEmail, adminPassword)

const app = express()
app.disable('x-powered-by')
app.use((request, response, next) => {
  response.setHeader('X-Content-Type-Options', 'nosniff')
  response.setHeader('Referrer-Policy', 'same-origin')
  response.setHeader('X-Frame-Options', 'DENY')
  next()
})
app.use(express.json({ limit: '1mb' }))
app.use('/uploads', express.static(uploadDirectory, { fallthrough: false, maxAge: '1d' }))
app.use('/catalogo-images', express.static(path.join(projectDirectory, 'src', 'Imagen'), { maxAge: '1d' }))

const upload = multer({
  storage: multer.diskStorage({
    destination: uploadDirectory,
    filename: (_request, file, callback) => {
      const extensions = { 'image/jpeg': '.jpg', 'image/png': '.png', 'image/webp': '.webp', 'image/avif': '.avif' }
      callback(null, `${randomBytes(16).toString('hex')}${extensions[file.mimetype] || ''}`)
    }
  }),
  limits: { fileSize: 5 * 1024 * 1024, files: 1 },
  fileFilter: (_request, file, callback) => {
    if (!['image/jpeg', 'image/png', 'image/webp', 'image/avif'].includes(file.mimetype)) {
      callback(new Error('La imagen debe estar en formato JPG, PNG, WEBP o AVIF.'))
      return
    }
    callback(null, true)
  }
})

function hashToken(token) {
  return createHash('sha256').update(token).digest('hex')
}

function getCookie(request, name) {
  const header = request.headers.cookie || ''
  const value = header.split(';').map((item) => item.trim()).find((item) => item.startsWith(`${name}=`))
  return value ? decodeURIComponent(value.slice(name.length + 1)) : ''
}

function setSessionCookie(response, name, token) {
  response.setHeader('Set-Cookie', `${name}=${encodeURIComponent(token)}; HttpOnly; SameSite=Strict; Path=/api; Max-Age=${sessionDurationMs / 1000}${process.env.NODE_ENV === 'production' ? '; Secure' : ''}`)
}

function removeSessionCookie(response, name) {
  response.setHeader('Set-Cookie', `${name}=; HttpOnly; SameSite=Strict; Path=/api; Max-Age=0`)
}

async function requireAdmin(request, response, next) {
  const token = getCookie(request, 'urbanstyle_admin')
  if (token.length !== 64) return response.status(401).json({ error: 'Debes iniciar sesión como administrador.' })
  const session = await adminSessions.findOne({ tokenHash: hashToken(token), expiresAt: { $gt: Date.now() } })
  if (!session) return response.status(401).json({ error: 'La sesión de administrador expiró. Inicia sesión nuevamente.' })
  request.admin = await adminUsers.findOne({ id: session.adminId })
  if (!request.admin) return response.status(401).json({ error: 'La sesión de administrador expiró. Inicia sesión nuevamente.' })
  next()
}

async function requireCustomer(request, response, next) {
  const token = getCookie(request, 'urbanstyle_customer')
  if (token.length !== 64) return response.status(401).json({ error: 'Debes iniciar sesión como cliente para continuar.' })
  const session = await customerSessions.findOne({ tokenHash: hashToken(token), expiresAt: { $gt: Date.now() } })
  if (!session) return response.status(401).json({ error: 'Debes iniciar sesión como cliente para continuar.' })
  request.customer = await customers.findOne({ id: session.customerId })
  if (!request.customer) return response.status(401).json({ error: 'Debes iniciar sesión como cliente para continuar.' })
  next()
}

function validarProducto(body) {
  const name = typeof body.name === 'string' ? body.name.trim() : ''
  const description = typeof body.description === 'string' ? body.description.trim() : ''
  const category = typeof body.category === 'string' ? body.category.trim() : ''
  const price = Number(body.price)
  const stock = Number(body.stock)
  const discountPercent = Number(body.discountPercent || 0)
  const allowed = ['Chaquetas', 'Cortavientos', 'Polerones', 'Pantalones', 'Poleras', 'Accesorios']
  if (!name || name.length > 80) throw new Error('El nombre es obligatorio y debe tener hasta 80 caracteres.')
  if (!description || description.length > 500) throw new Error('La descripción es obligatoria y debe tener hasta 500 caracteres.')
  if (!allowed.includes(category)) throw new Error('Selecciona una categoría válida.')
  if (!Number.isSafeInteger(price) || price < 1) throw new Error('El precio debe ser un entero mayor a cero.')
  if (!Number.isSafeInteger(stock) || stock < 0) throw new Error('El stock debe ser un entero igual o mayor a cero.')
  if (!Number.isInteger(discountPercent) || discountPercent < 0 || discountPercent > 70) throw new Error('El descuento debe ser un entero entre 0 y 70.')
  return { name, description, price, stock, category, discountPercent }
}

function productWithImage(body, file, existingImage = '') {
  return { ...validarProducto(body), image: file ? `/uploads/${file.filename}` : existingImage }
}

function removeUploadedImage(image) {
  if (!image?.startsWith('/uploads/')) return
  const filePath = path.join(uploadDirectory, path.basename(image))
  if (fs.existsSync(filePath)) fs.unlinkSync(filePath)
}

function customerPasswordHash(password, salt) {
  return scryptSync(password, salt, 64).toString('hex')
}

app.get('/api/health', (_request, response) => response.json({ status: 'ok', service: 'UrbanStyle API', database: 'MongoDB Atlas' }))

app.get('/api/products', async (_request, response) => {
  const result = await products.find({}, { projection: { _id: 0 } }).sort({ id: 1 }).toArray()
  response.json(result)
})

app.post('/api/auth/login', async (request, response) => {
  const email = typeof request.body?.email === 'string' ? request.body.email.trim().toLowerCase() : ''
  const password = typeof request.body?.password === 'string' ? request.body.password : ''
  const admin = await adminUsers.findOne({ email })
  if (!admin || !password) return response.status(401).json({ error: 'Correo o contraseña incorrectos.' })
  const passwordHash = scryptSync(password, admin.passwordSalt, 64)
  const storedHash = Buffer.from(admin.passwordHash, 'hex')
  if (storedHash.length !== passwordHash.length || !timingSafeEqual(storedHash, passwordHash)) {
    return response.status(401).json({ error: 'Correo o contraseña incorrectos.' })
  }
  const token = randomBytes(32).toString('hex')
  await adminSessions.insertOne({ tokenHash: hashToken(token), adminId: admin.id, expiresAt: Date.now() + sessionDurationMs })
  setSessionCookie(response, 'urbanstyle_admin', token)
  response.json({ user: { email: admin.email, role: 'admin' } })
})

app.get('/api/auth/me', requireAdmin, (request, response) => response.json({ user: { email: request.admin.email, role: 'admin' } }))

app.post('/api/auth/logout', async (request, response) => {
  const token = getCookie(request, 'urbanstyle_admin')
  if (token.length === 64) await adminSessions.deleteMany({ tokenHash: hashToken(token) })
  removeSessionCookie(response, 'urbanstyle_admin')
  response.status(204).end()
})

app.post('/api/customers/register', async (request, response) => {
  const body = request.body || {}
  const name = typeof body.name === 'string' ? body.name.trim() : ''
  const email = typeof body.email === 'string' ? body.email.trim().toLowerCase() : ''
  const password = typeof body.password === 'string' ? body.password : ''
  const phone = typeof body.phone === 'string' ? body.phone.trim() : ''
  const address = typeof body.address === 'string' ? body.address.trim() : ''
  const address2 = typeof body.address2 === 'string' ? body.address2.trim() : ''
  const city = typeof body.city === 'string' ? body.city.trim() : ''
  const region = typeof body.region === 'string' ? body.region.trim() : ''
  if (!name || name.length > 100) return response.status(400).json({ error: 'Ingresa tu nombre (máximo 100 caracteres).' })
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || email.length > 254) return response.status(400).json({ error: 'Ingresa un correo electrónico válido.' })
  if (password.length < 8 || password.length > 200) return response.status(400).json({ error: 'La contraseña debe tener entre 8 y 200 caracteres.' })
  if (!phone || !address || !city || !region) return response.status(400).json({ error: 'Completa teléfono, dirección, comuna y región.' })
  if (await customers.findOne({ email })) return response.status(409).json({ error: 'Ya existe una cuenta con ese correo electrónico.' })
  const salt = randomBytes(16).toString('hex')
  const customer = { id: await nextSequence('customers'), email, name, phone, address, address2, city, region, passwordHash: customerPasswordHash(password, salt), passwordSalt: salt, createdAt: new Date() }
  await customers.insertOne(customer)
  const token = randomBytes(32).toString('hex')
  await customerSessions.insertOne({ tokenHash: hashToken(token), customerId: customer.id, expiresAt: Date.now() + sessionDurationMs })
  setSessionCookie(response, 'urbanstyle_customer', token)
  response.status(201).json({ user: { ...publicCustomer(customer), role: 'customer' } })
})

app.post('/api/customers/login', async (request, response) => {
  const email = typeof request.body?.email === 'string' ? request.body.email.trim().toLowerCase() : ''
  const password = typeof request.body?.password === 'string' ? request.body.password : ''
  const customer = await customers.findOne({ email })
  if (!customer || !password) return response.status(401).json({ error: 'Correo o contraseña incorrectos.' })
  const submitted = Buffer.from(customerPasswordHash(password, customer.passwordSalt), 'hex')
  const stored = Buffer.from(customer.passwordHash, 'hex')
  if (submitted.length !== stored.length || !timingSafeEqual(submitted, stored)) return response.status(401).json({ error: 'Correo o contraseña incorrectos.' })
  const token = randomBytes(32).toString('hex')
  await customerSessions.insertOne({ tokenHash: hashToken(token), customerId: customer.id, expiresAt: Date.now() + sessionDurationMs })
  setSessionCookie(response, 'urbanstyle_customer', token)
  response.json({ user: { ...publicCustomer(customer), role: 'customer' } })
})

app.get('/api/customers/me', requireCustomer, (request, response) => response.json({ user: { ...publicCustomer(request.customer), role: 'customer' } }))

app.put('/api/customers/me', requireCustomer, async (request, response) => {
  const body = request.body || {}
  const fields = ['name', 'phone', 'address', 'address2', 'city', 'region'].map((key) => typeof body[key] === 'string' ? body[key].trim() : '')
  const [name, phone, address, address2, city, region] = fields
  if (!name || name.length > 100 || !phone || phone.length > 30 || !address || address.length > 180 || address2.length > 180 || !city || city.length > 100 || !region || region.length > 100) {
    return response.status(400).json({ error: 'Revisa nombre, teléfono y datos de envío; hay campos vacíos o demasiado largos.' })
  }
  await customers.updateOne({ id: request.customer.id }, { $set: { name, phone, address, address2, city, region } })
  const updated = await customers.findOne({ id: request.customer.id })
  response.json({ user: { ...publicCustomer(updated), role: 'customer' } })
})

app.get('/api/customers/orders', requireCustomer, async (request, response) => {
  const result = await orders.find({ customerId: request.customer.id }).sort({ id: -1 }).limit(100).toArray()
  response.json(result.map(({ _id, ...order }) => order))
})

app.post('/api/customers/logout', async (request, response) => {
  const token = getCookie(request, 'urbanstyle_customer')
  if (token.length === 64) await customerSessions.deleteMany({ tokenHash: hashToken(token) })
  removeSessionCookie(response, 'urbanstyle_customer')
  response.status(204).end()
})

app.post('/api/orders', requireCustomer, async (request, response) => {
  const details = request.body?.shippingDetails || {}
  const items = request.body?.items
  const name = typeof details.name === 'string' ? details.name.trim() : ''
  const phone = typeof details.phone === 'string' ? details.phone.trim() : ''
  const address = typeof details.address === 'string' ? details.address.trim() : ''
  const address2 = typeof details.address2 === 'string' ? details.address2.trim() : ''
  const city = typeof details.city === 'string' ? details.city.trim() : ''
  const region = typeof details.region === 'string' ? details.region.trim() : ''
  const notes = typeof details.notes === 'string' ? details.notes.trim() : ''
  if (!name || name.length > 100 || !phone || phone.length > 30 || !address || address.length > 180 || address2.length > 180 || !city || city.length > 100 || !region || region.length > 100 || notes.length > 300) {
    return response.status(400).json({ error: 'Revisa nombre, teléfono y dirección de envío.' })
  }
  if (!Array.isArray(items) || items.length === 0 || items.length > 30) return response.status(400).json({ error: 'El pedido debe incluir entre 1 y 30 productos.' })
  try {
    const quantities = new Map()
    for (const item of items) {
      const id = Number(item?.id)
      const quantity = Number(item?.quantity)
      if (!Number.isSafeInteger(id) || !Number.isSafeInteger(quantity) || quantity < 1) throw new Error('El pedido contiene productos o cantidades no válidos.')
      quantities.set(id, (quantities.get(id) || 0) + quantity)
    }
    const orderItems = []
    for (const [id, quantity] of quantities) {
      const product = await products.findOne({ id })
      if (!product) throw new Error('Uno de los productos ya no está disponible.')
      if (quantity > product.stock) throw new Error(`Stock insuficiente para ${product.name}.`)
      const discountPercent = Number(product.discountPercent || 0)
      const price = Math.round(product.price * (1 - discountPercent / 100))
      orderItems.push({ id, name: product.name, quantity, originalPrice: product.price, discountPercent, price, lineTotal: price * quantity })
      await products.updateOne({ id, stock: { $gte: quantity } }, { $inc: { stock: -quantity } })
    }
    const subtotal = orderItems.reduce((sum, item) => sum + item.lineTotal, 0)
    const shipping = subtotal > 0 ? 2000 : 0
    const total = subtotal + shipping
    await customers.updateOne({ id: request.customer.id }, { $set: { name, phone, address, address2, city, region } })
    const id = await nextSequence('orders')
    await orders.insertOne({
      id, customerId: request.customer.id, customerName: name, customerEmail: request.customer.email,
      customerPhone: phone, shippingAddress: address, shippingAddress2: address2, shippingCity: city,
      shippingRegion: region, shippingNotes: notes, items: orderItems, subtotal, shipping, total,
      status: 'pending_payment', createdAt: new Date()
    })
    response.status(201).json({ order: { id, status: 'pending_payment', items: orderItems, subtotal, shipping, total } })
  } catch (error) {
    response.status(400).json({ error: error.message })
  }
})

app.get('/api/admin/dashboard', requireAdmin, async (_request, response) => {
  const allProducts = await products.find({}, { projection: { price: 1, stock: 1 } }).toArray()
  response.json({
    products: allProducts.length,
    stockUnits: allProducts.reduce((sum, item) => sum + item.stock, 0),
    lowStock: allProducts.filter((item) => item.stock < 5).length,
    inventoryValue: allProducts.reduce((sum, item) => sum + item.price * item.stock, 0),
    pendingOrders: await orders.countDocuments({ status: 'pending_payment' }),
    customers: await customers.countDocuments()
  })
})

app.get('/api/admin/orders', requireAdmin, async (_request, response) => {
  const result = await orders.find({}).sort({ id: -1 }).limit(100).toArray()
  response.json(result.map(({ _id, ...order }) => order))
})

app.post('/api/products', requireAdmin, upload.single('image'), async (request, response) => {
  try {
    const product = productWithImage(request.body, request.file)
    const id = await nextSequence('products')
    const created = { id, ...product, createdAt: new Date() }
    await products.insertOne(created)
    const { _id, ...publicProduct } = created
    response.status(201).json(publicProduct)
  } catch (error) {
    if (request.file) removeUploadedImage(`/uploads/${request.file.filename}`)
    response.status(400).json({ error: error.message })
  }
})

app.put('/api/products/:id', requireAdmin, upload.single('image'), async (request, response) => {
  try {
    const id = Number(request.params.id)
    const existing = await products.findOne({ id })
    if (!existing) {
      if (request.file) removeUploadedImage(`/uploads/${request.file.filename}`)
      return response.status(404).json({ error: 'Producto no encontrado.' })
    }
    const product = productWithImage(request.body, request.file, existing.image)
    await products.updateOne({ id }, { $set: product })
    if (request.file && existing.image !== product.image) removeUploadedImage(existing.image)
    const updated = await products.findOne({ id })
    const { _id, ...publicProduct } = updated
    response.json(publicProduct)
  } catch (error) {
    if (request.file) removeUploadedImage(`/uploads/${request.file.filename}`)
    response.status(400).json({ error: error.message })
  }
})

app.delete('/api/products/:id', requireAdmin, async (request, response) => {
  const id = Number(request.params.id)
  const product = await products.findOne({ id })
  if (!product) return response.status(404).json({ error: 'Producto no encontrado.' })
  await products.deleteOne({ id })
  removeUploadedImage(product.image)
  response.status(204).end()
})

app.use('/api', (_request, response) => response.status(404).json({ error: 'Ruta de API no encontrada.' }))

const buildDirectory = path.join(projectDirectory, 'dist')
if (fs.existsSync(buildDirectory)) {
  app.use(express.static(buildDirectory))
  app.get(/.*/, (_request, response) => response.sendFile(path.join(buildDirectory, 'index.html')))
}

app.use((error, _request, response, _next) => {
  if (error instanceof multer.MulterError) {
    return response.status(400).json({ error: error.code === 'LIMIT_FILE_SIZE' ? 'La imagen no puede superar los 5 MB.' : 'No se pudo procesar el archivo de imagen.' })
  }
  response.status(500).json({ error: error.message || 'Error interno del servidor.' })
})

await adminSessions.deleteMany({ expiresAt: { $lte: Date.now() } })
await customerSessions.deleteMany({ expiresAt: { $lte: Date.now() } })

const server = app.listen(port, () => console.info(`UrbanStyle API disponible en http://localhost:${port}`))
process.on('SIGTERM', async () => {
  server.close()
  await closeDatabase()
})
