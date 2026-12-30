import { ObjectId } from "mongodb"
import { getDB } from "../config/db.js"

function extractSessionToken(req) {
  const authHeader = req.headers.authorization
  if (authHeader && authHeader.startsWith("Bearer ")) {
    return authHeader.slice(7).trim()
  }

  const cookieHeader = req.headers.cookie
  if (!cookieHeader) return null

  const cookies = cookieHeader.split(";")
  for (const rawCookie of cookies) {
    const [rawName, ...rest] = rawCookie.trim().split("=")
    if (
      rawName === "better-auth.session_token" ||
      rawName === "__Secure-better-auth.session_token"
    ) {
      const value = decodeURIComponent(rest.join("="))
      // Better Auth signed cookies may be formatted as "<token>.<signature>"
      return value.split(".")[0]
    }
  }

  return null
}

export async function verifyToken(req, res, next) {
  try {
    const token = extractSessionToken(req)
    if (!token) {
      return res.status(401).json({ error: "Unauthorized: Missing token" })
    }

    const db = getDB()
    const session = await db.collection("session").findOne({ token })

    if (!session) {
      return res.status(401).json({ error: "Unauthorized: Invalid session" })
    }

    if (session.expiresAt && new Date(session.expiresAt) <= new Date()) {
      return res.status(401).json({ error: "Unauthorized: Session expired" })
    }

    const userIdFilter = ObjectId.isValid(session.userId)
      ? { $or: [{ _id: new ObjectId(session.userId) }, { id: session.userId }] }
      : { id: session.userId }

    const user = await db.collection("user").findOne(userIdFilter)
    if (!user) {
      return res.status(401).json({ error: "Unauthorized: User not found" })
    }

    if (user.status === "Blocked") {
      return res.status(403).json({
        error: "Forbidden: Your account has been blocked by an administrator",
      })
    }

    req.user = {
      id: user.id || user._id.toString(),
      name: user.name,
      email: user.email,
      image: user.image || null,
      role: user.role || "Buyer",
      status: user.status || "Active",
    }

    next()
  } catch (err) {
    console.error("verifyToken error:", err)
    return res.status(500).json({ error: "Authentication verification failed" })
  }
}

export function requireRoles(...allowedRoles) {
  return (req, res, next) => {
    if (!req.user) {
      return res.status(401).json({ error: "Unauthorized" })
    }

    const normalizedUserRole = String(req.user.role || "").toLowerCase()
    const isAllowed = allowedRoles.some(
      (role) => role.toLowerCase() === normalizedUserRole
    )

    if (!isAllowed) {
      return res.status(403).json({
        error: `Forbidden: Requires ${allowedRoles.join(" or ")} role`,
      })
    }

    next()
  }
}

export const verifyBuyer = requireRoles("Buyer")
export const verifySeller = requireRoles("Seller")
export const verifyAdmin = requireRoles("Admin")
