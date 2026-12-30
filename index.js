import express from "express"
import cors from "cors"
import crypto from "node:crypto"
import fs from "node:fs"
import path from "node:path"
import { fileURLToPath } from "node:url"
import multer from "multer"
import Stripe from "stripe"
import { ObjectId } from "mongodb"
import "dotenv/config"

import { connectToMongoDB, getDB } from "./config/db.js"
import {
  verifyAdmin,
  verifyBuyer,
  verifySeller,
  verifyToken,
} from "./middleware/auth.js"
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

const __filename = fileURLToPath(import.meta.url)
const __dirname = path.dirname(__filename)
const PRIVATE_UPLOADS_DIR = path.join(__dirname, "private_uploads")
fs.mkdirSync(PRIVATE_UPLOADS_DIR, { recursive: true })

const PERMITTED_FILE_TYPES = new Set([
  "ZIP",
  "RAR",
  "7Z",
  "PDF",
  "FIG",
  "PSD",
  "AI",
  "SKETCH",
  "PPTX",
  "DOCX",
  "XLSX",
  "MP4",
  "SVG",
  "PNG",
])

const MAX_PRODUCT_FILE_BYTES = 100 * 1024 * 1024 // 100 MB

const DEFAULT_CATEGORIES = [
  { name: "Website Templates", slug: "website-templates", isActive: true },
  { name: "UI Kits", slug: "ui-kits", isActive: true },
  { name: "Source Code Packages", slug: "source-code-packages", isActive: true },
  {
    name: "Graphics & Illustrations",
    slug: "graphics-illustrations",
    isActive: true,
  },
  { name: "E-Books & Guides", slug: "ebooks-guides", isActive: true },
  {
    name: "Presentation Templates",
    slug: "presentation-templates",
    isActive: true,
  },
  { name: "3D & Motion Assets", slug: "3d-motion-assets", isActive: true },
]

async function ensureDefaultCategories() {
  const db = getDB()
  const count = await db.collection("categories").countDocuments()
  if (count === 0) {
    await db.collection("categories").insertMany(
      DEFAULT_CATEGORIES.map((c) => ({
        ...c,
        createdAt: new Date().toISOString(),
      }))
    )
  }
}

await ensureDefaultCategories()

