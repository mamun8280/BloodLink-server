
import express from "express";
import cors from "cors";
import { ObjectId } from "mongodb";

import chatbotRoutes from "./modules/chatbot/chatbot.routes.js";
import { verifyAuth, authorizeRole } from "./middlewares/verifyAuth.js";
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

// Reusable Profile Projection
const profileProjection = {
  name: 1,
  email: 1,
  image: 1,
  phone: 1,
  bloodGroup: 1,
  district: 1,
  upazila: 1,
  role: 1,
  status: 1,
};

// Reusable Profile Response
const formatProfile = (user) => ({
  name: user.name || "",
  email: user.email || "",
  image: user.image || "",
  phone: user.phone || "",
  bloodGroup: user.bloodGroup || "",
  district: user.district || "",
  upazila: user.upazila || "",
  role: user.role || "donor",
  status: user.status || "active",
});

// Health Check API
app.get("/", (req, res) => {
  return res.status(200).json({
    success: true,
    message: "Welcome to BloodLink API",
    status: "Server is running",
  });
});

// ==========================================
// GET LOGGED-IN USER PROFILE API
// ==========================================
app.get("/api/profile", verifyAuth, async (req, res) => {
  try {
    const db = getDB();

    const user = await db.collection("user").findOne(
      getUserQuery(req.user.id),
      { projection: profileProjection }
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
      data: formatProfile(user),
    });
  } catch (error) {
    console.error("Get Profile Error:", error);

    return res.status(500).json({
      success: false,
      message: "Failed to retrieve profile",
    });
  }
});

// ==========================================
// POST UPDATE LOGGED-IN USER PROFILE API
// ==========================================
app.post("/api/profile/update", verifyAuth, async (req, res) => {
  try {
    const db = getDB();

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

    if (
      ("name" in updateData && !updateData.name) ||
      ("phone" in updateData && !updateData.phone) ||
      ("bloodGroup" in updateData && !updateData.bloodGroup) ||
      ("district" in updateData && !updateData.district) ||
      ("upazila" in updateData && !updateData.upazila)
    ) {
      return res.status(400).json({
        success: false,
        message: "Profile fields cannot be empty",
      });
    }

    const result = await db.collection("user").updateOne(
      getUserQuery(req.user.id),
      { $set: updateData }
    );

    if (result.matchedCount === 0) {
      return res.status(404).json({
        success: false,
        message: "User profile not found",
      });
    }

    const updatedUser = await db.collection("user").findOne(
      getUserQuery(req.user.id),
      { projection: profileProjection }
    );

    if (!updatedUser) {
      return res.status(404).json({
        success: false,
        message: "Updated profile not found",
      });
    }

    return res.status(200).json({
      success: true,
      message: "Profile updated successfully",
      data: formatProfile(updatedUser),
    });
  } catch (error) {
    console.error("Update Profile Error:", error);

    return res.status(500).json({
      success: false,
      message: "Failed to update profile",
    });
  }
});

// ==========================================
// API 1: GET MY DONATION REQUESTS
// GET /api/donation-requests/my
// ==========================================
app.get(
  "/api/donation-requests/my",
  verifyAuth,
  authorizeRole("donor"),
  async (req, res) => {
    try {
      const db = getDB();
      const { status, page = 1, limit = 10 } = req.query;

      const allowedStatuses = [
        "pending",
        "inprogress",
        "done",
        "canceled",
      ];

      if (status && !allowedStatuses.includes(status)) {
        return res.status(400).json({
          success: false,
          message: "Invalid donation request status",
        });
      }

      const currentPage = Math.max(1, Number.parseInt(page, 10) || 1);
      const pageLimit = Math.min(
        100,
        Math.max(1, Number.parseInt(limit, 10) || 10)
      );

      const query = {
        requesterId: req.user.id,
      };

      if (status) {
        query.status = status;
      }

      const collection = db.collection("donationRequests");
      const total = await collection.countDocuments(query);

      const requests = await collection
        .find(query)
        .sort({ createdAt: -1 })
        .skip((currentPage - 1) * pageLimit)
        .limit(pageLimit)
        .toArray();

      return res.status(200).json({
        success: true,
        message: "Your donation requests retrieved successfully",
        data: requests,
        pagination: {
          total,
          page: currentPage,
          limit: pageLimit,
          totalPages: Math.ceil(total / pageLimit),
        },
      });
    } catch (error) {
      console.error("Get My Donation Requests Error:", error);

      return res.status(500).json({
        success: false,
        message: "Failed to retrieve your donation requests",
      });
    }
  }
);

// ==========================================
// API 2: GET SINGLE DONATION REQUEST DETAILS
// GET /api/donation-requests/:id
// ==========================================
app.get(
  "/api/donation-requests/:id",
  verifyAuth,
  authorizeRole("donor"),
  async (req, res) => {
    try {
      const { id } = req.params;

      if (!ObjectId.isValid(id)) {
        return res.status(400).json({
          success: false,
          message: "Invalid donation request ID",
        });
      }

      const db = getDB();

      const request = await db.collection("donationRequests").findOne({
        _id: new ObjectId(id),
        requesterId: req.user.id,
      });

      if (!request) {
        return res.status(404).json({
          success: false,
          message: "Donation request not found",
        });
      }

      return res.status(200).json({
        success: true,
        message: "Donation request details retrieved successfully",
        data: request,
      });
    } catch (error) {
      console.error("Get Donation Request Details Error:", error);

      return res.status(500).json({
        success: false,
        message: "Failed to retrieve donation request details",
      });
    }
  }
);

