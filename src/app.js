
import express from "express";
import cors from "cors";
import { ObjectId } from "mongodb";

import chatbotRoutes from "./modules/chatbot/chatbot.routes.js";
import { verifyAuth, authorizeRole } from "./middlewares/verifyAuth.js";
import { getDB } from "./config/db.js";

const app = express();

// ==========================================
// CORS CONFIGURATION
// ==========================================
app.use(
  cors({
    origin: ["http://localhost:3000"],
    credentials: true,
    methods: ["GET", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"],
    allowedHeaders: ["Content-Type", "Authorization"],
  })
);

// ==========================================
// MIDDLEWARE
// ==========================================
app.use(express.json());
app.use(express.urlencoded({ extended: true }));

// ==========================================
// REUSABLE USER QUERY
// ==========================================
const getUserQuery = (userId) => {
  const queries = [{ _id: String(userId) }];

  if (ObjectId.isValid(String(userId))) {
    queries.push({ _id: new ObjectId(String(userId)) });
  }

  return { $or: queries };
};

// ==========================================
// REUSABLE DONATION REQUEST OWNER QUERY
// ==========================================
const getRequesterQuery = (user) => {
  const requesterIds = new Set();

  if (user?.id) requesterIds.add(String(user.id));
  if (user?._id) requesterIds.add(String(user._id));

  const conditions = [];

  for (const id of requesterIds) {
    conditions.push({ requesterId: id });

    if (ObjectId.isValid(id)) {
      conditions.push({ requesterId: new ObjectId(id) });
    }
  }

  return { $or: conditions };
};

// ==========================================
// PROFILE PROJECTION
// ==========================================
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

// ==========================================
// FORMAT PROFILE
// ==========================================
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

// ==========================================
// HEALTH CHECK API
// ==========================================
app.get("/", (req, res) => {
  return res.status(200).json({
    success: true,
    message: "Welcome to BloodLink API",
    status: "Server is running",
  });
});

// ==========================================
// GET LOGGED-IN USER PROFILE
// GET /api/profile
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
// UPDATE LOGGED-IN USER PROFILE
// POST /api/profile/update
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

      const requiredFields = {
        recipientName,
        recipientDistrict,
        recipientUpazila,
        hospitalName,
        fullAddress,
        bloodGroup,
        donationDate,
        donationTime,
      };

      for (const [field, value] of Object.entries(requiredFields)) {
        if (typeof value !== "string" || !value.trim()) {
          return res.status(400).json({
            success: false,
            message: `${field} is required`,
          });
        }
      }

      if (
        requestMessage !== undefined &&
        typeof requestMessage !== "string"
      ) {
        return res.status(400).json({
          success: false,
          message: "Request message must be a string",
        });
      }

      const cleanData = {
        recipientName: recipientName.trim(),
        recipientDistrict: recipientDistrict.trim(),
        recipientUpazila: recipientUpazila.trim(),
        hospitalName: hospitalName.trim(),
        fullAddress: fullAddress.trim(),
        bloodGroup: bloodGroup.trim().toUpperCase(),
        donationDate: donationDate.trim(),
        donationTime: donationTime.trim(),
        requestMessage:
          typeof requestMessage === "string"
            ? requestMessage.trim()
            : "",
      };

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

      const allowedBloodGroups = [
        "A+", "A-", "B+", "B-", "AB+", "AB-", "O+", "O-",
      ];

      if (!allowedBloodGroups.includes(cleanData.bloodGroup)) {
        return res.status(400).json({
          success: false,
          message: "Invalid blood group",
        });
      }

      const dateMatch = /^(\d{4})-(\d{2})-(\d{2})$/.exec(
        cleanData.donationDate
      );

      if (!dateMatch) {
        return res.status(400).json({
          success: false,
          message: "Invalid donation date",
        });
      }

      const year = Number(dateMatch[1]);
      const month = Number(dateMatch[2]);
      const day = Number(dateMatch[3]);

      const parsedDate = new Date(Date.UTC(year, month - 1, day));

      if (
        parsedDate.getUTCFullYear() !== year ||
        parsedDate.getUTCMonth() !== month - 1 ||
        parsedDate.getUTCDate() !== day
      ) {
        return res.status(400).json({
          success: false,
          message: "Invalid donation date",
        });
      }

      if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(cleanData.donationTime)) {
        return res.status(400).json({
          success: false,
          message: "Invalid donation time",
        });
      }

      const requesterId = req.user?.id || req.user?._id;

      if (!requesterId || !req.user.name || !req.user.email) {
        return res.status(400).json({
          success: false,
          message: "Requester account information is incomplete",
        });
      }

      const newRequest = {
        requesterId: String(requesterId),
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
        .findOne({ _id: result.insertedId });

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

      const currentPage = Math.max(
        1,
        Number.parseInt(page, 10) || 1
      );

      const pageLimit = Math.min(
        100,
        Math.max(1, Number.parseInt(limit, 10) || 10)
      );

      const ownerQuery = getRequesterQuery(req.user);

      const query = status
        ? { $and: [ownerQuery, { status }] }
        : ownerQuery;

      const collection = db.collection("donationRequests");

      const total = await collection.countDocuments(query);

      const requests = await collection
        .find(query)
        .sort({ createdAt: -1, _id: -1 })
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
// API 2: GET SINGLE DONATION REQUEST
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
        ...getRequesterQuery(req.user),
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
        "A+", "A-", "B+", "B-", "AB+", "AB-", "O+", "O-",
      ];

      if (
        "bloodGroup" in updateData &&
        !allowedBloodGroups.includes(updateData.bloodGroup.toUpperCase())
      ) {
        return res.status(400).json({
          success: false,
          message: "Invalid blood group",
        });
      }

      if ("bloodGroup" in updateData) {
        updateData.bloodGroup = updateData.bloodGroup.toUpperCase();
      }

      if ("donationDate" in updateData) {
        const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(
          updateData.donationDate
        );

        if (!match) {
          return res.status(400).json({
            success: false,
            message: "Invalid donation date",
          });
        }

        const year = Number(match[1]);
        const month = Number(match[2]);
        const day = Number(match[3]);

        const date = new Date(Date.UTC(year, month - 1, day));

        if (
          date.getUTCFullYear() !== year ||
          date.getUTCMonth() !== month - 1 ||
          date.getUTCDate() !== day
        ) {
          return res.status(400).json({
            success: false,
            message: "Invalid donation date",
          });
        }
      }

      if (
        "donationTime" in updateData &&
        !/^([01]\d|2[0-3]):[0-5]\d$/.test(updateData.donationTime)
      ) {
        return res.status(400).json({
          success: false,
          message: "Invalid donation time",
        });
      }

      if (
        "requestMessage" in updateData &&
        updateData.requestMessage.length > 1000
      ) {
        return res.status(400).json({
          success: false,
          message: "Request message cannot exceed 1000 characters",
        });
      }

      const db = getDB();
      const collection = db.collection("donationRequests");

      const result = await collection.updateOne(
        {
          _id: new ObjectId(id),
          $and: [
            getRequesterQuery(req.user),
            { status: "pending" },
          ],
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
          ...getRequesterQuery(req.user),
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
        ...getRequesterQuery(req.user),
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
          $and: [
            getRequesterQuery(req.user),
            { status: "inprogress" },
          ],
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
          ...getRequesterQuery(req.user),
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
        ...getRequesterQuery(req.user),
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

      const result = await collection.deleteOne({
        _id: new ObjectId(id),
        $and: [
          getRequesterQuery(req.user),
          { status: "pending" },
        ],
      });

      if (result.deletedCount === 0) {
        const existingRequest = await collection.findOne({
          _id: new ObjectId(id),
          ...getRequesterQuery(req.user),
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

// ==========================================
// ADMIN API 1: DASHBOARD STATISTICS
// GET /api/admin/dashboard/stats
// ==========================================
app.get(
  "/api/admin/dashboard/stats",
  verifyAuth,
  authorizeRole("admin"),
  async (req, res) => {
    try {
      const db = getDB();

      const usersCollection = db.collection("user");
      const donationCollection = db.collection("donationRequests");

      const donorQuery = {
        $or: [
          { role: "donor" },
          { role: { $exists: false } },
          { role: null },
          { role: "" },
        ],
      };

      const [totalDonors, totalDonationRequests] = await Promise.all([
        usersCollection.countDocuments(donorQuery),
        donationCollection.countDocuments({}),
      ]);

      return res.status(200).json({
        success: true,
        message: "Admin dashboard statistics retrieved successfully",
        data: {
          totalDonors,
          totalDonationRequests,
        },
      });
    } catch (error) {
      console.error("Admin Dashboard Statistics Error:", error);

      return res.status(500).json({
        success: false,
        message: "Failed to retrieve admin dashboard statistics",
      });
    }
  }
);

// ==========================================
// ADMIN API 2: GET ALL USERS
// GET /api/admin/users
// ==========================================
app.get(
  "/api/admin/users",
  verifyAuth,
  authorizeRole("admin"),
  async (req, res) => {
    try {
      const db = getDB();
      const usersCollection = db.collection("user");

      const {
        search = "",
        role = "",
        status = "",
        page = 1,
        limit = 10,
      } = req.query;

      const allowedRoles = ["donor", "volunteer", "admin"];

      if (role && !allowedRoles.includes(role)) {
        return res.status(400).json({
          success: false,
          message: "Invalid user role",
        });
      }

      const allowedStatuses = ["active", "blocked"];

      if (status && !allowedStatuses.includes(status)) {
        return res.status(400).json({
          success: false,
          message: "Invalid account status",
        });
      }

      if (typeof search !== "string" || search.length > 100) {
        return res.status(400).json({
          success: false,
          message: "Invalid search value",
        });
      }

      const currentPage = Math.max(
        1,
        Number.parseInt(page, 10) || 1
      );

      const pageLimit = Math.min(
        100,
        Math.max(1, Number.parseInt(limit, 10) || 10)
      );

      const conditions = [];

      if (role === "donor") {
        conditions.push({
          $or: [
            { role: "donor" },
            { role: { $exists: false } },
            { role: null },
            { role: "" },
          ],
        });
      } else if (role) {
        conditions.push({ role });
      }

      if (status) conditions.push({ status });

      const cleanSearch = search.trim();

      if (cleanSearch) {
        const escapedSearch = cleanSearch.replace(
          /[.*+?^${}()|[\]\\]/g,
          "\\$&"
        );

        const searchRegex = new RegExp(escapedSearch, "i");

        conditions.push({
          $or: [
            { name: searchRegex },
            { email: searchRegex },
          ],
        });
      }

      const query = conditions.length > 0
        ? { $and: conditions }
        : {};

      const userProjection = {
        name: 1,
        email: 1,
        image: 1,
        phone: 1,
        bloodGroup: 1,
        district: 1,
        upazila: 1,
        role: 1,
        status: 1,
        createdAt: 1,
      };

      const total = await usersCollection.countDocuments(query);

      const users = await usersCollection
        .find(query, { projection: userProjection })
        .sort({ createdAt: -1, _id: -1 })
        .skip((currentPage - 1) * pageLimit)
        .limit(pageLimit)
        .toArray();

      const formattedUsers = users.map((user) => ({
        _id: user._id,
        name: user.name || "",
        email: user.email || "",
        image: user.image || "",
        phone: user.phone || "",
        bloodGroup: user.bloodGroup || "",
        district: user.district || "",
        upazila: user.upazila || "",
        role: user.role || "donor",
        status: user.status || "active",
        createdAt: user.createdAt || null,
      }));

      return res.status(200).json({
        success: true,
        message: "Users retrieved successfully",
        data: formattedUsers,
        pagination: {
          total,
          page: currentPage,
          limit: pageLimit,
          totalPages: Math.ceil(total / pageLimit),
        },
      });
    } catch (error) {
      console.error("Admin Get All Users Error:", error);

      return res.status(500).json({
        success: false,
        message: "Failed to retrieve users",
      });
    }
  }
);

// ==========================================
// ADMIN API 3: GET ALL DONATION REQUESTS
// GET /api/admin/donation-requests
// ADMIN ONLY
// ==========================================
app.get(
  "/api/admin/donation-requests",
  verifyAuth,
  authorizeRole("admin"),
  async (req, res) => {
    try {
      const db = getDB();
      const collection = db.collection("donationRequests");

      const {
        search = "",
        status = "",
        bloodGroup = "",
        page = 1,
        limit = 10,
      } = req.query;

      const allowedStatuses = [
        "pending",
        "inprogress",
        "done",
        "canceled",
      ];

      const allowedBloodGroups = [
        "A+", "A-", "B+", "B-", "AB+", "AB-", "O+", "O-",
      ];

      if (status && !allowedStatuses.includes(status)) {
        return res.status(400).json({
          success: false,
          message: "Invalid donation request status",
        });
      }

      const normalizedBloodGroup = bloodGroup.toUpperCase();

      if (
        bloodGroup &&
        !allowedBloodGroups.includes(normalizedBloodGroup)
      ) {
        return res.status(400).json({
          success: false,
          message: "Invalid blood group",
        });
      }

      if (typeof search !== "string" || search.length > 100) {
        return res.status(400).json({
          success: false,
          message: "Invalid search value",
        });
      }

      const currentPage = Math.max(
        1,
        Number.parseInt(page, 10) || 1
      );

      const pageLimit = Math.min(
        100,
        Math.max(1, Number.parseInt(limit, 10) || 10)
      );

      const conditions = [];

      if (status) {
        conditions.push({ status });
      }

      if (normalizedBloodGroup) {
        conditions.push({ bloodGroup: normalizedBloodGroup });
      }

      const cleanSearch = search.trim();

      if (cleanSearch) {
        const escapedSearch = cleanSearch.replace(
          /[.*+?^${}()|[\]\\]/g,
          "\\$&"
        );

        const searchRegex = new RegExp(escapedSearch, "i");

        conditions.push({
          $or: [
            { recipientName: searchRegex },
            { requesterName: searchRegex },
            { requesterEmail: searchRegex },
            { hospitalName: searchRegex },
            { recipientDistrict: searchRegex },
            { recipientUpazila: searchRegex },
            { fullAddress: searchRegex },
          ],
        });
      }

      const query = conditions.length > 0
        ? { $and: conditions }
        : {};

      const total = await collection.countDocuments(query);

      const requests = await collection
        .find(query)
        .sort({ createdAt: -1, _id: -1 })
        .skip((currentPage - 1) * pageLimit)
        .limit(pageLimit)
        .toArray();

      return res.status(200).json({
        success: true,
        message: "All donation requests retrieved successfully",
        data: requests,
        pagination: {
          total,
          page: currentPage,
          limit: pageLimit,
          totalPages: Math.ceil(total / pageLimit),
        },
      });
    } catch (error) {
      console.error("Admin Get All Donation Requests Error:", error);

      return res.status(500).json({
        success: false,
        message: "Failed to retrieve donation requests",
      });
    }
  }
);

// ==========================================
// ADMIN API 4: UPDATE ANY DONATION REQUEST
// PATCH /api/admin/donation-requests/:id
// ADMIN ONLY
// ==========================================
app.patch(
  "/api/admin/donation-requests/:id",
  verifyAuth,
  authorizeRole("admin"),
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

      if (
        "recipientName" in updateData &&
        updateData.recipientName.length > 100
      ) {
        return res.status(400).json({
          success: false,
          message: "Recipient name cannot exceed 100 characters",
        });
      }

      if (
        "hospitalName" in updateData &&
        updateData.hospitalName.length > 150
      ) {
        return res.status(400).json({
          success: false,
          message: "Hospital name cannot exceed 150 characters",
        });
      }

      if (
        "fullAddress" in updateData &&
        updateData.fullAddress.length > 250
      ) {
        return res.status(400).json({
          success: false,
          message: "Full address cannot exceed 250 characters",
        });
      }

      if (
        "requestMessage" in updateData &&
        updateData.requestMessage.length > 1000
      ) {
        return res.status(400).json({
          success: false,
          message: "Request message cannot exceed 1000 characters",
        });
      }

      const allowedBloodGroups = [
        "A+", "A-", "B+", "B-", "AB+", "AB-", "O+", "O-",
      ];

      if ("bloodGroup" in updateData) {
        updateData.bloodGroup = updateData.bloodGroup.toUpperCase();

        if (!allowedBloodGroups.includes(updateData.bloodGroup)) {
          return res.status(400).json({
            success: false,
            message: "Invalid blood group",
          });
        }
      }

      if ("donationDate" in updateData) {
        const dateMatch = /^(\d{4})-(\d{2})-(\d{2})$/.exec(
          updateData.donationDate
        );

        if (!dateMatch) {
          return res.status(400).json({
            success: false,
            message: "Invalid donation date",
          });
        }

        const year = Number(dateMatch[1]);
        const month = Number(dateMatch[2]);
        const day = Number(dateMatch[3]);

        const parsedDate = new Date(Date.UTC(year, month - 1, day));

        if (
          parsedDate.getUTCFullYear() !== year ||
          parsedDate.getUTCMonth() !== month - 1 ||
          parsedDate.getUTCDate() !== day
        ) {
          return res.status(400).json({
            success: false,
            message: "Invalid donation date",
          });
        }
      }

      if (
        "donationTime" in updateData &&
        !/^([01]\d|2[0-3]):[0-5]\d$/.test(updateData.donationTime)
      ) {
        return res.status(400).json({
          success: false,
          message: "Invalid donation time",
        });
      }

      const db = getDB();
      const collection = db.collection("donationRequests");

      const result = await collection.updateOne(
        { _id: new ObjectId(id) },
        {
          $set: {
            ...updateData,
            updatedAt: new Date(),
          },
        }
      );

      if (result.matchedCount === 0) {
        return res.status(404).json({
          success: false,
          message: "Donation request not found",
        });
      }

      const updatedRequest = await collection.findOne({
        _id: new ObjectId(id),
      });

      return res.status(200).json({
        success: true,
        message: "Donation request updated successfully by admin",
        data: updatedRequest,
      });
    } catch (error) {
      console.error("Admin Update Donation Request Error:", error);

      return res.status(500).json({
        success: false,
        message: "Failed to update donation request",
      });
    }
  }
);




 // ==========================================
 // ADMIN API 5: DELETE ANY DONATION REQUEST
 // DELETE /api/admin/donation-requests/:id
 // ADMIN ONLY
 // ==========================================
 app.delete(
   "/api/admin/donation-requests/:id",
   verifyAuth,
   authorizeRole("admin"),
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

       const result = await collection.deleteOne({
         _id: new ObjectId(id),
       });

       if (result.deletedCount === 0) {
         return res.status(404).json({
           success: false,
           message: "Donation request not found",
         });
       }

       return res.status(200).json({
         success: true,
         message: "Donation request deleted successfully by admin",
       });
     } catch (error) {
       console.error("Admin Delete Donation Request Error:", error);

       return res.status(500).json({
         success: false,
         message: "Failed to delete donation request",
       });
     }
   }
 );



// ==========================================
// ADMIN API 6: UPDATE ANY DONATION REQUEST STATUS
// ==========================================

app.patch(
  "/api/admin/donation-requests/:id/status",
  verifyAuth,
  authorizeRole("admin"),
  async (req, res) => {
    try {
      const { id } = req.params;
      const { status } = req.body;

      // Validate MongoDB ObjectId
      if (!ObjectId.isValid(id)) {
        return res.status(400).send({
          success: false,
          message: "Invalid donation request ID",
        });
      }

      // Allowed statuses
      const allowedStatuses = [
        "pending",
        "inprogress",
        "done",
        "canceled",
      ];

      if (!status || !allowedStatuses.includes(status)) {
        return res.status(400).send({
          success: false,
          message: "Invalid status. Allowed: pending, inprogress, done, canceled",
        });
      }

      const donationRequestsCollection = db.collection("donationRequests");

      const result = await donationRequestsCollection.updateOne(
        { _id: new ObjectId(id) },
        {
          $set: {
            status,
            updatedAt: new Date(),
          },
        }
      );

      if (result.matchedCount === 0) {
        return res.status(404).send({
          success: false,
          message: "Donation request not found",
        });
      }

      const updatedRequest = await donationRequestsCollection.findOne({
        _id: new ObjectId(id),
      });

      return res.status(200).send({
        success: true,
        message: "Donation request status updated successfully",
        data: updatedRequest,
      });
    } catch (error) {
      console.error("Admin Update Donation Request Status Error:", error);

      return res.status(500).send({
        success: false,
        message: "Failed to update donation request status",
      });
    }
  }
);



 // ==========================================
 // ADMIN API 8: UPDATE USER ROLE
 // ==========================================

app.patch(
  "/api/admin/users/:id/role",
  verifyAuth,
  authorizeRole("admin"),
  async (req, res) => {
    try {
      const { id } = req.params;
      const { role } = req.body;

      // Validate MongoDB ObjectId
      if (!ObjectId.isValid(id)) {
        return res.status(400).send({
          success: false,
          message: "Invalid user ID",
        });
      }

      // Allowed role changes
      const allowedRoles = ["volunteer", "admin"];

      if (!allowedRoles.includes(role)) {
        return res.status(400).send({
          success: false,
          message: "Invalid role. Allowed roles: volunteer, admin",
        });
      }

      // Prevent changing own role
      if (id === req.user.id) {
        return res.status(400).send({
          success: false,
          message: "You cannot change your own role",
        });
      }

      const usersCollection = db.collection("user");

      const user = await usersCollection.findOne({
        _id: new ObjectId(id),
      });

      if (!user) {
        return res.status(404).send({
          success: false,
          message: "User not found",
        });
      }

      // Existing role (default donor)
      const currentRole = user.role || "donor";

      // Only allow Donor -> Volunteer/Admin
      // and Volunteer -> Admin
      const allowedTransitions = {
        donor: ["volunteer", "admin"],
        volunteer: ["admin"],
      };

      if (
        !allowedTransitions[currentRole] ||
        !allowedTransitions[currentRole].includes(role)
      ) {
        return res.status(400).send({
          success: false,
          message: `Cannot change role from ${currentRole} to ${role}`,
        });
      }

      const result = await usersCollection.updateOne(
        { _id: new ObjectId(id) },
        {
          $set: {
            role,
            updatedAt: new Date(),
          },
        }
      );

      if (result.modifiedCount === 0) {
        return res.status(400).send({
          success: false,
          message: "User role was not updated",
        });
      }

      return res.status(200).send({
        success: true,
        message: `User role updated from ${currentRole} to ${role} successfully`,
        data: {
          id: id,
          name: user.name,
          email: user.email,
          previousRole: currentRole,
          role,
        },
      });
    } catch (error) {
      console.error("Admin Update User Role Error:", error);

      return res.status(500).send({
        success: false,
        message: "Failed to update user role",
      });
    }
  }
);



 // ==========================================
// ADMIN API 9: BLOCK / UNBLOCK USER
// ==========================================

app.patch(
  "/api/admin/users/:id/status",
  verifyAuth,
  authorizeRole("admin"),
  async (req, res) => {
    try {
      const { id } = req.params;
      const { status } = req.body;

      // Validate MongoDB ObjectId
      if (!ObjectId.isValid(id)) {
        return res.status(400).send({
          success: false,
          message: "Invalid user ID",
        });
      }

      // Validate status
      const allowedStatuses = ["active", "blocked"];

      if (!allowedStatuses.includes(status)) {
        return res.status(400).send({
          success: false,
          message: "Invalid status. Allowed: active, blocked",
        });
      }

      // Prevent blocking or changing own status
      if (id === req.user.id) {
        return res.status(400).send({
          success: false,
          message: "You cannot change your own account status",
        });
      }

      const usersCollection = db.collection("user");

      const user = await usersCollection.findOne({
        _id: new ObjectId(id),
      });

      if (!user) {
        return res.status(404).send({
          success: false,
          message: "User not found",
        });
      }

      const currentStatus = user.status || "active";

      if (currentStatus === status) {
        return res.status(200).send({
          success: true,
          message: `User is already ${status}`,
          data: {
            id,
            name: user.name,
            email: user.email,
            status: currentStatus,
          },
        });
      }

      const result = await usersCollection.updateOne(
        { _id: new ObjectId(id) },
        {
          $set: {
            status,
            updatedAt: new Date(),
          },
        }
      );

      if (result.modifiedCount === 0) {
        return res.status(400).send({
          success: false,
          message: "User status was not updated",
        });
      }

      return res.status(200).send({
        success: true,
        message: `User ${status === "blocked" ? "blocked" : "unblocked"} successfully`,
        data: {
          id,
          name: user.name,
          email: user.email,
          previousStatus: currentStatus,
          status,
        },
      });
    } catch (error) {
      console.error("Admin Block/Unblock User Error:", error);

      return res.status(500).send({
        success: false,
        message: "Failed to update user status",
      });
    }
  }
);



// ==========================================
// CHATBOT API
// ==========================================
app.use("/api/chatbot", chatbotRoutes);

// ==========================================
// 404 HANDLER
// ==========================================
app.use((req, res) => {
  return res.status(404).json({
    success: false,
    message: "API route not found",
  });
});

export default app;
