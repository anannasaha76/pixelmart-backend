import express from "express"
import cors from "cors"
import "dotenv/config"

import { connectToMongoDB } from "./config/db.js"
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

app.use("/api/buyer", buyerRoutes)

app.listen(port, () => {
  console.log(`PixelMart backend listening on port ${port}`)
})
