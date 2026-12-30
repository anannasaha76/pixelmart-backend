import { getDB } from "../../config/db.js"

export async function getBuyerOverview(req, res) {
  try {
    const buyerId = req.user.id
    const db = getDB()

    const [orderStatsResult, recentPurchases, recentDownloads, totalReviews] =
      await Promise.all([
        db
          .collection("orders")
          .aggregate([
            { $match: { buyerId, paymentStatus: "Paid" } },
            {
              $group: {
                _id: null,
                totalPurchases: { $sum: 1 },
                totalAmountSpent: { $sum: { $ifNull: ["$totalAmount", 0] } },
                productIds: { $push: "$items.productId" },
              },
            },
            {
              $project: {
                _id: 0,
                totalPurchases: 1,
                totalAmountSpent: 1,
                downloadableProducts: {
                  $size: {
                    $reduce: {
                      input: "$productIds",
                      initialValue: [],
                      in: {
                        $setUnion: ["$$value", { $ifNull: ["$$this", []] }],
                      },
                    },
                  },
                },
              },
            },
          ])
          .toArray(),

        db
          .collection("orders")
          .aggregate([
            { $match: { buyerId } },
            { $sort: { createdAt: -1 } },
            { $limit: 5 },
            {
              $project: {
                _id: 0,
                id: { $toString: "$_id" },
                orderNumber: { $ifNull: ["$orderNumber", { $toString: "$_id" }] },
                itemsCount: { $size: { $ifNull: ["$items", []] } },
                productNames: {
                  $map: {
                    input: { $ifNull: ["$items", []] },
                    as: "item",
                    in: "$$item.name",
                  },
                },
                totalAmount: { $ifNull: ["$totalAmount", 0] },
                paymentStatus: { $ifNull: ["$paymentStatus", "Pending"] },
                orderStatus: { $ifNull: ["$orderStatus", "Processing"] },
                createdAt: 1,
              },
            },
          ])
          .toArray(),

        db
          .collection("orders")
          .aggregate([
            { $match: { buyerId, paymentStatus: "Paid" } },
            { $unwind: "$items" },
            {
              $sort: {
                "items.lastDownloadedAt": -1,
                createdAt: -1,
              },
            },
            { $limit: 5 },
            {
              $project: {
                _id: 0,
                orderId: { $toString: "$_id" },
                productId: "$items.productId",
                name: "$items.name",
                thumbnail: "$items.thumbnail",
                fileType: { $ifNull: ["$items.fileType", "ZIP"] },
                fileSize: { $ifNull: ["$items.fileSize", "—"] },
                accessedAt: {
                  $ifNull: ["$items.lastDownloadedAt", "$createdAt"],
                },
              },
            },
          ])
          .toArray(),

        db.collection("reviews").countDocuments({ buyerId }),
      ])

    const stats = orderStatsResult[0] ?? {
      totalPurchases: 0,
      totalAmountSpent: 0,
      downloadableProducts: 0,
    }

    return res.json({
      stats: {
        totalPurchases: stats.totalPurchases,
        totalAmountSpent: stats.totalAmountSpent,
        downloadableProducts: stats.downloadableProducts,
        totalReviews,
      },
      recentPurchases,
      recentlyAccessedDownloads: recentDownloads,
    })
  } catch (err) {
    console.error("getBuyerOverview error:", err)
    return res.status(500).json({ error: "Failed to load buyer overview" })
  }
}
