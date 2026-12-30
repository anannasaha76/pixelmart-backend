import { MongoClient } from "mongodb"
import "dotenv/config"

const uri =
  process.env.MONGODB_URI ||
  process.env.BETTER_AUTH_DB_URI ||
  `mongodb+srv://${process.env.DB_USER}:${process.env.DB_PASSWORD}@cluster0.ohhbrll.mongodb.net/`

const dbName = process.env.MONGODB_DB_NAME || "pixelmartdb"

const client = new MongoClient(uri)
let dbInstance = null
let indexesEnsured = false

export async function connectToMongoDB() {
  if (!dbInstance) {
    await client.connect()
    dbInstance = client.db(dbName)
    console.log(`Connected to MongoDB (${dbName})`)
  }

  if (!indexesEnsured) {
    indexesEnsured = true
    await ensureIndexes(dbInstance).catch((err) => {
      console.error("Failed to ensure MongoDB indexes:", err)
    })
  }

  return dbInstance
}

export function getDB() {
  if (!dbInstance) {
    throw new Error("Database not initialized. Call connectToMongoDB() first.")
  }
  return dbInstance
}

async function ensureIndexes(db) {
  await Promise.all([
    db.collection("orders").createIndex({ buyerId: 1, createdAt: -1 }),
    db.collection("orders").createIndex({ paymentStatus: 1, createdAt: -1 }),
    db.collection("reviews").createIndex({ buyerId: 1, createdAt: -1 }),
    db.collection("reviews").createIndex({ productId: 1, createdAt: -1 }),
    db
      .collection("products")
      .createIndex({ status: 1, category: 1, totalSales: -1 }),
  ])
}
