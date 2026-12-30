import express from "express"
import cors from "cors"
import { ObjectId } from "mongodb"
import "dotenv/config"

import { connectToMongoDB, getDB } from "./config/db.js"
import { verifyBuyer, verifyToken } from "./middleware/auth.js"
import buyerRoutes from "./modules/buyer/buyer.routes.js"

const app = express()
const port = process.env.PORT || 5000

const allowedOrigins = (
  process.env.FRONTEND_URL || "http://localhost:3000"
)
  .split(",")
  .map((origin) => origin.trim())

app.use(
  cors({
    origin: allowedOrigins,
    credentials: true,
  })
)
app.use(express.json())

await connectToMongoDB()

app.get("/", (req, res) => {
  res.json({ status: "ok", service: "PixelMart API" })
})

// Buyer Purchases endpoints (written in index.js)
app.get("/api/buyer/purchases", verifyToken, verifyBuyer, async (req, res) => {
  try {
    const buyerId = req.user.id
    const db = getDB()

    const orders = await db
      .collection("orders")
      .find({ buyerId })
      .sort({ createdAt: -1 })
      .toArray()

    const formatted = orders.map((order) => ({
      id: order._id.toString(),
      orderNumber: order.orderNumber || order._id.toString(),
      createdAt: order.createdAt || null,
      items: Array.isArray(order.items)
        ? order.items.map((item) => ({
            productId: item.productId || "",
            name: item.name || "Digital Product",
            thumbnail: item.thumbnail || null,
            price: Number(item.price ?? 0),
            fileType: item.fileType || "ZIP",
            fileSize: item.fileSize || "—",
          }))
        : [],
      subtotal: Number(order.subtotal ?? order.totalAmount ?? 0),
      discount: Number(order.discount ?? 0),
      totalAmount: Number(order.totalAmount ?? 0),
      paymentStatus: order.paymentStatus || "Pending",
      orderStatus: order.orderStatus || "Processing",
      paymentGateway: order.paymentGateway || "Stripe",
      transactionId: order.transactionId || "—",
      paidAt: order.paidAt || null,
    }))

    return res.json({ orders: formatted })
  } catch (err) {
    console.error("GET /api/buyer/purchases error:", err)
    return res.status(500).json({ error: "Failed to load buyer purchases" })
  }
})

app.get(
  "/api/buyer/purchases/:orderId",
  verifyToken,
  verifyBuyer,
  async (req, res) => {
    try {
      const buyerId = req.user.id
      const { orderId } = req.params
      const db = getDB()

      const filter = ObjectId.isValid(orderId)
        ? { _id: new ObjectId(orderId), buyerId }
        : { orderNumber: orderId, buyerId }

      const order = await db.collection("orders").findOne(filter)

      if (!order) {
        return res.status(404).json({ error: "Order not found" })
      }

      return res.json({
        order: {
          id: order._id.toString(),
          orderNumber: order.orderNumber || order._id.toString(),
          createdAt: order.createdAt || null,
          items: Array.isArray(order.items)
            ? order.items.map((item) => ({
                productId: item.productId || "",
                name: item.name || "Digital Product",
                thumbnail: item.thumbnail || null,
                price: Number(item.price ?? 0),
                fileType: item.fileType || "ZIP",
                fileSize: item.fileSize || "—",
              }))
            : [],
          subtotal: Number(order.subtotal ?? order.totalAmount ?? 0),
          discount: Number(order.discount ?? 0),
          totalAmount: Number(order.totalAmount ?? 0),
          paymentStatus: order.paymentStatus || "Pending",
          orderStatus: order.orderStatus || "Processing",
          paymentGateway: order.paymentGateway || "Stripe",
          transactionId: order.transactionId || "—",
          paidAt: order.paidAt || null,
        },
      })
    } catch (err) {
      console.error("GET /api/buyer/purchases/:orderId error:", err)
      return res.status(500).json({ error: "Failed to load order details" })
    }
  }
)

app.use("/api/buyer", buyerRoutes)

app.listen(port, () => {
  console.log(`PixelMart backend listening on port ${port}`)
})
