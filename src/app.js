
import express from "express";
import cors from "cors";
import { ObjectId } from "mongodb";

import chatbotRoutes from "./modules/chatbot/chatbot.routes.js";
import { verifyAuth } from "./middlewares/verifyAuth.js";
import { getDB } from "./config/db.js";

const app = express();

// CORS Configuration
app.use(
  cors({
    origin: ["http://localhost:3000"],
    credentials: true,
    methods: ["GET", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"],
    allowedHeaders: ["Content-Type", "Authorization"],
  })
);

// Middleware
app.use(express.json());
app.use(express.urlencoded({ extended: true }));

// Health Check API
app.get("/", (req, res) => {
  return res.status(200).json({
    success: true,
    message: "Welcome to BloodLink API",
    status: "Server is running",
  });
});

// Get Logged-in User Profile API
app.get("/api/profile", verifyAuth, async (req, res) => {
  try {
    const db = getDB();
    const userId = req.user.id;

    // Support String and ObjectId
    const userQueries = [{ _id: userId }];

    if (ObjectId.isValid(userId)) {
      userQueries.push({
        _id: new ObjectId(userId),
      });
    }

    const user = await db.collection("user").findOne(
      {
        $or: userQueries,
      },
      {
        projection: {
          name: 1,
          email: 1,
          image: 1,
          phone: 1,
          bloodGroup: 1,
          district: 1,
          upazila: 1,
          role: 1,
          status: 1,
        },
      }
    );

    if (!user) {
      return res.status(404).json({
        success: false,
        message: "User profile not found",
      });
    }

    return res.status(200).json({
      success: true,
      message: "Profile retrieved successfully",
      data: {
        name: user.name || "",
        email: user.email || "",
        image: user.image || "",
        phone: user.phone || "",
        bloodGroup: user.bloodGroup || "",
        district: user.district || "",
        upazila: user.upazila || "",
        role: user.role || "donor",
        status: user.status || "active",
      },
    });
  } catch (error) {
    console.error("Get Profile Error:", error);

    return res.status(500).json({
      success: false,
      message: "Failed to retrieve profile",
    });
  }
});

// Chatbot API
app.use("/api/chatbot", chatbotRoutes);

// 404 Handler
app.use((req, res) => {
  return res.status(404).json({
    success: false,
    message: "API route not found",
  });
});

export default app;
