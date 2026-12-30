import express from "express"
import cors from "cors"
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
      { $match: { productId } },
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
        .find({ buyerId })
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

app.listen(port, () => {
  console.log(`PixelMart backend listening on port ${port}`)
})
