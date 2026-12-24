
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

// Reusable MongoDB User Query
const getUserQuery = (userId) => {
  const queries = [{ _id: userId }];

  if (ObjectId.isValid(userId)) {
    queries.push({ _id: new ObjectId(userId) });
  }

  return { $or: queries };
};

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

    const user = await db.collection("user").findOne(
      getUserQuery(req.user.id),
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

// Update Logged-in User Profile API
app.post("/api/profile/update", verifyAuth, async (req, res) => {
  try {
    const db = getDB();

    // Only these fields can be updated by the user
    const allowedFields = [
      "name",
      "image",
      "phone",
      "bloodGroup",
      "district",
      "upazila",
    ];

    const updateData = {};

    for (const field of allowedFields) {
      if (Object.prototype.hasOwnProperty.call(req.body, field)) {
        if (typeof req.body[field] !== "string") {
          return res.status(400).json({
            success: false,
            message: `${field} must be a string`,
          });
        }

        updateData[field] = req.body[field].trim();
      }
    }

    if (Object.keys(updateData).length === 0) {
      return res.status(400).json({
        success: false,
        message: "No valid profile information provided",
      });
    }

    const result = await db.collection("user").updateOne(
      getUserQuery(req.user.id),
      {
        $set: updateData,
      }
    );

    if (result.matchedCount === 0) {
      return res.status(404).json({
        success: false,
        message: "User profile not found",
      });
    }

    // Return updated profile
    const updatedUser = await db.collection("user").findOne(
      getUserQuery(req.user.id),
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

    return res.status(200).json({
      success: true,
      message: "Profile updated successfully",
      data: {
        name: updatedUser.name || "",
        email: updatedUser.email || "",
        image: updatedUser.image || "",
        phone: updatedUser.phone || "",
        bloodGroup: updatedUser.bloodGroup || "",
        district: updatedUser.district || "",
        upazila: updatedUser.upazila || "",
        role: updatedUser.role || "donor",
        status: updatedUser.status || "active",
      },
    });
  } catch (error) {
    console.error("Update Profile Error:", error);

    return res.status(500).json({
      success: false,
      message: "Failed to update profile",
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
