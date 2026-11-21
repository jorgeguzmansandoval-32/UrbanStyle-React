import dotenv from 'dotenv'
import { MongoClient } from 'mongodb'
import { randomBytes, scryptSync } from 'node:crypto'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const serverDirectory = path.dirname(fileURLToPath(import.meta.url))
export const projectDirectory = path.resolve(serverDirectory, '..')
dotenv.config({ path: path.join(projectDirectory, '.env') })

if (!process.env.MONGODB_URI) throw new Error('Falta MONGODB_URI en .env')

const client = new MongoClient(process.env.MONGODB_URI)
await client.connect()

export const mongoDatabase = client.db(process.env.MONGODB_DB || 'urbanstyle')
export const products = mongoDatabase.collection('products')
export const adminUsers = mongoDatabase.collection('admin_users')
export const adminSessions = mongoDatabase.collection('admin_sessions')
export const customers = mongoDatabase.collection('customers')
export const customerSessions = mongoDatabase.collection('customer_sessions')
export const orders = mongoDatabase.collection('orders')
export const counters = mongoDatabase.collection('counters')

await Promise.all([
  products.createIndex({ id: 1 }, { unique: true }),
  adminUsers.createIndex({ email: 1 }, { unique: true }),
  customers.createIndex({ email: 1 }, { unique: true }),
  adminSessions.createIndex({ tokenHash: 1 }, { unique: true }),
  customerSessions.createIndex({ tokenHash: 1 }, { unique: true }),
  orders.createIndex({ id: 1 }, { unique: true })
])

export async function nextSequence(name) {
  const result = await counters.findOneAndUpdate(
    { _id: name },
    { $inc: { sequence: 1 } },
    { upsert: true, returnDocument: 'after' }
  )
  return result.sequence
}

const seedProducts = [
  ['Chaqueta Urban Fur', 'Chaqueta negra de corte urbano con cuello de textura y cierre frontal.', 45990, 12, 'Chaquetas', 15, '/catalogo-images/catalogo-chaqueta-fur.jpg'],
  ['Chaqueta Racing Black', 'Chaqueta bomber negra con gráfica deportiva y detalles reflectantes.', 59990, 8, 'Chaquetas', 10, '/catalogo-images/catalogo-chaqueta-racing.jpg'],
  ['Cortaviento Tech Grey', 'Cortaviento ligero gris con paneles contrastantes y silueta técnica.', 49990, 15, 'Cortavientos', 0, '/catalogo-images/catalogo-cortaviento-tech.jpg'],
  ['Jeans Ripped Black', 'Jeans negros de corte relajado con detalles desgastados y cadenas.', 39990, 10, 'Pantalones', 20, '/catalogo-images/catalogo-jeans-ripped.jpg'],
  ['Cargo Utility Grey', 'Pantalón cargo gris de inspiración utilitaria para un fit urbano.', 44990, 6, 'Pantalones', 0, '/catalogo-images/catalogo-pantalon-cargo.jpg'],
  ['Polerón Street X White', 'Polerón blanco de manga larga con un gráfico urbano en negro en la espalda.', 24990, 8, 'Polerones', 0, '/catalogo-images/poleron-street-x-white.jpg'],
  ['Polera Bear Street Black', 'Polera negra de corte urbano con un llamativo gráfico de oso en la espalda.', 29990, 8, 'Poleras', 0, '/catalogo-images/polera-bear-black.jpg'],
  ['Sweater Knit Supreme Cream', 'Sweater tejido color crema con cuello alto y diseño gráfico en la espalda.', 79990, 8, 'Polerones', 0, '/catalogo-images/sweater-knit-supreme-cream.webp'],
  ['Polerón DC Urban Grey', 'Polerón urbano gris de cuello amplio con capas y detalles negros.', 54990, 8, 'Polerones', 0, '/catalogo-images/poleron-dc-urban-grey.webp'],
  ['Polera Polo York Black', 'Polera negra tipo polo con cuello blanco y gráfico urbano bordado.', 34990, 8, 'Poleras', 0, '/catalogo-images/polera-polo-york-black.webp'],
  ['Mochila Urban Utility Black', 'Mochila negra de estilo urbano con compartimentos y correas ajustables.', 39990, 8, 'Accesorios', 0, '/catalogo-images/mochila-urban-utility-black.webp']
]

if (await products.countDocuments() === 0) {
  await products.insertMany(seedProducts.map(([name, description, price, stock, category, discountPercent, image], index) => ({
    id: index + 1,
    name,
    description,
    price,
    stock,
    category,
    discountPercent,
    image,
    createdAt: new Date()
  })))
  await counters.updateOne({ _id: 'products' }, { $set: { sequence: seedProducts.length } }, { upsert: true })
}

export async function ensureAdminCredentials(email, password) {
  const normalizedEmail = email.trim().toLowerCase()
  const existing = await adminUsers.findOne({})
  const salt = randomBytes(16).toString('hex')
  const passwordHash = scryptSync(password, salt, 64).toString('hex')

  if (existing) {
    await adminUsers.updateOne(
      { _id: existing._id },
      { $set: { email: normalizedEmail, passwordHash, passwordSalt: salt, updatedAt: new Date() } }
    )
    await adminSessions.deleteMany({})
    return
  }

  await adminUsers.insertOne({
    id: 1,
    email: normalizedEmail,
    passwordHash,
    passwordSalt: salt,
    updatedAt: new Date()
  })
}

export function publicCustomer(customer) {
  return {
    id: customer.id,
    email: customer.email,
    name: customer.name,
    phone: customer.phone,
    address: customer.address,
    address2: customer.address2,
    city: customer.city,
    region: customer.region
  }
}

export async function closeDatabase() {
  await client.close()
}
