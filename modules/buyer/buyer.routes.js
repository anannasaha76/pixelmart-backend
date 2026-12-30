import { Router } from "express"
import { verifyBuyer, verifyToken } from "../../middleware/auth.js"
import { getBuyerOverview } from "./buyer.controller.js"

const router = Router()

router.use(verifyToken, verifyBuyer)
router.get("/overview", getBuyerOverview)

export default router