// ==========================================
// API 3: UPDATE DONATION REQUEST
// PATCH /api/donation-requests/:id
// ==========================================
app.patch(
  "/api/donation-requests/:id",
  verifyAuth,
  authorizeRole("donor"),
  async (req, res) => {
    try {
      const { id } = req.params;

      if (!ObjectId.isValid(id)) {
        return res.status(400).json({
          success: false,
          message: "Invalid donation request ID",
        });
      }

      const allowedFields = [
        "recipientName",
        "recipientDistrict",
        "recipientUpazila",
        "hospitalName",
        "fullAddress",
        "bloodGroup",
        "donationDate",
        "donationTime",
        "requestMessage",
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
          message: "No valid update information provided",
        });
      }

      const requiredFields = [
        "recipientName",
        "recipientDistrict",
        "recipientUpazila",
        "hospitalName",
        "fullAddress",
        "bloodGroup",
        "donationDate",
        "donationTime",
      ];

      for (const field of requiredFields) {
        if (field in updateData && !updateData[field]) {
          return res.status(400).json({
            success: false,
            message: `${field} cannot be empty`,
          });
        }
      }

      const allowedBloodGroups = [
        "A+",
        "A-",
        "B+",
        "B-",
        "AB+",
        "AB-",
        "O+",
        "O-",
      ];

      if (
        "bloodGroup" in updateData &&
        !allowedBloodGroups.includes(updateData.bloodGroup)
      ) {
        return res.status(400).json({
          success: false,
          message: "Invalid blood group",
        });
      }

      const db = getDB();
      const collection = db.collection("donationRequests");

      const result = await collection.updateOne(
        {
          _id: new ObjectId(id),
          requesterId: req.user.id,
          status: "pending",
        },
        {
          $set: {
            ...updateData,
            updatedAt: new Date(),
          },
        }
      );

      if (result.matchedCount === 0) {
        const existingRequest = await collection.findOne({
          _id: new ObjectId(id),
          requesterId: req.user.id,
        });

        if (!existingRequest) {
          return res.status(404).json({
            success: false,
            message: "Donation request not found",
          });
        }

        return res.status(403).json({
          success: false,
          message: "Only pending donation requests can be edited",
        });
      }

      const updatedRequest = await collection.findOne({
        _id: new ObjectId(id),
        requesterId: req.user.id,
      });

      return res.status(200).json({
        success: true,
        message: "Donation request updated successfully",
        data: updatedRequest,
      });
    } catch (error) {
      console.error("Update Donation Request Error:", error);

      return res.status(500).json({
        success: false,
        message: "Failed to update donation request",
      });
    }
  }
);

// ==========================================
// API 4: UPDATE DONATION REQUEST STATUS
// PATCH /api/donation-requests/:id/status
// ==========================================
app.patch(
  "/api/donation-requests/:id/status",
  verifyAuth,
  authorizeRole("donor"),
  async (req, res) => {
    try {
      const { id } = req.params;
      const { status } = req.body;

      if (!ObjectId.isValid(id)) {
        return res.status(400).json({
          success: false,
          message: "Invalid donation request ID",
        });
      }

      const allowedStatuses = ["done", "canceled"];

      if (!allowedStatuses.includes(status)) {
        return res.status(400).json({
          success: false,
          message: "Status must be either done or canceled",
        });
      }

      const db = getDB();
      const collection = db.collection("donationRequests");

      const result = await collection.updateOne(
        {
          _id: new ObjectId(id),
          requesterId: req.user.id,
          status: "inprogress",
        },
        {
          $set: {
            status,
            updatedAt: new Date(),
          },
        }
      );

      if (result.matchedCount === 0) {
        const existingRequest = await collection.findOne({
          _id: new ObjectId(id),
          requesterId: req.user.id,
        });

        if (!existingRequest) {
          return res.status(404).json({
            success: false,
            message: "Donation request not found",
          });
        }

        return res.status(400).json({
          success: false,
          message: "Only inprogress requests can be marked as done or canceled",
        });
      }

      const updatedRequest = await collection.findOne({
        _id: new ObjectId(id),
        requesterId: req.user.id,
      });

      return res.status(200).json({
        success: true,
        message: `Donation request marked as ${status} successfully`,
        data: updatedRequest,
      });
    } catch (error) {
      console.error("Update Donation Request Status Error:", error);

      return res.status(500).json({
        success: false,
        message: "Failed to update donation request status",
      });
    }
  }
);

// ==========================================
// API 5: DELETE DONATION REQUEST
// DELETE /api/donation-requests/:id
// ==========================================
app.delete(
  "/api/donation-requests/:id",
  verifyAuth,
  authorizeRole("donor"),
  async (req, res) => {
    try {
      const { id } = req.params;

      if (!ObjectId.isValid(id)) {
        return res.status(400).json({
          success: false,
          message: "Invalid donation request ID",
        });
      }

      const db = getDB();
      const collection = db.collection("donationRequests");

      // Delete only the authenticated donor's pending request
      const result = await collection.deleteOne({
        _id: new ObjectId(id),
        requesterId: req.user.id,
        status: "pending",
      });

      if (result.deletedCount === 0) {
        const existingRequest = await collection.findOne({
          _id: new ObjectId(id),
          requesterId: req.user.id,
        });

        if (!existingRequest) {
          return res.status(404).json({
            success: false,
            message: "Donation request not found",
          });
        }

        return res.status(403).json({
          success: false,
          message: "Only pending donation requests can be deleted",
        });
      }

      return res.status(200).json({
        success: true,
        message: "Donation request deleted successfully",
      });
    } catch (error) {
      console.error("Delete Donation Request Error:", error);

      return res.status(500).json({
        success: false,
        message: "Failed to delete donation request",
      });
    }
  }
);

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
