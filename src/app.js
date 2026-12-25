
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
// API 0: CREATE DONATION REQUEST
// POST /api/donation-requests
// ==========================================
app.post(
  "/api/donation-requests",
  verifyAuth,
  authorizeRole("donor"),
  async (req, res) => {
    try {
      const db = getDB();

      const {
        recipientName,
        recipientDistrict,
        recipientUpazila,
        hospitalName,
        fullAddress,
        bloodGroup,
        donationDate,
        donationTime,
        requestMessage,
      } = req.body;

      // Validate required fields
      const requiredFields = {
        recipientName,
        recipientDistrict,
        recipientUpazila,
        hospitalName,
        fullAddress,
        bloodGroup,
        donationDate,
        donationTime,
        requestMessage,
      };

      for (const [field, value] of Object.entries(requiredFields)) {
        if (typeof value !== "string" || !value.trim()) {
          return res.status(400).json({
            success: false,
            message: `${field} is required`,
          });
        }
      }

      // Clean input values
      const cleanData = {
        recipientName: recipientName.trim(),
        recipientDistrict: recipientDistrict.trim(),
        recipientUpazila: recipientUpazila.trim(),
        hospitalName: hospitalName.trim(),
        fullAddress: fullAddress.trim(),
        bloodGroup: bloodGroup.trim().toUpperCase(),
        donationDate: donationDate.trim(),
        donationTime: donationTime.trim(),
        requestMessage: requestMessage.trim(),
      };

      // Validate field lengths
      if (cleanData.recipientName.length > 100) {
        return res.status(400).json({
          success: false,
          message: "Recipient name cannot exceed 100 characters",
        });
      }

      if (cleanData.hospitalName.length > 150) {
        return res.status(400).json({
          success: false,
          message: "Hospital name cannot exceed 150 characters",
        });
      }

      if (cleanData.fullAddress.length > 250) {
        return res.status(400).json({
          success: false,
          message: "Full address cannot exceed 250 characters",
        });
      }

      if (cleanData.requestMessage.length > 1000) {
        return res.status(400).json({
          success: false,
          message: "Request message cannot exceed 1000 characters",
        });
      }

      // Validate blood group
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

      if (!allowedBloodGroups.includes(cleanData.bloodGroup)) {
        return res.status(400).json({
          success: false,
          message: "Invalid blood group",
        });
      }

      // Validate date format
      if (!/^\d{4}-\d{2}-\d{2}$/.test(cleanData.donationDate)) {
        return res.status(400).json({
          success: false,
          message: "Invalid donation date",
        });
      }

      const parsedDate = new Date(
        `${cleanData.donationDate}T00:00:00`
      );

      if (
        Number.isNaN(parsedDate.getTime()) ||
        parsedDate.toISOString().slice(0, 10) !== cleanData.donationDate
      ) {
        return res.status(400).json({
          success: false,
          message: "Invalid donation date",
        });
      }

      // Validate time format
      if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(cleanData.donationTime)) {
        return res.status(400).json({
          success: false,
          message: "Invalid donation time",
        });
      }

      // Get requester information from authenticated user
      if (!req.user.id || !req.user.name || !req.user.email) {
        return res.status(400).json({
          success: false,
          message: "Requester account information is incomplete",
        });
      }

      // Create donation request document
      const newRequest = {
        requesterId: req.user.id,
        requesterName: req.user.name,
        requesterEmail: req.user.email,

        ...cleanData,

        status: "pending",
        createdAt: new Date(),
        updatedAt: new Date(),
      };

      const result = await db
        .collection("donationRequests")
        .insertOne(newRequest);

      const savedRequest = await db
        .collection("donationRequests")
        .findOne({
          _id: result.insertedId,
        });

      return res.status(201).json({
        success: true,
        message: "Donation request created successfully",
        data: savedRequest,
      });
    } catch (error) {
      console.error("Create Donation Request Error:", error);

      return res.status(500).json({
        success: false,
        message: "Failed to create donation request",
      });
    }
  }
);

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