function formatFileSize(bytes) {
  if (bytes < 1024) return `${bytes} B`
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`
}

const privateProductStorage = multer.diskStorage({
  destination: (_req, _file, cb) => {
    cb(null, PRIVATE_UPLOADS_DIR)
  },
  filename: (_req, file, cb) => {
    const ext = path.extname(file.originalname).toLowerCase()
    const safeKey = `${crypto.randomUUID()}${ext}`
    cb(null, safeKey)
  },
})

const uploadPrivateProductFile = multer({
  storage: privateProductStorage,
  limits: { fileSize: MAX_PRODUCT_FILE_BYTES },
  fileFilter: (_req, file, cb) => {
    const ext = path.extname(file.originalname).replace(".", "").toUpperCase()
    if (!PERMITTED_FILE_TYPES.has(ext)) {
      return cb(
        new Error(
          `Unsupported file type ".${ext}". Allowed: ${Array.from(PERMITTED_FILE_TYPES).join(", ")}`
        )
      )
    }
    cb(null, true)
  },
})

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

async function recalculateProductRating(db, productId) {
  if (!productId) return
  const [agg] = await db
    .collection("reviews")
    .aggregate([
      { $match: { productId, status: { $ne: "Removed" } } },
      {
        $group: {
          _id: "$productId",
          averageRating: { $avg: "$rating" },
          reviewCount: { $sum: 1 },
        },
      },
    ])
    .toArray()

  const averageRating = agg ? Number(agg.averageRating.toFixed(2)) : 0
  const reviewCount = agg ? agg.reviewCount : 0

  const productFilter = ObjectId.isValid(productId)
    ? { _id: new ObjectId(productId) }
    : { id: productId }

  await db
    .collection("products")
    .updateOne(productFilter, { $set: { averageRating, reviewCount } })
}

// Buyer Reviews endpoints (written in index.js)
app.get("/api/buyer/reviews", verifyToken, verifyBuyer, async (req, res) => {
  try {
    const buyerId = req.user.id
    const db = getDB()

    const [reviews, paidOrders] = await Promise.all([
      db
        .collection("reviews")
        .find({ buyerId, status: { $ne: "Removed" } })
        .sort({ createdAt: -1 })
        .toArray(),
      db
        .collection("orders")
        .find({ buyerId, paymentStatus: "Paid" })
        .sort({ createdAt: -1 })
        .toArray(),
    ])

    const reviewedProductIds = new Set(reviews.map((r) => r.productId))
    const eligibleMap = new Map()

    for (const order of paidOrders) {
      if (!Array.isArray(order.items)) continue
      for (const item of order.items) {
        if (!item.productId || reviewedProductIds.has(item.productId)) continue
        if (!eligibleMap.has(item.productId)) {
          eligibleMap.set(item.productId, {
            productId: item.productId,
            name: item.name || "Digital Product",
            thumbnail: item.thumbnail || null,
            purchasedAt: order.createdAt || null,
          })
        }
      }
    }

    return res.json({
      reviews: reviews.map((r) => ({
        id: r._id.toString(),
        productId: r.productId,
        productName: r.productName || "Digital Product",
        productThumbnail: r.productThumbnail || null,
        rating: Number(r.rating ?? 5),
        comment: r.comment || "",
        createdAt: r.createdAt || null,
        updatedAt: r.updatedAt || null,
      })),
      eligibleProducts: Array.from(eligibleMap.values()),
    })
  } catch (err) {
    console.error("GET /api/buyer/reviews error:", err)
    return res.status(500).json({ error: "Failed to load reviews" })
  }
})

app.post("/api/buyer/reviews", verifyToken, verifyBuyer, async (req, res) => {
  try {
    const buyerId = req.user.id
    const { productId, rating, comment } = req.body || {}
    const numericRating = Number(rating)
    const trimmedComment = typeof comment === "string" ? comment.trim() : ""

    if (!productId || typeof productId !== "string") {
      return res.status(400).json({ error: "Please select a purchased product." })
    }
    if (!Number.isInteger(numericRating) || numericRating < 1 || numericRating > 5) {
      return res.status(400).json({ error: "Rating must be between 1 and 5." })
    }
    if (trimmedComment.length < 5) {
      return res
        .status(400)
        .json({ error: "Review comment must be at least 5 characters." })
    }

    const db = getDB()

    const paidOrder = await db.collection("orders").findOne({
      buyerId,
      paymentStatus: "Paid",
      "items.productId": productId,
    })

    if (!paidOrder) {
      return res.status(403).json({
        error: "You can only review products you have successfully purchased.",
      })
    }

    const existing = await db
      .collection("reviews")
      .findOne({ buyerId, productId })
    if (existing) {
      return res.status(409).json({
        error: "You have already reviewed this product. You can edit your existing review.",
      })
    }

    const matchedItem = (paidOrder.items || []).find(
      (item) => item.productId === productId
    )
    const now = new Date().toISOString()

    const doc = {
      buyerId,
      buyerName: req.user.name,
      buyerImage: req.user.image || null,
      productId,
      productName: matchedItem?.name || "Digital Product",
      productThumbnail: matchedItem?.thumbnail || null,
      rating: numericRating,
      comment: trimmedComment,
      createdAt: now,
      updatedAt: now,
    }

    const result = await db.collection("reviews").insertOne(doc)
    await recalculateProductRating(db, productId)

    return res.status(201).json({
      review: {
        id: result.insertedId.toString(),
        productId: doc.productId,
        productName: doc.productName,
        productThumbnail: doc.productThumbnail,
        rating: doc.rating,
        comment: doc.comment,
        createdAt: doc.createdAt,
        updatedAt: doc.updatedAt,
      },
    })
  } catch (err) {
    console.error("POST /api/buyer/reviews error:", err)
    return res.status(500).json({ error: "Failed to submit review" })
  }
})

app.patch(
  "/api/buyer/reviews/:reviewId",
  verifyToken,
  verifyBuyer,
  async (req, res) => {
    try {
      const buyerId = req.user.id
      const { reviewId } = req.params
      if (!ObjectId.isValid(reviewId)) {
        return res.status(400).json({ error: "Invalid review ID" })
      }

      const { rating, comment } = req.body || {}
      const numericRating = Number(rating)
      const trimmedComment = typeof comment === "string" ? comment.trim() : ""

      if (!Number.isInteger(numericRating) || numericRating < 1 || numericRating > 5) {
        return res.status(400).json({ error: "Rating must be between 1 and 5." })
      }
      if (trimmedComment.length < 5) {
        return res
          .status(400)
          .json({ error: "Review comment must be at least 5 characters." })
      }

      const db = getDB()
      const updatedAt = new Date().toISOString()

      const updated = await db.collection("reviews").findOneAndUpdate(
        { _id: new ObjectId(reviewId), buyerId },
        {
          $set: {
            rating: numericRating,
            comment: trimmedComment,
            updatedAt,
          },
        },
        { returnDocument: "after" }
      )

      if (!updated) {
        return res.status(404).json({ error: "Review not found" })
      }

      await recalculateProductRating(db, updated.productId)

      return res.json({
        review: {
          id: updated._id.toString(),
          productId: updated.productId,
          productName: updated.productName || "Digital Product",
          productThumbnail: updated.productThumbnail || null,
          rating: updated.rating,
          comment: updated.comment,
          createdAt: updated.createdAt || null,
          updatedAt: updated.updatedAt || null,
        },
      })
    } catch (err) {
      console.error("PATCH /api/buyer/reviews/:reviewId error:", err)
      return res.status(500).json({ error: "Failed to update review" })
    }
  }
)

app.delete(
  "/api/buyer/reviews/:reviewId",
  verifyToken,
  verifyBuyer,
  async (req, res) => {
    try {
      const buyerId = req.user.id
      const { reviewId } = req.params
      if (!ObjectId.isValid(reviewId)) {
        return res.status(400).json({ error: "Invalid review ID" })
      }

      const db = getDB()
      const deleted = await db
        .collection("reviews")
        .findOneAndDelete({ _id: new ObjectId(reviewId), buyerId })

      if (!deleted) {
        return res.status(404).json({ error: "Review not found" })
      }

      await recalculateProductRating(db, deleted.productId)

      return res.json({ deletedId: reviewId })
    } catch (err) {
      console.error("DELETE /api/buyer/reviews/:reviewId error:", err)
      return res.status(500).json({ error: "Failed to delete review" })
    }
  }
)

// Buyer Profile endpoints (written in index.js)
app.get("/api/buyer/profile", verifyToken, verifyBuyer, async (req, res) => {
  try {
    const db = getDB()
    const userIdFilter = ObjectId.isValid(req.user.id)
      ? { $or: [{ _id: new ObjectId(req.user.id) }, { id: req.user.id }] }
      : { id: req.user.id }

    const user = await db.collection("user").findOne(userIdFilter)
    if (!user) {
      return res.status(404).json({ error: "User not found" })
    }

    return res.json({
      profile: {
        id: user.id || user._id.toString(),
        name: user.name || "",
        email: user.email || "",
        image: user.image || "",
        phone: user.phone || "",
        bio: user.bio || "",
        role: user.role || "Buyer",
        status: user.status || "Active",
      },
    })
  } catch (err) {
    console.error("GET /api/buyer/profile error:", err)
    return res.status(500).json({ error: "Failed to load profile" })
  }
})

app.patch("/api/buyer/profile", verifyToken, verifyBuyer, async (req, res) => {
  try {
    // Only permit name, image, phone, bio; never allow role/status/email edits
    const { name, image, phone, bio } = req.body || {}
    const trimmedName = typeof name === "string" ? name.trim() : ""
    const trimmedImage = typeof image === "string" ? image.trim() : ""
    const trimmedPhone = typeof phone === "string" ? phone.trim() : ""
    const trimmedBio = typeof bio === "string" ? bio.trim() : ""

    if (trimmedName.length < 2) {
      return res
        .status(400)
        .json({ error: "Name must be at least 2 characters." })
    }

    if (trimmedImage) {
      try {
        const parsed = new URL(trimmedImage)
        if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
          return res.status(400).json({ error: "Invalid profile image URL." })
        }
      } catch {
        return res.status(400).json({ error: "Invalid profile image URL." })
      }
    }

    const db = getDB()
    const userIdFilter = ObjectId.isValid(req.user.id)
      ? { $or: [{ _id: new ObjectId(req.user.id) }, { id: req.user.id }] }
      : { id: req.user.id }

    const updated = await db.collection("user").findOneAndUpdate(
      userIdFilter,
      {
        $set: {
          name: trimmedName,
          image: trimmedImage || null,
          phone: trimmedPhone,
          bio: trimmedBio,
          updatedAt: new Date(),
        },
      },
      { returnDocument: "after" }
    )

    if (!updated) {
      return res.status(404).json({ error: "User not found" })
    }

    return res.json({
      profile: {
        id: updated.id || updated._id.toString(),
        name: updated.name || "",
        email: updated.email || "",
        image: updated.image || "",
        phone: updated.phone || "",
        bio: updated.bio || "",
        role: updated.role || "Buyer",
        status: updated.status || "Active",
      },
    })
  } catch (err) {
    console.error("PATCH /api/buyer/profile error:", err)
    return res.status(500).json({ error: "Failed to update profile" })
  }
})

// Seller Dashboard Overview endpoint (written in index.js)
app.get("/api/seller/overview", verifyToken, verifySeller, async (req, res) => {
  try {
    const sellerId = req.user.id
    const db = getDB()

    const [productStatsAgg, sellerProductIdsDoc, bestSellingProducts] =
      await Promise.all([
        db
          .collection("products")
          .aggregate([
            { $match: { sellerId } },
            {
              $group: {
                _id: null,
                totalProducts: { $sum: 1 },
                approvedProducts: {
                  $sum: {
                    $cond: [{ $eq: ["$status", "Approved"] }, 1, 0],
                  },
                },
                pendingProducts: {
                  $sum: {
                    $cond: [{ $eq: ["$status", "Pending"] }, 1, 0],
                  },
                },
                rejectedProducts: {
                  $sum: {
                    $cond: [{ $eq: ["$status", "Rejected"] }, 1, 0],
                  },
                },
                ratedCount: {
                  $sum: {
                    $cond: [{ $gt: [{ $ifNull: ["$reviewCount", 0] }, 0] }, 1, 0],
                  },
                },
                ratingSum: {
                  $sum: {
                    $cond: [
                      { $gt: [{ $ifNull: ["$reviewCount", 0] }, 0] },
                      { $ifNull: ["$averageRating", 0] },
                      0,
                    ],
                  },
                },
              },
            },
          ])
          .toArray(),

        db
          .collection("products")
          .find({ sellerId }, { projection: { _id: 1 } })
          .toArray(),

        db
          .collection("products")
          .aggregate([
            { $match: { sellerId } },
            { $sort: { totalSales: -1, createdAt: -1 } },
            { $limit: 5 },
            {
              $project: {
                _id: 0,
                id: { $toString: "$_id" },
                name: { $ifNull: ["$name", "Untitled Product"] },
                category: { $ifNull: ["$category", "Uncategorized"] },
                thumbnail: { $ifNull: ["$thumbnail", null] },
                price: { $ifNull: ["$price", 0] },
                totalSales: { $ifNull: ["$totalSales", 0] },
                averageRating: { $ifNull: ["$averageRating", 0] },
                status: { $ifNull: ["$status", "Pending"] },
              },
            },
          ])
          .toArray(),
      ])

    const sellerProductIds = sellerProductIdsDoc.map((p) => p._id.toString())
    const itemMatch =
      sellerProductIds.length > 0
        ? {
            $or: [
              { "items.sellerId": sellerId },
              { "items.productId": { $in: sellerProductIds } },
            ],
          }
        : { "items.sellerId": sellerId }

    const [salesAgg, monthlyAgg] = await Promise.all([
      db
        .collection("orders")
        .aggregate([
          { $match: { paymentStatus: "Paid" } },
          { $unwind: "$items" },
          { $match: itemMatch },
          {
            $group: {
              _id: null,
              totalSales: { $sum: { $ifNull: ["$items.quantity", 1] } },
              grossSales: {
                $sum: {
                  $multiply: [
                    { $ifNull: ["$items.price", 0] },
                    { $ifNull: ["$items.quantity", 1] },
                  ],
                },
              },
            },
          },
        ])
        .toArray(),

      db
        .collection("orders")
        .aggregate([
          { $match: { paymentStatus: "Paid", createdAt: { $ne: null } } },
          { $unwind: "$items" },
          { $match: itemMatch },
          {
            $addFields: {
              parsedDate: { $toDate: "$createdAt" },
            },
          },
          {
            $group: {
              _id: {
                $dateToString: { format: "%Y-%m", date: "$parsedDate" },
              },
              sales: { $sum: { $ifNull: ["$items.quantity", 1] } },
              grossSales: {
                $sum: {
                  $multiply: [
                    { $ifNull: ["$items.price", 0] },
                    { $ifNull: ["$items.quantity", 1] },
                  ],
                },
              },
            },
          },
          { $sort: { _id: 1 } },
          { $limit: 12 },
          {
            $project: {
              _id: 0,
              month: "$_id",
              sales: 1,
              grossSales: 1,
              earnings: { $multiply: ["$grossSales", 0.9] },
            },
          },
        ])
        .toArray(),
    ])

    const productStats = productStatsAgg[0] ?? {
      totalProducts: 0,
      approvedProducts: 0,
      pendingProducts: 0,
      rejectedProducts: 0,
      ratedCount: 0,
      ratingSum: 0,
    }

    const averageRating =
      productStats.ratedCount > 0
        ? Number((productStats.ratingSum / productStats.ratedCount).toFixed(2))
        : 0

    const salesStats = salesAgg[0] ?? { totalSales: 0, grossSales: 0 }
    const estimatedEarnings = Number((salesStats.grossSales * 0.9).toFixed(2))

    return res.json({
      stats: {
        totalProducts: productStats.totalProducts,
        approvedProducts: productStats.approvedProducts,
        pendingProducts: productStats.pendingProducts,
        rejectedProducts: productStats.rejectedProducts,
        totalSales: salesStats.totalSales,
        grossSales: Number(salesStats.grossSales.toFixed(2)),
        estimatedEarnings,
        averageRating,
      },
      monthlyStats: monthlyAgg,
      bestSellingProducts,
    })
  } catch (err) {
    console.error("GET /api/seller/overview error:", err)
    return res.status(500).json({ error: "Failed to load seller overview" })
  }
})

// Become a Seller endpoints (written in index.js)
app.get("/api/seller-applications/me", verifyToken, async (req, res) => {
  try {
    const db = getDB()
    const userIdFilter = ObjectId.isValid(req.user.id)
      ? { $or: [{ _id: new ObjectId(req.user.id) }, { id: req.user.id }] }
      : { id: req.user.id }

    const user = await db.collection("user").findOne(userIdFilter)
    if (!user) {
      return res.status(404).json({ error: "User not found" })
    }

    return res.json({
      role: user.role || "Buyer",
      application: user.sellerApplication || null,
    })
  } catch (err) {
    console.error("GET /api/seller-applications/me error:", err)
    return res
      .status(500)
      .json({ error: "Failed to load seller application status" })
  }
})

app.post(
  "/api/seller-applications",
  verifyToken,
  verifyBuyer,
  async (req, res) => {
    try {
      const {
        storeName,
        storeDescription,
        category,
        portfolioUrl,
        contactPhone,
      } = req.body || {}

      const trimmedStoreName =
        typeof storeName === "string" ? storeName.trim() : ""
      const trimmedDesc =
        typeof storeDescription === "string" ? storeDescription.trim() : ""
      const trimmedCategory =
        typeof category === "string" ? category.trim() : ""
      const trimmedPortfolio =
        typeof portfolioUrl === "string" ? portfolioUrl.trim() : ""
      const trimmedPhone =
        typeof contactPhone === "string" ? contactPhone.trim() : ""

      if (trimmedStoreName.length < 3) {
        return res
          .status(400)
          .json({ error: "Store Name must be at least 3 characters." })
      }
      if (trimmedDesc.length < 20) {
        return res
          .status(400)
          .json({ error: "Store Description must be at least 20 characters." })
      }
      if (!trimmedCategory) {
        return res
          .status(400)
          .json({ error: "Please select a primary asset category." })
      }
      if (trimmedPortfolio) {
        try {
          const parsed = new URL(trimmedPortfolio)
          if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
            return res
              .status(400)
              .json({ error: "Portfolio URL must start with http:// or https://." })
          }
        } catch {
          return res.status(400).json({ error: "Invalid Portfolio URL." })
        }
      }

      const db = getDB()
      const userIdFilter = ObjectId.isValid(req.user.id)
        ? { $or: [{ _id: new ObjectId(req.user.id) }, { id: req.user.id }] }
        : { id: req.user.id }

      const existingUser = await db.collection("user").findOne(userIdFilter)
      if (!existingUser) {
        return res.status(404).json({ error: "User not found" })
      }

      if (existingUser.sellerApplication?.status === "Pending") {
        return res.status(409).json({
          error: "You already have a pending seller application under review.",
        })
      }

      const application = {
        storeName: trimmedStoreName,
        storeDescription: trimmedDesc,
        category: trimmedCategory,
        portfolioUrl: trimmedPortfolio || null,
        contactPhone: trimmedPhone || null,
        status: "Pending",
        rejectionReason: null,
        submittedAt: new Date().toISOString(),
        reviewedAt: null,
        reviewedBy: null,
      }

      await db.collection("user").updateOne(userIdFilter, {
        $set: {
          sellerApplication: application,
          updatedAt: new Date(),
        },
      })

      return res.status(201).json({ application })
    } catch (err) {
      console.error("POST /api/seller-applications error:", err)
      return res
        .status(500)
        .json({ error: "Failed to submit seller application" })
    }
  }
)

// Admin Seller Applications endpoints (written in index.js)
app.get("/api/admin/sellers", verifyToken, verifyAdmin, async (req, res) => {
  try {
    const db = getDB()
    const applicants = await db
      .collection("user")
      .find({ sellerApplication: { $exists: true, $ne: null } })
      .sort({ "sellerApplication.submittedAt": -1 })
      .toArray()

    return res.json({
      applications: applicants.map((u) => ({
        userId: u.id || u._id.toString(),
        name: u.name || "",
        email: u.email || "",
        image: u.image || null,
        currentRole: u.role || "Buyer",
        ...u.sellerApplication,
      })),
    })
  } catch (err) {
    console.error("GET /api/admin/sellers error:", err)
    return res
      .status(500)
      .json({ error: "Failed to load seller applications" })
  }
})

app.patch(
  "/api/admin/sellers/:userId",
  verifyToken,
  verifyAdmin,
  async (req, res) => {
    try {
      const { userId } = req.params
      const { action, rejectionReason } = req.body || {}

      if (action !== "approve" && action !== "reject") {
        return res
          .status(400)
          .json({ error: "Action must be 'approve' or 'reject'." })
      }

      const trimmedReason =
        typeof rejectionReason === "string" ? rejectionReason.trim() : ""

      if (action === "reject" && trimmedReason.length < 5) {
        return res.status(400).json({
          error: "Please provide a rejection reason (at least 5 characters).",
        })
      }

      const db = getDB()
      const userIdFilter = ObjectId.isValid(userId)
        ? { $or: [{ _id: new ObjectId(userId) }, { id: userId }] }
        : { id: userId }

      const targetUser = await db.collection("user").findOne(userIdFilter)
      if (!targetUser || !targetUser.sellerApplication) {
        return res
          .status(404)
          .json({ error: "Seller application not found" })
      }

      const now = new Date().toISOString()
      const updateFields =
        action === "approve"
          ? {
              role: "Seller",
              "sellerApplication.status": "Approved",
              "sellerApplication.rejectionReason": null,
              "sellerApplication.reviewedAt": now,
              "sellerApplication.reviewedBy": req.user.id,
              updatedAt: new Date(),
            }
          : {
              "sellerApplication.status": "Rejected",
              "sellerApplication.rejectionReason": trimmedReason,
              "sellerApplication.reviewedAt": now,
              "sellerApplication.reviewedBy": req.user.id,
              updatedAt: new Date(),
            }

      const updated = await db
        .collection("user")
        .findOneAndUpdate(
          userIdFilter,
          { $set: updateFields },
          { returnDocument: "after" }
        )

      return res.json({
        application: {
          userId: updated.id || updated._id.toString(),
          name: updated.name || "",
          email: updated.email || "",
          image: updated.image || null,
          currentRole: updated.role || "Buyer",
          ...updated.sellerApplication,
        },
      })
    } catch (err) {
      console.error("PATCH /api/admin/sellers/:userId error:", err)
      return res
        .status(500)
        .json({ error: "Failed to process seller application" })
    }
  }
)

// Active Categories endpoint (written in index.js)
app.get("/api/categories/active", async (_req, res) => {
  try {
    const db = getDB()
    const categories = await db
      .collection("categories")
      .find({ isActive: true })
      .sort({ name: 1 })
      .toArray()

    return res.json({
      categories: categories.map((cat) => ({
        id: cat._id.toString(),
        name: cat.name,
        slug: cat.slug,
      })),
    })
  } catch (err) {
    console.error("GET /api/categories/active error:", err)
    return res.status(500).json({ error: "Failed to load active categories" })
  }
})

// Seller Private Product File Upload endpoint (written in index.js)
app.post(
  "/api/seller/products/upload",
  verifyToken,
  verifySeller,
  (req, res) => {
    uploadPrivateProductFile.single("file")(req, res, (err) => {
      if (err) {
        return res.status(400).json({
          error: err.message || "Failed to upload digital product file.",
        })
      }
      if (!req.file) {
        return res
          .status(400)
          .json({ error: "Please attach a digital product file." })
      }

      const ext = path
        .extname(req.file.originalname)
        .replace(".", "")
        .toUpperCase()

      return res.status(201).json({
        storageKey: req.file.filename,
        originalFileName: req.file.originalname,
        fileType: ext,
        fileSize: formatFileSize(req.file.size),
        sizeBytes: req.file.size,
      })
    })
  }
)

// Seller Add Product endpoint (written in index.js)
app.post("/api/seller/products", verifyToken, verifySeller, async (req, res) => {
  try {
    const {
      name,
      category,
      shortDescription,
      fullDescription,
      thumbnail,
      previewImages,
      storageKey,
      price,
      discountPrice,
      tags,
      fileType,
      fileSize,
    } = req.body || {}

    const trimmedName = typeof name === "string" ? name.trim() : ""
    const trimmedCategory = typeof category === "string" ? category.trim() : ""
    const trimmedShort =
      typeof shortDescription === "string" ? shortDescription.trim() : ""
    const trimmedFull =
      typeof fullDescription === "string" ? fullDescription.trim() : ""
    const trimmedThumb = typeof thumbnail === "string" ? thumbnail.trim() : ""
    const trimmedStorageKey =
      typeof storageKey === "string" ? storageKey.trim() : ""
    const normalizedFileType =
      typeof fileType === "string" ? fileType.trim().toUpperCase() : ""
    const trimmedFileSize =
      typeof fileSize === "string" ? fileSize.trim() : ""

    if (trimmedName.length < 3) {
      return res
        .status(400)
        .json({ error: "Product Name must be at least 3 characters." })
    }
    if (!trimmedCategory) {
      return res.status(400).json({ error: "Please select a Category." })
    }
    if (trimmedShort.length < 10) {
      return res
        .status(400)
        .json({ error: "Short Description must be at least 10 characters." })
    }
    if (trimmedFull.length < 30) {
      return res
        .status(400)
        .json({ error: "Full Description must be at least 30 characters." })
    }
    if (!trimmedThumb) {
      return res.status(400).json({ error: "Thumbnail Image is required." })
    }

    const validPreviews = Array.isArray(previewImages)
      ? previewImages
          .map((u) => (typeof u === "string" ? u.trim() : ""))
          .filter(Boolean)
      : []

    if (validPreviews.length === 0) {
      return res
        .status(400)
        .json({ error: "At least one Preview Image is required." })
    }

    if (!trimmedStorageKey) {
      return res
        .status(400)
        .json({ error: "Digital Product File upload is required." })
    }

    const safeFilePath = path.resolve(PRIVATE_UPLOADS_DIR, trimmedStorageKey)
    if (
      !safeFilePath.startsWith(PRIVATE_UPLOADS_DIR) ||
      !fs.existsSync(safeFilePath)
    ) {
      return res.status(400).json({
        error:
          "Uploaded product file storage key is invalid or missing on server.",
      })
    }

    if (!PERMITTED_FILE_TYPES.has(normalizedFileType)) {
      return res.status(400).json({
        error: `Invalid File Type. Permitted: ${Array.from(PERMITTED_FILE_TYPES).join(", ")}`,
      })
    }
    if (!trimmedFileSize) {
      return res.status(400).json({ error: "File Size is required." })
    }

    const numericPrice = Number(price)
    if (!Number.isFinite(numericPrice) || numericPrice <= 0) {
      return res
        .status(400)
        .json({ error: "Regular Price must be greater than 0." })
    }

    let numericDiscount = null
    if (
      discountPrice !== undefined &&
      discountPrice !== null &&
      discountPrice !== ""
    ) {
      numericDiscount = Number(discountPrice)
      if (
        !Number.isFinite(numericDiscount) ||
        numericDiscount < 0 ||
        numericDiscount >= numericPrice
      ) {
        return res.status(400).json({
          error:
            "Discount Price must be 0 or higher and less than Regular Price.",
        })
      }
    }

    const normalizedTags = Array.isArray(tags)
      ? tags.map((t) => (typeof t === "string" ? t.trim() : "")).filter(Boolean)
      : typeof tags === "string"
        ? tags
            .split(",")
            .map((t) => t.trim())
            .filter(Boolean)
        : []

    if (normalizedTags.length === 0) {
      return res.status(400).json({ error: "Please add at least one tag." })
    }

    const db = getDB()
    const activeCategory = await db
      .collection("categories")
      .findOne({ name: trimmedCategory, isActive: true })

    if (!activeCategory) {
      return res
        .status(400)
        .json({ error: "Selected category is not an active category." })
    }

    const now = new Date().toISOString()

    // Always force Pending status; Sellers cannot approve their own products
    const productDoc = {
      sellerId: req.user.id,
      sellerName: req.user.name,
      name: trimmedName,
      category: activeCategory.name,
      shortDescription: trimmedShort,
      fullDescription: trimmedFull,
      thumbnail: trimmedThumb,
      previewImages: validPreviews,
      storageKey: trimmedStorageKey,
      price: Number(numericPrice.toFixed(2)),
      discountPrice:
        numericDiscount !== null ? Number(numericDiscount.toFixed(2)) : null,
      tags: normalizedTags,
      fileType: normalizedFileType,
      fileSize: trimmedFileSize,
      status: "Pending",
      rejectionReason: null,
      totalSales: 0,
      averageRating: 0,
      reviewCount: 0,
      createdAt: now,
      updatedAt: now,
    }

    const result = await db.collection("products").insertOne(productDoc)

    return res.status(201).json({
      product: {
        id: result.insertedId.toString(),
        ...productDoc,
      },
    })
  } catch (err) {
    console.error("POST /api/seller/products error:", err)
    return res.status(500).json({ error: "Failed to create product" })
  }
})

// Seller My Products endpoints (written in index.js)
function formatSellerProduct(p) {
  return {
    id: p._id.toString(),
    name: p.name || "",
    category: p.category || "",
    shortDescription: p.shortDescription || "",
    fullDescription: p.fullDescription || "",
    thumbnail: p.thumbnail || "",
    previewImages: Array.isArray(p.previewImages) ? p.previewImages : [],
    price: Number(p.price ?? 0),
    discountPrice:
      p.discountPrice !== null && p.discountPrice !== undefined
        ? Number(p.discountPrice)
        : null,
    tags: Array.isArray(p.tags) ? p.tags : [],
    fileType: p.fileType || "",
    fileSize: p.fileSize || "",
    status: p.status || "Pending",
    rejectionReason: p.rejectionReason || null,
    totalSales: Number(p.totalSales ?? 0),
    averageRating: Number(p.averageRating ?? 0),
    reviewCount: Number(p.reviewCount ?? 0),
    createdAt: p.createdAt || null,
    updatedAt: p.updatedAt || null,
  }
}

app.get("/api/seller/products", verifyToken, verifySeller, async (req, res) => {
  try {
    const db = getDB()
    const products = await db
      .collection("products")
      .find({ sellerId: req.user.id })
      .sort({ createdAt: -1 })
      .toArray()

    return res.json({
      products: products.map(formatSellerProduct),
    })
  } catch (err) {
    console.error("GET /api/seller/products error:", err)
    return res.status(500).json({ error: "Failed to load seller products" })
  }
})

app.patch(
  "/api/seller/products/:productId",
  verifyToken,
  verifySeller,
  async (req, res) => {
    try {
      const { productId } = req.params
      if (!ObjectId.isValid(productId)) {
        return res.status(400).json({ error: "Invalid product ID" })
      }

      const db = getDB()
      const existing = await db.collection("products").findOne({
        _id: new ObjectId(productId),
        sellerId: req.user.id,
      })

      if (!existing) {
        return res.status(404).json({ error: "Product not found" })
      }

      // Support archiving directly
      if (req.body?.action === "archive") {
        const archived = await db.collection("products").findOneAndUpdate(
          { _id: new ObjectId(productId), sellerId: req.user.id },
          {
            $set: {
              status: "Archived",
              updatedAt: new Date().toISOString(),
            },
          },
          { returnDocument: "after" }
        )
        return res.json({ product: formatSellerProduct(archived) })
      }

      const {
        name,
        category,
        shortDescription,
        fullDescription,
        thumbnail,
        price,
        discountPrice,
        tags,
      } = req.body || {}

      const trimmedName = typeof name === "string" ? name.trim() : ""
      const trimmedCategory =
        typeof category === "string" ? category.trim() : ""
      const trimmedShort =
        typeof shortDescription === "string" ? shortDescription.trim() : ""
      const trimmedFull =
        typeof fullDescription === "string" ? fullDescription.trim() : ""
      const trimmedThumb =
        typeof thumbnail === "string" ? thumbnail.trim() : ""

      if (trimmedName.length < 3) {
        return res
          .status(400)
          .json({ error: "Product Name must be at least 3 characters." })
      }
      if (!trimmedCategory) {
        return res.status(400).json({ error: "Category is required." })
      }
      if (trimmedShort.length < 10) {
        return res
          .status(400)
          .json({ error: "Short Description must be at least 10 characters." })
      }
      if (trimmedFull.length < 30) {
        return res
          .status(400)
          .json({ error: "Full Description must be at least 30 characters." })
      }
      if (!trimmedThumb) {
        return res.status(400).json({ error: "Thumbnail Image is required." })
      }

      const numericPrice = Number(price)
      if (!Number.isFinite(numericPrice) || numericPrice <= 0) {
        return res
          .status(400)
          .json({ error: "Regular Price must be greater than 0." })
      }

      let numericDiscount = null
      if (
        discountPrice !== undefined &&
        discountPrice !== null &&
        discountPrice !== ""
      ) {
        numericDiscount = Number(discountPrice)
        if (
          !Number.isFinite(numericDiscount) ||
          numericDiscount < 0 ||
          numericDiscount >= numericPrice
        ) {
          return res.status(400).json({
            error:
              "Discount Price must be 0 or higher and less than Regular Price.",
          })
        }
      }

      const normalizedTags = Array.isArray(tags)
        ? tags
            .map((t) => (typeof t === "string" ? t.trim() : ""))
            .filter(Boolean)
        : typeof tags === "string"
          ? tags
              .split(",")
              .map((t) => t.trim())
              .filter(Boolean)
          : []

      const activeCategory = await db
        .collection("categories")
        .findOne({ name: trimmedCategory, isActive: true })

      if (!activeCategory) {
        return res
          .status(400)
          .json({ error: "Selected category is not an active category." })
      }

      // Updating important product info returns status to Pending for re-approval
      const importantChanged =
        trimmedName !== existing.name ||
        activeCategory.name !== existing.category ||
        trimmedShort !== existing.shortDescription ||
        trimmedFull !== existing.fullDescription ||
        trimmedThumb !== existing.thumbnail ||
        Number(numericPrice.toFixed(2)) !== Number(existing.price)

      const nextStatus = importantChanged ? "Pending" : existing.status
      const nextRejectionReason = importantChanged
        ? null
        : existing.rejectionReason

      const updated = await db.collection("products").findOneAndUpdate(
        { _id: new ObjectId(productId), sellerId: req.user.id },
        {
          $set: {
            name: trimmedName,
            category: activeCategory.name,
            shortDescription: trimmedShort,
            fullDescription: trimmedFull,
            thumbnail: trimmedThumb,
            price: Number(numericPrice.toFixed(2)),
            discountPrice:
              numericDiscount !== null
                ? Number(numericDiscount.toFixed(2))
                : null,
            tags: normalizedTags,
            status: nextStatus,
            rejectionReason: nextRejectionReason,
            updatedAt: new Date().toISOString(),
          },
        },
        { returnDocument: "after" }
      )

      return res.json({ product: formatSellerProduct(updated) })
    } catch (err) {
      console.error("PATCH /api/seller/products/:productId error:", err)
      return res.status(500).json({ error: "Failed to update product" })
    }
  }
)

app.delete(
  "/api/seller/products/:productId",
  verifyToken,
  verifySeller,
  async (req, res) => {
    try {
      const { productId } = req.params
      if (!ObjectId.isValid(productId)) {
        return res.status(400).json({ error: "Invalid product ID" })
      }

      const db = getDB()
      const deleted = await db.collection("products").findOneAndDelete({
        _id: new ObjectId(productId),
        sellerId: req.user.id,
      })

      if (!deleted) {
        return res.status(404).json({ error: "Product not found" })
      }

      return res.json({ deletedId: productId })
    } catch (err) {
      console.error("DELETE /api/seller/products/:productId error:", err)
      return res.status(500).json({ error: "Failed to delete product" })
    }
  }
)

// Seller Sales endpoint (written in index.js)
app.get("/api/seller/sales", verifyToken, verifySeller, async (req, res) => {
  try {
    const sellerId = req.user.id
    const db = getDB()

    const sellerProductDocs = await db
      .collection("products")
      .find({ sellerId }, { projection: { _id: 1 } })
      .toArray()

    const sellerProductIds = sellerProductDocs.map((p) => p._id.toString())
    const itemMatch =
      sellerProductIds.length > 0
        ? {
            $or: [
              { "items.sellerId": sellerId },
              { "items.productId": { $in: sellerProductIds } },
            ],
          }
        : { "items.sellerId": sellerId }

    const sales = await db
      .collection("orders")
      .aggregate([
        { $match: { paymentStatus: "Paid" } },
        { $unwind: "$items" },
        { $match: itemMatch },
        { $sort: { createdAt: -1 } },
        {
          $addFields: {
            itemQuantity: { $ifNull: ["$items.quantity", 1] },
            itemGross: {
              $multiply: [
                { $ifNull: ["$items.price", 0] },
                { $ifNull: ["$items.quantity", 1] },
              ],
            },
          },
        },
        {
          $project: {
            _id: 0,
            orderId: { $toString: "$_id" },
            orderNumber: { $ifNull: ["$orderNumber", { $toString: "$_id" }] },
            productId: "$items.productId",
            productName: { $ifNull: ["$items.name", "Digital Product"] },
            productThumbnail: { $ifNull: ["$items.thumbnail", null] },
            purchaseDate: "$createdAt",
            quantity: "$itemQuantity",
            grossSale: { $round: ["$itemGross", 2] },
            commission: { $round: [{ $multiply: ["$itemGross", 0.1] }, 2] },
            netEarnings: { $round: [{ $multiply: ["$itemGross", 0.9] }, 2] },
          },
        },
      ])
      .toArray()

    const summary = sales.reduce(
      (acc, row) => ({
        totalQuantity: acc.totalQuantity + Number(row.quantity || 0),
        totalGrossSales: acc.totalGrossSales + Number(row.grossSale || 0),
        totalCommission: acc.totalCommission + Number(row.commission || 0),
        totalNetEarnings: acc.totalNetEarnings + Number(row.netEarnings || 0),
      }),
      {
        totalQuantity: 0,
        totalGrossSales: 0,
        totalCommission: 0,
        totalNetEarnings: 0,
      }
    )

    return res.json({
      sales,
      summary: {
        totalQuantity: summary.totalQuantity,
        totalGrossSales: Number(summary.totalGrossSales.toFixed(2)),
        totalCommission: Number(summary.totalCommission.toFixed(2)),
        totalNetEarnings: Number(summary.totalNetEarnings.toFixed(2)),
      },
    })
  } catch (err) {
    console.error("GET /api/seller/sales error:", err)
    return res.status(500).json({ error: "Failed to load seller sales" })
  }
})

// Seller Earnings endpoint (written in index.js)
app.get("/api/seller/earnings", verifyToken, verifySeller, async (req, res) => {
  try {
    const sellerId = req.user.id
    const db = getDB()

    const sellerProductDocs = await db
      .collection("products")
      .find({ sellerId }, { projection: { _id: 1 } })
      .toArray()

    const sellerProductIds = sellerProductDocs.map((p) => p._id.toString())
    const itemMatch =
      sellerProductIds.length > 0
        ? {
            $or: [
              { "items.sellerId": sellerId },
              { "items.productId": { $in: sellerProductIds } },
            ],
          }
        : { "items.sellerId": sellerId }

    const history = await db
      .collection("orders")
      .aggregate([
        { $match: { paymentStatus: "Paid" } },
        { $unwind: "$items" },
        { $match: itemMatch },
        { $sort: { paidAt: -1, createdAt: -1 } },
        {
          $addFields: {
            itemQuantity: { $ifNull: ["$items.quantity", 1] },
            itemGross: {
              $multiply: [
                { $ifNull: ["$items.price", 0] },
                { $ifNull: ["$items.quantity", 1] },
              ],
            },
          },
        },
        {
          $project: {
            _id: 0,
            orderId: { $toString: "$_id" },
            orderNumber: { $ifNull: ["$orderNumber", { $toString: "$_id" }] },
            productName: { $ifNull: ["$items.name", "Digital Product"] },
            date: { $ifNull: ["$paidAt", "$createdAt"] },
            quantity: "$itemQuantity",
            grossSale: { $round: ["$itemGross", 2] },
            commission: { $round: [{ $multiply: ["$itemGross", 0.1] }, 2] },
            netEarnings: { $round: [{ $multiply: ["$itemGross", 0.9] }, 2] },
          },
        },
      ])
      .toArray()

    const totals = history.reduce(
      (acc, row) => ({
        totalGrossSales: acc.totalGrossSales + Number(row.grossSale || 0),
        platformCommission: acc.platformCommission + Number(row.commission || 0),
        estimatedNetEarnings:
          acc.estimatedNetEarnings + Number(row.netEarnings || 0),
        totalUnitsSold: acc.totalUnitsSold + Number(row.quantity || 0),
      }),
      {
        totalGrossSales: 0,
        platformCommission: 0,
        estimatedNetEarnings: 0,
        totalUnitsSold: 0,
      }
    )

    return res.json({
      summary: {
        totalGrossSales: Number(totals.totalGrossSales.toFixed(2)),
        platformCommission: Number(totals.platformCommission.toFixed(2)),
        estimatedNetEarnings: Number(totals.estimatedNetEarnings.toFixed(2)),
        totalUnitsSold: totals.totalUnitsSold,
      },
      earningsHistory: history,
    })
  } catch (err) {
    console.error("GET /api/seller/earnings error:", err)
    return res.status(500).json({ error: "Failed to load seller earnings" })
  }
})

// Seller Reviews endpoint (read-only for Sellers, written in index.js)
app.get("/api/seller/reviews", verifyToken, verifySeller, async (req, res) => {
  try {
    const sellerId = req.user.id
    const db = getDB()

    const sellerProducts = await db
      .collection("products")
      .find({ sellerId }, { projection: { _id: 1, name: 1 } })
      .sort({ name: 1 })
      .toArray()

    const sellerProductIds = sellerProducts.map((p) => p._id.toString())

    const { productId, rating } = req.query
    const filter = {
      productId: { $in: sellerProductIds },
      status: { $ne: "Removed" },
    }

    if (typeof productId === "string" && productId.trim() !== "") {
      if (!sellerProductIds.includes(productId.trim())) {
        return res.json({
          reviews: [],
          products: sellerProducts.map((p) => ({
            id: p._id.toString(),
            name: p.name || "Untitled Product",
          })),
        })
      }
      filter.productId = productId.trim()
    }

    if (typeof rating === "string" && rating.trim() !== "") {
      const numericRating = Number(rating)
      if (Number.isInteger(numericRating) && numericRating >= 1 && numericRating <= 5) {
        filter.rating = numericRating
      }
    }

    const reviews =
      sellerProductIds.length > 0
        ? await db
            .collection("reviews")
            .find(filter)
            .sort({ createdAt: -1 })
            .toArray()
        : []

    return res.json({
      reviews: reviews.map((r) => ({
        id: r._id.toString(),
        productId: r.productId,
        productName: r.productName || "Digital Product",
        buyerName: r.buyerName || "Verified Buyer",
        buyerImage: r.buyerImage || null,
        rating: Number(r.rating ?? 5),
        comment: r.comment || "",
        createdAt: r.createdAt || null,
      })),
      products: sellerProducts.map((p) => ({
        id: p._id.toString(),
        name: p.name || "Untitled Product",
      })),
    })
  } catch (err) {
    console.error("GET /api/seller/reviews error:", err)
    return res.status(500).json({ error: "Failed to load seller reviews" })
  }
})

// Seller Profile endpoints (written in index.js)
app.get("/api/seller/profile", verifyToken, verifySeller, async (req, res) => {
  try {
    const db = getDB()
    const userIdFilter = ObjectId.isValid(req.user.id)
      ? { $or: [{ _id: new ObjectId(req.user.id) }, { id: req.user.id }] }
      : { id: req.user.id }

    const [user, approvedProducts] = await Promise.all([
      db.collection("user").findOne(userIdFilter),
      db
        .collection("products")
        .find({ sellerId: req.user.id, status: "Approved" })
        .sort({ totalSales: -1, createdAt: -1 })
        .toArray(),
    ])

    if (!user) {
      return res.status(404).json({ error: "User not found" })
    }

    return res.json({
      profile: {
        id: user.id || user._id.toString(),
        name: user.name || "",
        email: user.email || "",
        image: user.image || "",
        phone: user.phone || user.sellerApplication?.contactPhone || "",
        bio: user.bio || "",
        storeName: user.sellerApplication?.storeName || "",
        storeDescription: user.sellerApplication?.storeDescription || "",
        website: user.website || user.sellerApplication?.portfolioUrl || "",
        role: user.role || "Seller",
        status: user.status || "Active",
      },
      approvedProducts: approvedProducts.map((p) => ({
        id: p._id.toString(),
        name: p.name || "Untitled Product",
        category: p.category || "",
        thumbnail: p.thumbnail || null,
        price: Number(p.price ?? 0),
        discountPrice:
          p.discountPrice !== null && p.discountPrice !== undefined
            ? Number(p.discountPrice)
            : null,
        totalSales: Number(p.totalSales ?? 0),
        averageRating: Number(p.averageRating ?? 0),
        fileType: p.fileType || "",
      })),
    })
  } catch (err) {
    console.error("GET /api/seller/profile error:", err)
    return res.status(500).json({ error: "Failed to load seller profile" })
  }
})

app.patch("/api/seller/profile", verifyToken, verifySeller, async (req, res) => {
  try {
    // Only permit profile fields, image, bio, contact info, and store details; never role/status/email
    const { name, image, phone, bio, storeName, storeDescription, website } =
      req.body || {}

    const trimmedName = typeof name === "string" ? name.trim() : ""
    const trimmedImage = typeof image === "string" ? image.trim() : ""
    const trimmedPhone = typeof phone === "string" ? phone.trim() : ""
    const trimmedBio = typeof bio === "string" ? bio.trim() : ""
    const trimmedStoreName =
      typeof storeName === "string" ? storeName.trim() : ""
    const trimmedStoreDesc =
      typeof storeDescription === "string" ? storeDescription.trim() : ""
    const trimmedWebsite = typeof website === "string" ? website.trim() : ""

    if (trimmedName.length < 2) {
      return res
        .status(400)
        .json({ error: "Name must be at least 2 characters." })
    }

    if (trimmedImage) {
      try {
        const parsed = new URL(trimmedImage)
        if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
          return res.status(400).json({ error: "Invalid profile image URL." })
        }
      } catch {
        return res.status(400).json({ error: "Invalid profile image URL." })
      }
    }

    if (trimmedWebsite) {
      try {
        const parsed = new URL(trimmedWebsite)
        if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
          return res
            .status(400)
            .json({ error: "Website URL must start with http:// or https://." })
        }
      } catch {
        return res.status(400).json({ error: "Invalid website URL." })
      }
    }

    const db = getDB()
    const userIdFilter = ObjectId.isValid(req.user.id)
      ? { $or: [{ _id: new ObjectId(req.user.id) }, { id: req.user.id }] }
      : { id: req.user.id }

    const updateFields = {
      name: trimmedName,
      image: trimmedImage || null,
      phone: trimmedPhone,
      bio: trimmedBio,
      website: trimmedWebsite || null,
      updatedAt: new Date(),
    }

    if (trimmedStoreName) {
      updateFields["sellerApplication.storeName"] = trimmedStoreName
    }
    if (trimmedStoreDesc) {
      updateFields["sellerApplication.storeDescription"] = trimmedStoreDesc
    }
    if (trimmedPhone) {
      updateFields["sellerApplication.contactPhone"] = trimmedPhone
    }
    if (trimmedWebsite) {
      updateFields["sellerApplication.portfolioUrl"] = trimmedWebsite
    }

    const updated = await db
      .collection("user")
      .findOneAndUpdate(
        userIdFilter,
        { $set: updateFields },
        { returnDocument: "after" }
      )

    if (!updated) {
      return res.status(404).json({ error: "User not found" })
    }

    return res.json({
      profile: {
        id: updated.id || updated._id.toString(),
        name: updated.name || "",
        email: updated.email || "",
        image: updated.image || "",
        phone: updated.phone || updated.sellerApplication?.contactPhone || "",
        bio: updated.bio || "",
        storeName: updated.sellerApplication?.storeName || "",
        storeDescription: updated.sellerApplication?.storeDescription || "",
        website: updated.website || updated.sellerApplication?.portfolioUrl || "",
        role: updated.role || "Seller",
        status: updated.status || "Active",
      },
    })
  } catch (err) {
    console.error("PATCH /api/seller/profile error:", err)
    return res.status(500).json({ error: "Failed to update seller profile" })
  }
})

// Admin Dashboard Overview endpoint (written in index.js)
app.get("/api/admin/overview", verifyToken, verifyAdmin, async (req, res) => {
  try {
    const db = getDB()

    const [
      userStatsAgg,
      productStatsAgg,
      pendingSellerAppsCount,
      orderStatsAgg,
      monthlySalesRevenue,
      monthlyRegistrations,
      categoryDistribution,
    ] = await Promise.all([
      db
        .collection("user")
        .aggregate([
          {
            $group: {
              _id: null,
              totalUsers: { $sum: 1 },
              totalSellers: {
                $sum: {
                  $cond: [
                    { $eq: [{ $toLower: { $ifNull: ["$role", "buyer"] } }, "seller"] },
                    1,
                    0,
                  ],
                },
              },
              totalBuyers: {
                $sum: {
                  $cond: [
                    { $eq: [{ $toLower: { $ifNull: ["$role", "buyer"] } }, "buyer"] },
                    1,
                    0,
                  ],
                },
              },
            },
          },
        ])
        .toArray(),

      db
        .collection("products")
        .aggregate([
          {
            $group: {
              _id: null,
              totalProducts: { $sum: 1 },
              pendingProducts: {
                $sum: { $cond: [{ $eq: ["$status", "Pending"] }, 1, 0] },
              },
            },
          },
        ])
        .toArray(),

      db
        .collection("user")
        .countDocuments({ "sellerApplication.status": "Pending" }),

      db
        .collection("orders")
        .aggregate([
          {
            $group: {
              _id: null,
              totalOrders: { $sum: 1 },
              verifiedGrossRevenue: {
                $sum: {
                  $cond: [
                    { $eq: ["$paymentStatus", "Paid"] },
                    { $ifNull: ["$totalAmount", 0] },
                    0,
                  ],
                },
              },
            },
          },
        ])
        .toArray(),

      db
        .collection("orders")
        .aggregate([
          { $match: { paymentStatus: "Paid", createdAt: { $ne: null } } },
          {
            $addFields: {
              parsedDate: { $toDate: "$createdAt" },
            },
          },
          {
            $group: {
              _id: {
                $dateToString: { format: "%Y-%m", date: "$parsedDate" },
              },
              orders: { $sum: 1 },
              revenue: { $sum: { $ifNull: ["$totalAmount", 0] } },
            },
          },
          { $sort: { _id: 1 } },
          { $limit: 12 },
          {
            $project: {
              _id: 0,
              month: "$_id",
              orders: 1,
              revenue: { $round: ["$revenue", 2] },
            },
          },
        ])
        .toArray(),

      db
        .collection("user")
        .aggregate([
          { $match: { createdAt: { $ne: null } } },
          {
            $addFields: {
              parsedDate: { $toDate: "$createdAt" },
            },
          },
          {
            $group: {
              _id: {
                $dateToString: { format: "%Y-%m", date: "$parsedDate" },
              },
              users: { $sum: 1 },
            },
          },
          { $sort: { _id: 1 } },
          { $limit: 12 },
          {
            $project: {
              _id: 0,
              month: "$_id",
              users: 1,
            },
          },
        ])
        .toArray(),

      db
        .collection("products")
        .aggregate([
          {
            $group: {
              _id: { $ifNull: ["$category", "Uncategorized"] },
              count: { $sum: 1 },
            },
          },
          { $sort: { count: -1 } },
          {
            $project: {
              _id: 0,
              category: "$_id",
              count: 1,
            },
          },
        ])
        .toArray(),
    ])

    const userStats = userStatsAgg[0] ?? {
      totalUsers: 0,
      totalSellers: 0,
      totalBuyers: 0,
    }
    const productStats = productStatsAgg[0] ?? {
      totalProducts: 0,
      pendingProducts: 0,
    }
    const orderStats = orderStatsAgg[0] ?? {
      totalOrders: 0,
      verifiedGrossRevenue: 0,
    }

    return res.json({
      stats: {
        totalUsers: userStats.totalUsers,
        totalSellers: userStats.totalSellers,
        totalBuyers: userStats.totalBuyers,
        totalProducts: productStats.totalProducts,
        pendingProductApprovals: productStats.pendingProducts,
        pendingSellerApprovals: pendingSellerAppsCount,
        pendingApprovals: productStats.pendingProducts + pendingSellerAppsCount,
        totalOrders: orderStats.totalOrders,
        verifiedGrossRevenue: Number(
          (orderStats.verifiedGrossRevenue || 0).toFixed(2)
        ),
      },
      monthlySalesRevenue,
      monthlyRegistrations,
      categoryDistribution,
    })
  } catch (err) {
    console.error("GET /api/admin/overview error:", err)
    return res.status(500).json({ error: "Failed to load admin overview" })
  }
})

// Admin User Management endpoints (written in index.js)
const ALLOWED_ROLES = new Set(["Admin", "Seller", "Buyer"])

function formatAdminUser(u) {
  return {
    id: u.id || u._id.toString(),
    name: u.name || "Unnamed User",
    email: u.email || "",
    image: u.image || null,
    phone: u.phone || "",
    bio: u.bio || "",
    role: u.role || "Buyer",
    status: u.status || "Active",
    createdAt: u.createdAt || null,
  }
}

app.get("/api/admin/users", verifyToken, verifyAdmin, async (_req, res) => {
  try {
    const db = getDB()
    const users = await db
      .collection("user")
      .find({})
      .sort({ createdAt: -1 })
      .toArray()

    return res.json({
      users: users.map(formatAdminUser),
    })
  } catch (err) {
    console.error("GET /api/admin/users error:", err)
    return res.status(500).json({ error: "Failed to load users" })
  }
})

app.patch(
  "/api/admin/users/:userId",
  verifyToken,
  verifyAdmin,
  async (req, res) => {
    try {
      const { userId } = req.params
      const { role, status } = req.body || {}

      if (role === undefined && status === undefined) {
        return res
          .status(400)
          .json({ error: "Provide either a role or status update." })
      }

      if (role !== undefined && !ALLOWED_ROLES.has(role)) {
        return res
          .status(400)
          .json({ error: "Role must be Admin, Seller, or Buyer." })
      }

      if (status !== undefined && status !== "Active" && status !== "Blocked") {
        return res
          .status(400)
          .json({ error: "Status must be Active or Blocked." })
      }

      const db = getDB()
      const userIdFilter = ObjectId.isValid(userId)
        ? { $or: [{ _id: new ObjectId(userId) }, { id: userId }] }
        : { id: userId }

      const targetUser = await db.collection("user").findOne(userIdFilter)
      if (!targetUser) {
        return res.status(404).json({ error: "User not found" })
      }

      const isCurrentlyActiveAdmin =
        String(targetUser.role || "").toLowerCase() === "admin" &&
        (targetUser.status || "Active") === "Active"

      const wouldDemoteAdmin =
        isCurrentlyActiveAdmin && role !== undefined && role !== "Admin"
      const wouldBlockAdmin =
        isCurrentlyActiveAdmin && status === "Blocked"

      if (wouldDemoteAdmin || wouldBlockAdmin) {
        const activeAdminsCount = await db.collection("user").countDocuments({
          role: { $regex: /^admin$/i },
          $or: [{ status: "Active" }, { status: { $exists: false } }],
        })

        if (activeAdminsCount <= 1) {
          return res.status(400).json({
            error:
              "Cannot demote or block the only active Admin account on the platform.",
          })
        }
      }

      const updateFields = { updatedAt: new Date() }
      if (role !== undefined) updateFields.role = role
      if (status !== undefined) updateFields.status = status

      const updated = await db
        .collection("user")
        .findOneAndUpdate(
          userIdFilter,
          { $set: updateFields },
          { returnDocument: "after" }
        )

      // When blocking a user, immediately revoke all active Better Auth sessions
      if (status === "Blocked") {
        const sessionUserIds = [
          targetUser._id.toString(),
          targetUser.id,
        ].filter(Boolean)
        await db.collection("session").deleteMany({
          userId: { $in: sessionUserIds },
        })
      }

      return res.json({ user: formatAdminUser(updated) })
    } catch (err) {
      console.error("PATCH /api/admin/users/:userId error:", err)
      return res.status(500).json({ error: "Failed to update user" })
    }
  }
)

// Admin Product Management endpoints (written in index.js)
function formatAdminProduct(p) {
  return {
    id: p._id.toString(),
    name: p.name || "Untitled Product",
    sellerId: p.sellerId || "",
    sellerName: p.sellerName || "Seller",
    category: p.category || "Uncategorized",
    shortDescription: p.shortDescription || "",
    fullDescription: p.fullDescription || "",
    thumbnail: p.thumbnail || null,
    previewImages: Array.isArray(p.previewImages) ? p.previewImages : [],
    price: Number(p.price ?? 0),
    discountPrice:
      p.discountPrice !== null && p.discountPrice !== undefined
        ? Number(p.discountPrice)
        : null,
    tags: Array.isArray(p.tags) ? p.tags : [],
    fileType: p.fileType || "",
    fileSize: p.fileSize || "",
    status: p.status || "Pending",
    rejectionReason: p.rejectionReason || null,
    totalSales: Number(p.totalSales ?? 0),
    averageRating: Number(p.averageRating ?? 0),
    createdAt: p.createdAt || null,
  }
}

app.get("/api/admin/products", verifyToken, verifyAdmin, async (req, res) => {
  try {
    const db = getDB()
    const { status, page = "1", limit = "10" } = req.query
    const filter = {}
    if (
      typeof status === "string" &&
      ["Pending", "Approved", "Rejected", "Archived"].includes(status)
    ) {
      filter.status = status
    }

    const pageNum = Math.max(1, Number.parseInt(String(page), 10) || 1)
    const limitNum = Math.min(
      50,
      Math.max(1, Number.parseInt(String(limit), 10) || 10)
    )
    const skip = (pageNum - 1) * limitNum

    const [products, total] = await Promise.all([
      db
        .collection("products")
        .find(filter)
        .sort({ createdAt: -1 })
        .skip(skip)
        .limit(limitNum)
        .toArray(),
      db.collection("products").countDocuments(filter),
    ])

    const totalPages = Math.max(1, Math.ceil(total / limitNum))

    return res.json({
      products: products.map(formatAdminProduct),
      pagination: {
        total,
        page: pageNum,
        limit: limitNum,
        totalPages,
      },
    })
  } catch (err) {
    console.error("GET /api/admin/products error:", err)
    return res.status(500).json({ error: "Failed to load products" })
  }
})

app.patch(
  "/api/admin/products/:productId",
  verifyToken,
  verifyAdmin,
  async (req, res) => {
    try {
      const { productId } = req.params
      if (!ObjectId.isValid(productId)) {
        return res.status(400).json({ error: "Invalid product ID" })
      }

      const { action, rejectionReason } = req.body || {}
      if (!["approve", "reject", "archive"].includes(action)) {
        return res
          .status(400)
          .json({ error: "Action must be approve, reject, or archive." })
      }

      const trimmedReason =
        typeof rejectionReason === "string" ? rejectionReason.trim() : ""

      if (action === "reject" && trimmedReason.length < 5) {
        return res.status(400).json({
          error: "A rejection reason (at least 5 characters) is required.",
        })
      }

      const statusMap = {
        approve: "Approved",
        reject: "Rejected",
        archive: "Archived",
      }

      const updateFields = {
        status: statusMap[action],
        rejectionReason: action === "reject" ? trimmedReason : null,
        updatedAt: new Date().toISOString(),
      }

      const db = getDB()
      const updated = await db
        .collection("products")
        .findOneAndUpdate(
          { _id: new ObjectId(productId) },
          { $set: updateFields },
          { returnDocument: "after" }
        )

      if (!updated) {
        return res.status(404).json({ error: "Product not found" })
      }

      return res.json({ product: formatAdminProduct(updated) })
    } catch (err) {
      console.error("PATCH /api/admin/products/:productId error:", err)
      return res.status(500).json({ error: "Failed to update product status" })
    }
  }
)

app.delete(
  "/api/admin/products/:productId",
  verifyToken,
  verifyAdmin,
  async (req, res) => {
    try {
      const { productId } = req.params
      if (!ObjectId.isValid(productId)) {
        return res.status(400).json({ error: "Invalid product ID" })
      }

      const db = getDB()
      const deleted = await db
        .collection("products")
        .findOneAndDelete({ _id: new ObjectId(productId) })

      if (!deleted) {
        return res.status(404).json({ error: "Product not found" })
      }

      return res.json({ deletedId: productId })
    } catch (err) {
      console.error("DELETE /api/admin/products/:productId error:", err)
      return res.status(500).json({ error: "Failed to delete product" })
    }
  }
)

// Admin Order Management endpoint (read-only payment status; written in index.js)
app.get("/api/admin/orders", verifyToken, verifyAdmin, async (req, res) => {
  try {
    const db = getDB()
    const { search, status } = req.query

    const orders = await db
      .collection("orders")
      .find({})
      .sort({ createdAt: -1 })
      .toArray()

    const buyerIds = Array.from(
      new Set(orders.map((o) => o.buyerId).filter(Boolean))
    )

    const buyerObjectIds = buyerIds
      .filter((id) => ObjectId.isValid(id))
      .map((id) => new ObjectId(id))

    const users =
      buyerIds.length > 0
        ? await db
            .collection("user")
            .find(
              {
                $or: [
                  { id: { $in: buyerIds } },
                  ...(buyerObjectIds.length > 0
                    ? [{ _id: { $in: buyerObjectIds } }]
                    : []),
                ],
              },
              { projection: { name: 1, email: 1, id: 1 } }
            )
            .toArray()
        : []

    const userMap = new Map()
    for (const u of users) {
      if (u.id) userMap.set(u.id, u)
      userMap.set(u._id.toString(), u)
    }

    let formatted = orders.map((order) => {
      const buyer = userMap.get(order.buyerId)
      return {
        id: order._id.toString(),
        orderNumber: order.orderNumber || order._id.toString(),
        buyerId: order.buyerId || "",
        buyerName: order.buyerName || buyer?.name || "Buyer",
        buyerEmail: order.buyerEmail || buyer?.email || "—",
        items: Array.isArray(order.items)
          ? order.items.map((item) => ({
              productId: item.productId || "",
              name: item.name || "Digital Product",
              price: Number(item.price ?? 0),
              quantity: Number(item.quantity ?? 1),
            }))
          : [],
        subtotal: Number(order.subtotal ?? order.totalAmount ?? 0),
        discount: Number(order.discount ?? 0),
        totalAmount: Number(order.totalAmount ?? 0),
        paymentStatus: order.paymentStatus || "Pending",
        orderStatus: order.orderStatus || "Processing",
        paymentGateway: order.paymentGateway || "Stripe",
        transactionId: order.transactionId || "—",
        createdAt: order.createdAt || null,
        paidAt: order.paidAt || null,
      }
    })

    if (typeof status === "string" && status.trim() !== "" && status !== "All") {
      const targetStatus = status.trim().toLowerCase()
      formatted = formatted.filter(
        (o) => o.orderStatus.toLowerCase() === targetStatus
      )
    }

    if (typeof search === "string" && search.trim() !== "") {
      const q = search.trim().toLowerCase()
      formatted = formatted.filter(
        (o) =>
          o.id.toLowerCase().includes(q) ||
          o.orderNumber.toLowerCase().includes(q) ||
          o.buyerEmail.toLowerCase().includes(q)
      )
    }

    return res.json({ orders: formatted })
  } catch (err) {
    console.error("GET /api/admin/orders error:", err)
    return res.status(500).json({ error: "Failed to load orders" })
  }
})

// Admin Payment Management endpoint (safe audit fields only; written in index.js)
app.get("/api/admin/payments", verifyToken, verifyAdmin, async (req, res) => {
  try {
    const db = getDB()
    const { search, status } = req.query

    const orders = await db
      .collection("orders")
      .find({})
      .sort({ paidAt: -1, createdAt: -1 })
      .toArray()

    const buyerIds = Array.from(
      new Set(orders.map((o) => o.buyerId).filter(Boolean))
    )
    const buyerObjectIds = buyerIds
      .filter((id) => ObjectId.isValid(id))
      .map((id) => new ObjectId(id))

    const users =
      buyerIds.length > 0
        ? await db
            .collection("user")
            .find(
              {
                $or: [
                  { id: { $in: buyerIds } },
                  ...(buyerObjectIds.length > 0
                    ? [{ _id: { $in: buyerObjectIds } }]
                    : []),
                ],
              },
              { projection: { name: 1, email: 1, id: 1 } }
            )
            .toArray()
        : []

    const userMap = new Map()
    for (const u of users) {
      if (u.id) userMap.set(u.id, u)
      userMap.set(u._id.toString(), u)
    }

    // Never expose sensitive fields like card numbers, CVV, or payment secrets
    let payments = orders.map((order) => {
      const buyer = userMap.get(order.buyerId)
      return {
        id: order._id.toString(),
        transactionId: order.transactionId || "—",
        orderId: order._id.toString(),
        orderNumber: order.orderNumber || order._id.toString(),
        buyerName: order.buyerName || buyer?.name || "Buyer",
        buyerEmail: order.buyerEmail || buyer?.email || "—",
        paymentGateway: order.paymentGateway || "Stripe",
        amount: Number(order.totalAmount ?? 0),
        currency: order.currency || "USD",
        paymentStatus: order.paymentStatus || "Pending",
        validationDate: order.paidAt || order.validatedAt || null,
        createdAt: order.createdAt || null,
        gatewayReference:
          order.gatewayReference || order.stripeSessionId || null,
        validationSummary:
          order.paymentStatus === "Paid"
            ? "Verified via server-side payment gateway confirmation"
            : order.paymentStatus === "Failed"
              ? "Gateway reported a failed transaction"
              : order.paymentStatus === "Cancelled"
                ? "Transaction cancelled before completion"
                : "Awaiting gateway confirmation",
      }
    })

    if (typeof status === "string" && status.trim() !== "" && status !== "All") {
      const target = status.trim().toLowerCase()
      payments = payments.filter(
        (p) => p.paymentStatus.toLowerCase() === target
      )
    }

    if (typeof search === "string" && search.trim() !== "") {
      const q = search.trim().toLowerCase()
      payments = payments.filter((p) =>
        p.transactionId.toLowerCase().includes(q)
      )
    }

    return res.json({ payments })
  } catch (err) {
    console.error("GET /api/admin/payments error:", err)
    return res.status(500).json({ error: "Failed to load payments" })
  }
})

// Admin Review Management endpoints (written in index.js)
app.get("/api/admin/reviews", verifyToken, verifyAdmin, async (_req, res) => {
  try {
    const db = getDB()
    const reviews = await db
      .collection("reviews")
      .find({ status: { $ne: "Removed" } })
      .sort({ createdAt: -1 })
      .toArray()

    return res.json({
      reviews: reviews.map((r) => ({
        id: r._id.toString(),
        productId: r.productId || "",
        productName: r.productName || "Digital Product",
        buyerId: r.buyerId || "",
        buyerName: r.buyerName || "Buyer",
        rating: Number(r.rating ?? 5),
        comment: r.comment || "",
        createdAt: r.createdAt || null,
      })),
    })
  } catch (err) {
    console.error("GET /api/admin/reviews error:", err)
    return res.status(500).json({ error: "Failed to load reviews" })
  }
})

app.delete(
  "/api/admin/reviews/:reviewId",
  verifyToken,
  verifyAdmin,
  async (req, res) => {
    try {
      const { reviewId } = req.params
      if (!ObjectId.isValid(reviewId)) {
        return res.status(400).json({ error: "Invalid review ID" })
      }

      const { moderationReason } = req.body || {}
      const trimmedReason =
        typeof moderationReason === "string" ? moderationReason.trim() : ""

      if (trimmedReason.length < 5) {
        return res.status(400).json({
          error:
            "A moderation reason (at least 5 characters) is required to remove a review.",
        })
      }

      const db = getDB()
      const removed = await db.collection("reviews").findOneAndUpdate(
        { _id: new ObjectId(reviewId), status: { $ne: "Removed" } },
        {
          $set: {
            status: "Removed",
            moderationReason: trimmedReason,
            moderatedAt: new Date().toISOString(),
            moderatedBy: req.user.id,
          },
        },
        { returnDocument: "after" }
      )

      if (!removed) {
        return res.status(404).json({ error: "Review not found" })
      }

      // Recalculate product rating excluding removed reviews
      if (removed.productId) {
        const [agg] = await db
          .collection("reviews")
          .aggregate([
            {
              $match: {
                productId: removed.productId,
                status: { $ne: "Removed" },
              },
            },
            {
              $group: {
                _id: "$productId",
                averageRating: { $avg: "$rating" },
                reviewCount: { $sum: 1 },
              },
            },
          ])
          .toArray()

        const averageRating = agg ? Number(agg.averageRating.toFixed(2)) : 0
        const reviewCount = agg ? agg.reviewCount : 0
        const productFilter = ObjectId.isValid(removed.productId)
          ? { _id: new ObjectId(removed.productId) }
          : { id: removed.productId }

        await db
          .collection("products")
          .updateOne(productFilter, { $set: { averageRating, reviewCount } })
      }

      return res.json({
        removedId: reviewId,
        moderationReason: trimmedReason,
      })
    } catch (err) {
      console.error("DELETE /api/admin/reviews/:reviewId error:", err)
      return res.status(500).json({ error: "Failed to remove review" })
    }
  }
)

// Admin Profile endpoints (written in index.js)
app.get("/api/admin/profile", verifyToken, verifyAdmin, async (req, res) => {
  try {
    const db = getDB()
    const userIdFilter = ObjectId.isValid(req.user.id)
      ? { $or: [{ _id: new ObjectId(req.user.id) }, { id: req.user.id }] }
      : { id: req.user.id }

    const user = await db.collection("user").findOne(userIdFilter)
    if (!user) {
      return res.status(404).json({ error: "User not found" })
    }

    return res.json({
      profile: {
        id: user.id || user._id.toString(),
        name: user.name || "",
        email: user.email || "",
        image: user.image || "",
        phone: user.phone || "",
        bio: user.bio || "",
        role: user.role || "Admin",
        status: user.status || "Active",
      },
    })
  } catch (err) {
    console.error("GET /api/admin/profile error:", err)
    return res.status(500).json({ error: "Failed to load admin profile" })
  }
})

app.patch("/api/admin/profile", verifyToken, verifyAdmin, async (req, res) => {
  try {
    // Only permit name, image, phone, bio; never role/status/email
    const { name, image, phone, bio } = req.body || {}
    const trimmedName = typeof name === "string" ? name.trim() : ""
    const trimmedImage = typeof image === "string" ? image.trim() : ""
    const trimmedPhone = typeof phone === "string" ? phone.trim() : ""
    const trimmedBio = typeof bio === "string" ? bio.trim() : ""

    if (trimmedName.length < 2) {
      return res
        .status(400)
        .json({ error: "Name must be at least 2 characters." })
    }

    if (trimmedImage) {
      try {
        const parsed = new URL(trimmedImage)
        if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
          return res.status(400).json({ error: "Invalid profile image URL." })
        }
      } catch {
        return res.status(400).json({ error: "Invalid profile image URL." })
      }
    }

    const db = getDB()
    const userIdFilter = ObjectId.isValid(req.user.id)
      ? { $or: [{ _id: new ObjectId(req.user.id) }, { id: req.user.id }] }
      : { id: req.user.id }

    const updated = await db.collection("user").findOneAndUpdate(
      userIdFilter,
      {
        $set: {
          name: trimmedName,
          image: trimmedImage || null,
          phone: trimmedPhone,
          bio: trimmedBio,
          updatedAt: new Date(),
        },
      },
      { returnDocument: "after" }
    )

    if (!updated) {
      return res.status(404).json({ error: "User not found" })
    }

    return res.json({
      profile: {
        id: updated.id || updated._id.toString(),
        name: updated.name || "",
        email: updated.email || "",
        image: updated.image || "",
        phone: updated.phone || "",
        bio: updated.bio || "",
        role: updated.role || "Admin",
        status: updated.status || "Active",
      },
    })
  } catch (err) {
    console.error("PATCH /api/admin/profile error:", err)
    return res.status(500).json({ error: "Failed to update admin profile" })
  }
})

// Public Explore Products endpoint (search + filter + sort + pagination; written in index.js)
app.get("/api/products", async (req, res) => {
  try {
    const db = getDB()
    const {
      q = "",
      category = "",
      minPrice = "",
      maxPrice = "",
      minRating = "",
      fileType = "",
      sort = "newest",
      page = "1",
      limit = "9",
    } = req.query

    const pageNum = Math.max(1, Number.parseInt(String(page), 10) || 1)
    const limitNum = Math.min(
      48,
      Math.max(1, Number.parseInt(String(limit), 10) || 9)
    )
    const skip = (pageNum - 1) * limitNum

    // Strictly return only Approved products to public users
    const match = { status: "Approved" }

    if (typeof category === "string" && category.trim() !== "") {
      match.category = category.trim()
    }

    if (typeof fileType === "string" && fileType.trim() !== "") {
      match.fileType = fileType.trim().toUpperCase()
    }

    if (typeof minRating === "string" && minRating.trim() !== "") {
      const parsedRating = Number(minRating)
      if (Number.isFinite(parsedRating) && parsedRating > 0) {
        match.averageRating = { $gte: parsedRating }
      }
    }

    if (typeof q === "string" && q.trim() !== "") {
      const escaped = q
        .trim()
        .replace(/[.*+?^${}()|[\]\\]/g, "\\$&")
      const regex = new RegExp(escaped, "i")
      match.$or = [
        { name: regex },
        { shortDescription: regex },
        { fullDescription: regex },
        { tags: regex },
        { sellerName: regex },
        { category: regex },
      ]
    }

    const effectivePriceStages = [
      {
        $addFields: {
          effectivePrice: {
            $cond: [
              {
                $and: [
                  { $ne: ["$discountPrice", null] },
                  { $gte: ["$discountPrice", 0] },
                ],
              },
              "$discountPrice",
              "$price",
            ],
          },
        },
      },
    ]

    const priceMatch = {}
    if (typeof minPrice === "string" && minPrice.trim() !== "") {
      const minP = Number(minPrice)
      if (Number.isFinite(minP) && minP >= 0) {
        priceMatch.$gte = minP
      }
    }
    if (typeof maxPrice === "string" && maxPrice.trim() !== "") {
      const maxP = Number(maxPrice)
      if (Number.isFinite(maxP) && maxP >= 0) {
        priceMatch.$lte = maxP
      }
    }
    if (Object.keys(priceMatch).length > 0) {
      effectivePriceStages.push({ $match: { effectivePrice: priceMatch } })
    }

    let sortStage = { createdAt: -1 }
    switch (String(sort)) {
      case "price_asc":
        sortStage = { effectivePrice: 1, createdAt: -1 }
        break
      case "price_desc":
        sortStage = { effectivePrice: -1, createdAt: -1 }
        break
      case "popular":
        sortStage = { totalSales: -1, averageRating: -1, createdAt: -1 }
        break
      default:
        sortStage = { createdAt: -1 }
        break
    }

    const pipeline = [
      { $match: match },
      ...effectivePriceStages,
      {
        $facet: {
          items: [
            { $sort: sortStage },
            { $skip: skip },
            { $limit: limitNum },
            {
              $project: {
                _id: 0,
                id: { $toString: "$_id" },
                name: { $ifNull: ["$name", "Untitled Product"] },
                category: { $ifNull: ["$category", "Uncategorized"] },
                shortDescription: { $ifNull: ["$shortDescription", ""] },
                thumbnail: { $ifNull: ["$thumbnail", null] },
                price: { $ifNull: ["$price", 0] },
                discountPrice: { $ifNull: ["$discountPrice", null] },
                sellerId: { $ifNull: ["$sellerId", ""] },
                sellerName: { $ifNull: ["$sellerName", "PixelMart Creator"] },
                averageRating: { $ifNull: ["$averageRating", 0] },
                reviewCount: { $ifNull: ["$reviewCount", 0] },
                totalSales: { $ifNull: ["$totalSales", 0] },
                fileType: { $ifNull: ["$fileType", "ZIP"] },
                fileSize: { $ifNull: ["$fileSize", "—"] },
                createdAt: 1,
              },
            },
          ],
          totalCount: [{ $count: "count" }],
        },
      },
    ]

    const [result, availableFileTypes] = await Promise.all([
      db.collection("products").aggregate(pipeline).toArray(),
      db
        .collection("products")
        .distinct("fileType", { status: "Approved" }),
    ])

    const items = result[0]?.items ?? []
    const total = result[0]?.totalCount?.[0]?.count ?? 0
    const totalPages = Math.max(1, Math.ceil(total / limitNum))

    return res.json({
      products: items,
      pagination: {
        total,
        page: pageNum,
        limit: limitNum,
        totalPages,
      },
      fileTypes: availableFileTypes
        .filter((ft) => typeof ft === "string" && ft.trim() !== "")
        .map((ft) => ft.toUpperCase())
        .sort(),
    })
  } catch (err) {
    console.error("GET /api/products error:", err)
    return res.status(500).json({ error: "Failed to load products" })
  }
})

// Public Product Details endpoint (Approved products only; written in index.js)
app.get("/api/products/:productId", async (req, res) => {
  try {
    const { productId } = req.params
    if (!ObjectId.isValid(productId)) {
      return res.status(404).json({ error: "Product not found" })
    }

    const db = getDB()
    const product = await db.collection("products").findOne({
      _id: new ObjectId(productId),
      status: "Approved",
    })

    if (!product) {
      return res.status(404).json({ error: "Product not found" })
    }

    const reviews = await db
      .collection("reviews")
      .find({ productId, status: { $ne: "Removed" } })
      .sort({ createdAt: -1 })
      .toArray()

    return res.json({
      product: {
        id: product._id.toString(),
        name: product.name || "Untitled Product",
        category: product.category || "Uncategorized",
        shortDescription: product.shortDescription || "",
        fullDescription: product.fullDescription || "",
        thumbnail: product.thumbnail || null,
        previewImages: Array.isArray(product.previewImages)
          ? product.previewImages
          : [],
        price: Number(product.price ?? 0),
        discountPrice:
          product.discountPrice !== null && product.discountPrice !== undefined
            ? Number(product.discountPrice)
            : null,
        sellerId: product.sellerId || "",
        sellerName: product.sellerName || "PixelMart Creator",
        averageRating: Number(product.averageRating ?? 0),
        reviewCount: Number(product.reviewCount ?? reviews.length),
        totalSales: Number(product.totalSales ?? 0),
        fileType: product.fileType || "ZIP",
        fileSize: product.fileSize || "—",
        tags: Array.isArray(product.tags) ? product.tags : [],
        createdAt: product.createdAt || null,
        updatedAt: product.updatedAt || null,
      },
      reviews: reviews.map((r) => ({
        id: r._id.toString(),
        buyerId: r.buyerId || "",
        buyerName: r.buyerName || "Verified Buyer",
        buyerImage: r.buyerImage || null,
        rating: Number(r.rating ?? 5),
        comment: r.comment || "",
        createdAt: r.createdAt || null,
        updatedAt: r.updatedAt || null,
      })),
    })
  } catch (err) {
    console.error("GET /api/products/:productId error:", err)
    return res.status(500).json({ error: "Failed to load product details" })
  }
})

// Check whether the logged-in user can submit/edit a review for this product
app.get(
  "/api/products/:productId/review-status",
  verifyToken,
  async (req, res) => {
    try {
      const { productId } = req.params
      const db = getDB()

      if (String(req.user.role || "").toLowerCase() !== "buyer") {
        return res.json({
          canReview: false,
          hasPurchased: false,
          existingReview: null,
        })
      }

      const [paidOrder, existingReview] = await Promise.all([
        db.collection("orders").findOne({
          buyerId: req.user.id,
          paymentStatus: "Paid",
          "items.productId": productId,
        }),
        db.collection("reviews").findOne({
          buyerId: req.user.id,
          productId,
          status: { $ne: "Removed" },
        }),
      ])

      return res.json({
        hasPurchased: Boolean(paidOrder),
        canReview: Boolean(paidOrder) && !existingReview,
        existingReview: existingReview
          ? {
              id: existingReview._id.toString(),
              rating: Number(existingReview.rating ?? 5),
              comment: existingReview.comment || "",
            }
          : null,
      })
    } catch (err) {
      console.error("GET /api/products/:productId/review-status error:", err)
      return res.status(500).json({ error: "Failed to check review status" })
    }
  }
)

// Public Home Page aggregation endpoint (written in index.js)
app.get("/api/home", async (_req, res) => {
  try {
    const db = getDB()

    const productProjection = {
      _id: 0,
      id: { $toString: "$_id" },
      name: { $ifNull: ["$name", "Untitled Product"] },
      category: { $ifNull: ["$category", "Uncategorized"] },
      shortDescription: { $ifNull: ["$shortDescription", ""] },
      thumbnail: { $ifNull: ["$thumbnail", null] },
      price: { $ifNull: ["$price", 0] },
      discountPrice: { $ifNull: ["$discountPrice", null] },
      sellerId: { $ifNull: ["$sellerId", ""] },
      sellerName: { $ifNull: ["$sellerName", "PixelMart Creator"] },
      averageRating: { $ifNull: ["$averageRating", 0] },
      reviewCount: { $ifNull: ["$reviewCount", 0] },
      totalSales: { $ifNull: ["$totalSales", 0] },
      fileType: { $ifNull: ["$fileType", "ZIP"] },
      fileSize: { $ifNull: ["$fileSize", "—"] },
    }

    const [
      featuredProducts,
      trendingProducts,
      recentlyAddedProducts,
      sellerProductCounts,
      sellers,
      customerReviews,
    ] = await Promise.all([
      db
        .collection("products")
        .aggregate([
          { $match: { status: "Approved" } },
          { $sort: { averageRating: -1, totalSales: -1, createdAt: -1 } },
          { $limit: 6 },
          { $project: productProjection },
        ])
        .toArray(),

      db
        .collection("products")
        .aggregate([
          { $match: { status: "Approved" } },
          { $sort: { totalSales: -1, averageRating: -1, createdAt: -1 } },
          { $limit: 3 },
          { $project: productProjection },
        ])
        .toArray(),

      db
        .collection("products")
        .aggregate([
          { $match: { status: "Approved" } },
          { $sort: { createdAt: -1 } },
          { $limit: 3 },
          { $project: productProjection },
        ])
        .toArray(),

      db
        .collection("products")
        .aggregate([
          { $match: { status: "Approved" } },
          {
            $group: {
              _id: "$sellerId",
              publishedCount: { $sum: 1 },
            },
          },
        ])
        .toArray(),

      db
        .collection("user")
        .find(
          {
            role: { $regex: /^seller$/i },
            $or: [{ status: "Active" }, { status: { $exists: false } }],
          },
          {
            projection: {
              id: 1,
              name: 1,
              image: 1,
              sellerApplication: 1,
            },
          }
        )
        .limit(8)
        .toArray(),

      db
        .collection("reviews")
        .find({ status: { $ne: "Removed" } })
        .sort({ rating: -1, createdAt: -1 })
        .limit(6)
        .toArray(),
    ])

    const countMap = new Map()
    for (const row of sellerProductCounts) {
      if (row._id) countMap.set(row._id, row.publishedCount)
    }

    const featuredCreators = sellers
      .map((s) => {
        const sellerId = s.id || s._id.toString()
        const publishedCount =
          countMap.get(sellerId) ?? countMap.get(s._id.toString()) ?? 0
        return {
          id: sellerId,
          displayName: s.sellerApplication?.storeName || s.name || "Creator",
          name: s.name || "Creator",
          image: s.image || null,
          category: s.sellerApplication?.category || "Digital Assets",
          publishedCount,
        }
      })
      .sort((a, b) => b.publishedCount - a.publishedCount)
      .slice(0, 4)

    return res.json({
      featuredProducts,
      trendingProducts,
      recentlyAddedProducts,
      featuredCreators,
      customerReviews: customerReviews.map((r) => ({
        id: r._id.toString(),
        productId: r.productId || "",
        productName: r.productName || "Digital Product",
        reviewerName: r.buyerName || "Verified Buyer",
        reviewerImage: r.buyerImage || null,
        rating: Number(r.rating ?? 5),
        comment: r.comment || "",
      })),
    })
  } catch (err) {
    console.error("GET /api/home error:", err)
    return res.status(500).json({ error: "Failed to load home page data" })
  }
})

// Stripe Payment Integration (initiated & verified on Express backend; written in index.js)
function getStripeClient() {
  const secretKey = process.env.STRIPE_SECRET_KEY
  if (!secretKey) return null
  return new Stripe(secretKey)
}

app.post(
  "/api/payments/stripe/create-checkout-session",
  verifyToken,
  verifyBuyer,
  async (req, res) => {
    try {
      const stripe = getStripeClient()
      if (!stripe) {
        return res.status(503).json({
          error:
            "Stripe is not configured on the backend. Add STRIPE_SECRET_KEY to pixelmart-backend/.env.",
        })
      }

      const { productIds } = req.body || {}
      if (!Array.isArray(productIds) || productIds.length === 0) {
        return res
          .status(400)
          .json({ error: "Your cart is empty. Add at least one product." })
      }

      const uniqueIds = Array.from(
        new Set(
          productIds.filter(
            (id) => typeof id === "string" && ObjectId.isValid(id)
          )
        )
      )

      if (uniqueIds.length === 0) {
        return res.status(400).json({ error: "No valid product IDs provided." })
      }

      const db = getDB()
      const products = await db
        .collection("products")
        .find({
          _id: { $in: uniqueIds.map((id) => new ObjectId(id)) },
          status: "Approved",
        })
        .toArray()

      if (products.length === 0) {
        return res
          .status(404)
          .json({ error: "No approved products found for checkout." })
      }

      // Compute all prices strictly on the backend from MongoDB records
      let subtotal = 0
      let discount = 0

      const orderItems = products.map((p) => {
        const regularPrice = Number(p.price ?? 0)
        const hasDiscount =
          p.discountPrice !== null &&
          p.discountPrice !== undefined &&
          Number(p.discountPrice) < regularPrice
        const effectivePrice = hasDiscount
          ? Number(p.discountPrice)
          : regularPrice

        subtotal += regularPrice
        if (hasDiscount) {
          discount += regularPrice - effectivePrice
        }

        return {
          productId: p._id.toString(),
          sellerId: p.sellerId || "",
          name: p.name || "Digital Product",
          thumbnail: p.thumbnail || null,
          price: Number(effectivePrice.toFixed(2)),
          originalPrice: Number(regularPrice.toFixed(2)),
          quantity: 1,
          fileType: p.fileType || "ZIP",
          fileSize: p.fileSize || "—",
        }
      })

      const totalAmount = Number(Math.max(0, subtotal - discount).toFixed(2))
      const orderNumber = `PM-${Date.now()}-${crypto
        .randomBytes(2)
        .toString("hex")
        .toUpperCase()}`
      const now = new Date().toISOString()

      const orderDoc = {
        orderNumber,
        buyerId: req.user.id,
        buyerName: req.user.name,
        buyerEmail: req.user.email,
        items: orderItems,
        subtotal: Number(subtotal.toFixed(2)),
        discount: Number(discount.toFixed(2)),
        totalAmount,
        currency: "USD",
        paymentGateway: "Stripe",
        paymentStatus: "Pending",
        orderStatus: "Processing",
        transactionId: null,
        stripeSessionId: null,
        createdAt: now,
        paidAt: null,
      }

      const insertResult = await db.collection("orders").insertOne(orderDoc)
      const orderId = insertResult.insertedId.toString()

      const frontendBaseUrl = (
        process.env.FRONTEND_URL || "http://localhost:3000"
      )
        .split(",")[0]
        .trim()

      const lineItems = orderItems.map((item) => ({
        price_data: {
          currency: "usd",
          product_data: {
            name: item.name,
            ...(item.thumbnail ? { images: [item.thumbnail] } : {}),
          },
          unit_amount: Math.max(50, Math.round(item.price * 100)),
        },
        quantity: 1,
      }))

      const session = await stripe.checkout.sessions.create({
        mode: "payment",
        customer_email: req.user.email,
        line_items: lineItems,
        metadata: {
          orderId,
          orderNumber,
          buyerId: req.user.id,
        },
        success_url: `${frontendBaseUrl}/payment/success?session_id={CHECKOUT_SESSION_ID}`,
        cancel_url: `${frontendBaseUrl}/payment/cancelled?order_id=${orderId}`,
      })

      await db.collection("orders").updateOne(
        { _id: insertResult.insertedId },
        {
          $set: {
            stripeSessionId: session.id,
            gatewayReference: session.id,
          },
        }
      )

      return res.status(201).json({
        url: session.url,
        sessionId: session.id,
        orderId,
      })
    } catch (err) {
      console.error("POST /api/payments/stripe/create-checkout-session error:", err)
      return res
        .status(500)
        .json({ error: "Failed to initiate Stripe checkout session" })
    }
  }
)

app.post(
  "/api/payments/stripe/verify",
  verifyToken,
  verifyBuyer,
  async (req, res) => {
    try {
      const stripe = getStripeClient()
      if (!stripe) {
        return res.status(503).json({
          error: "Stripe is not configured on the backend.",
        })
      }

      const { sessionId } = req.body || {}
      if (!sessionId || typeof sessionId !== "string") {
        return res.status(400).json({ error: "Missing Stripe sessionId." })
      }

      const session = await stripe.checkout.sessions.retrieve(sessionId)
      const orderId = session.metadata?.orderId

      const db = getDB()
      const orderFilter =
        orderId && ObjectId.isValid(orderId)
          ? { _id: new ObjectId(orderId), buyerId: req.user.id }
          : { stripeSessionId: sessionId, buyerId: req.user.id }

      const order = await db.collection("orders").findOne(orderFilter)
      if (!order) {
        return res.status(404).json({ error: "Order not found." })
      }

      if (session.payment_status !== "paid") {
        await db.collection("orders").updateOne(
          { _id: order._id, paymentStatus: { $ne: "Paid" } },
          {
            $set: {
              paymentStatus: "Failed",
              orderStatus: "Cancelled",
            },
          }
        )
        return res.status(400).json({
          verified: false,
          error: "Payment was not completed.",
        })
      }

      const alreadyPaid = order.paymentStatus === "Paid"
      const transactionId =
        typeof session.payment_intent === "string"
          ? session.payment_intent
          : session.id
      const paidAt = new Date().toISOString()

      if (!alreadyPaid) {
        await db.collection("orders").updateOne(
          { _id: order._id },
          {
            $set: {
              paymentStatus: "Paid",
              orderStatus: "Completed",
              transactionId,
              gatewayReference: session.id,
              paidAt,
              validatedAt: paidAt,
            },
          }
        )

        // Increment totalSales for each purchased product once
        const items = Array.isArray(order.items) ? order.items : []
        await Promise.all(
          items
            .filter((item) => item.productId && ObjectId.isValid(item.productId))
            .map((item) =>
              db.collection("products").updateOne(
                { _id: new ObjectId(item.productId) },
                { $inc: { totalSales: Number(item.quantity || 1) } }
              )
            )
        )
      }

      return res.json({
        verified: true,
        order: {
          id: order._id.toString(),
          orderNumber: order.orderNumber || order._id.toString(),
          transactionId: order.transactionId || transactionId,
          totalAmount: Number(order.totalAmount ?? 0),
          paymentStatus: "Paid",
          paidAt: order.paidAt || paidAt,
        },
      })
    } catch (err) {
      console.error("POST /api/payments/stripe/verify error:", err)
      return res
        .status(500)
        .json({ error: "Failed to verify Stripe payment." })
    }
  }
)

app.listen(port, () => {
  console.log(`PixelMart backend listening on port ${port}`)
})
