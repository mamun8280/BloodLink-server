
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
// REUSABLE HELPERS
// ==========================================
const getUserQuery = (userId) => {
  const id = String(userId);
  const queries = [{ _id: id }];

  if (ObjectId.isValid(id)) {
    queries.push({ _id: new ObjectId(id) });
  }

  return { $or: queries };
};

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

const isValidDonationDate = (value) => {
  if (typeof value !== "string") return false;

  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value);
  if (!match) return false;

  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);

  const date = new Date(Date.UTC(year, month - 1, day));

  return (
    date.getUTCFullYear() === year &&
    date.getUTCMonth() === month - 1 &&
    date.getUTCDate() === day
  );
};

const isValidDonationTime = (value) =>
  typeof value === "string" &&
  /^([01]\d|2[0-3]):[0-5]\d$/.test(value);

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

const allowedDonationStatuses = [
  "pending",
  "inprogress",
  "done",
  "canceled",
];

const escapeRegex = (value) =>
  value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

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

    const requiredFields = [
      "name",
      "phone",
      "bloodGroup",
      "district",
      "upazila",
    ];

    for (const field of requiredFields) {
      if (field in updateData && !updateData[field]) {
        return res.status(400).json({
          success: false,
          message: "Profile fields cannot be empty",
        });
      }
    }

    const result = await db.collection("user").updateOne(
      getUserQuery(req.user.id),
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
        message: "User profile not found",
      });
    }

    const updatedUser = await db.collection("user").findOne(
      getUserQuery(req.user.id),
      { projection: profileProjection }
    );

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

      const currentUser = await db.collection("user").findOne(
        getUserQuery(req.user.id)
      );

      if (!currentUser) {
        return res.status(404).json({
          success: false,
          message: "User account not found",
        });
      }

      if (currentUser.status === "blocked") {
        return res.status(403).json({
          success: false,
          message:
            "Your account is blocked. You cannot create donation requests.",
        });
      }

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

      if (!allowedBloodGroups.includes(cleanData.bloodGroup)) {
        return res.status(400).json({
          success: false,
          message: "Invalid blood group",
        });
      }

      if (!isValidDonationDate(cleanData.donationDate)) {
        return res.status(400).json({
          success: false,
          message: "Invalid donation date",
        });
      }

      if (!isValidDonationTime(cleanData.donationTime)) {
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

      if (status && !allowedDonationStatuses.includes(status)) {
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

      if ("bloodGroup" in updateData) {
        updateData.bloodGroup = updateData.bloodGroup.toUpperCase();

        if (!allowedBloodGroups.includes(updateData.bloodGroup)) {
          return res.status(400).json({
            success: false,
            message: "Invalid blood group",
          });
        }
      }

      if (
        "donationDate" in updateData &&
        !isValidDonationDate(updateData.donationDate)
      ) {
        return res.status(400).json({
          success: false,
          message: "Invalid donation date",
        });
      }

      if (
        "donationTime" in updateData &&
        !isValidDonationTime(updateData.donationTime)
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
          message:
            "Only inprogress requests can be marked as done or canceled",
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
 // VOLUNTEER API 1: DASHBOARD STATISTICS
 // GET /api/volunteer/dashboard/stats
 // ==========================================
app.get(
  "/api/volunteer/dashboard/stats",
  verifyAuth,
  authorizeRole("volunteer"),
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
        message: "Volunteer dashboard statistics retrieved successfully",
        data: {
          totalDonors,
          totalDonationRequests,
        },
      });
    } catch (error) {
      console.error("Volunteer Dashboard Statistics Error:", error);

      return res.status(500).json({
        success: false,
        message: "Failed to retrieve volunteer dashboard statistics",
      });
    }
  }
);




// ==========================================
// VOLUNTEER API 2: GET ALL DONATION REQUESTS
// GET /api/volunteer/donation-requests
// ==========================================
app.get(
  "/api/volunteer/donation-requests",
  verifyAuth,
  authorizeRole("volunteer"),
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

      if (
        typeof status !== "string" ||
        (status && !allowedDonationStatuses.includes(status))
      ) {
        return res.status(400).json({
          success: false,
          message: "Invalid donation request status",
        });
      }

      if (typeof bloodGroup !== "string") {
        return res.status(400).json({
          success: false,
          message: "Invalid blood group",
        });
      }

      const normalizedBloodGroup = bloodGroup.trim().toUpperCase();

      if (
        normalizedBloodGroup &&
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
        Number.parseInt(String(page), 10) || 1
      );

      const pageLimit = Math.min(
        100,
        Math.max(1, Number.parseInt(String(limit), 10) || 10)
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
        const searchRegex = new RegExp(escapeRegex(cleanSearch), "i");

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

      const query =
        conditions.length > 0 ? { $and: conditions } : {};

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
      console.error("Volunteer Get Donation Requests Error:", error);

      return res.status(500).json({
        success: false,
        message: "Failed to retrieve donation requests",
      });
    }
  }
);



// ==========================================
// VOLUNTEER API 3: UPDATE DONATION STATUS
// PATCH /api/volunteer/donation-requests/:id/status
// ==========================================
app.patch(
  "/api/volunteer/donation-requests/:id/status",
  verifyAuth,
  authorizeRole("volunteer"),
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

      if (!["inprogress", "done"].includes(status)) {
        return res.status(400).json({
          success: false,
          message: "Volunteer can only update status to inprogress or done",
        });
      }

      const db = getDB();
      const collection = db.collection("donationRequests");
      const requestId = new ObjectId(id);

      // Find the existing donation request
      const existingRequest = await collection.findOne({
        _id: requestId,
      });

      if (!existingRequest) {
        return res.status(404).json({
          success: false,
          message: "Donation request not found",
        });
      }

      // Only allow pending -> inprogress
      if (
        status === "inprogress" &&
        existingRequest.status !== "pending"
      ) {
        return res.status(400).json({
          success: false,
          message: "Only pending requests can be marked as in progress",
        });
      }

      // Only allow inprogress -> done
      if (
        status === "done" &&
        existingRequest.status !== "inprogress"
      ) {
        return res.status(400).json({
          success: false,
          message: "Only in-progress requests can be marked as done",
        });
      }

      const result = await collection.updateOne(
        {
          _id: requestId,
          status: existingRequest.status,
        },
        {
          $set: {
            status,
            updatedAt: new Date(),
          },
        }
      );

      if (result.modifiedCount === 0) {
        return res.status(409).json({
          success: false,
          message: "Donation request status has changed. Please refresh and try again.",
        });
      }

      const updatedRequest = await collection.findOne({
        _id: requestId,
      });

      return res.status(200).json({
        success: true,
        message: "Donation request status updated successfully",
        data: updatedRequest,
      });
    } catch (error) {
      console.error("Volunteer Update Donation Status Error:", error);

      return res.status(500).json({
        success: false,
        message: "Failed to update donation request status",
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
        role = "all",
        status = "all",
        page = "1",
        limit = "10",
      } = req.query;

      const selectedRole = String(role).trim().toLowerCase();
      const selectedStatus = String(status).trim().toLowerCase();

      if (!["all", "donor", "volunteer", "admin"].includes(selectedRole)) {
        return res.status(400).json({
          success: false,
          message: "Invalid user role",
        });
      }

      if (!["all", "active", "blocked"].includes(selectedStatus)) {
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
        Number.parseInt(String(page), 10) || 1
      );

      const pageLimit = Math.min(
        100,
        Math.max(1, Number.parseInt(String(limit), 10) || 10)
      );

      const conditions = [];

      if (selectedRole === "donor") {
        conditions.push({
          $or: [
            { role: "donor" },
            { role: { $exists: false } },
            { role: null },
            { role: "" },
          ],
        });
      } else if (selectedRole !== "all") {
        conditions.push({ role: selectedRole });
      }

      if (selectedStatus !== "all") {
        conditions.push({ status: selectedStatus });
      }

      const cleanSearch = search.trim();

      if (cleanSearch) {
        const searchRegex = new RegExp(escapeRegex(cleanSearch), "i");

        conditions.push({
          $or: [
            { name: searchRegex },
            { email: searchRegex },
          ],
        });
      }

      const query =
        conditions.length > 0 ? { $and: conditions } : {};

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
// ADMIN API 3: CREATE DONATION REQUEST
// POST /api/admin/donation-requests
// ==========================================
app.post(
  "/api/admin/donation-requests",
  verifyAuth,
  authorizeRole("admin"),
  async (req, res) => {
    try {
      const db = getDB();

      // Get the logged-in admin's information from database.
      const currentUser = await db.collection("user").findOne(
        getUserQuery(req.user.id)
      );

      if (!currentUser) {
        return res.status(404).json({
          success: false,
          message: "Admin account not found",
        });
      }

      if (currentUser.status === "blocked") {
        return res.status(403).json({
          success: false,
          message: "Your account is blocked",
        });
      }

      const {
        recipientName,
        recipientDistrict,
        recipientUpazila,
        bloodGroup,
        donationDate,
        donationTime,
        hospitalName,
        fullAddress,
        contactNumber,
        message,
      } = req.body;

      const requiredFields = {
        recipientName,
        recipientDistrict,
        recipientUpazila,
        bloodGroup,
        donationDate,
        donationTime,
        hospitalName,
        fullAddress,
        contactNumber,
      };

      for (const [field, value] of Object.entries(requiredFields)) {
        if (typeof value !== "string" || !value.trim()) {
          return res.status(400).json({
            success: false,
            message: `${field} is required`,
          });
        }
      }

      if (message !== undefined && typeof message !== "string") {
        return res.status(400).json({
          success: false,
          message: "Message must be a string",
        });
      }

      const cleanData = {
        recipientName: recipientName.trim(),
        recipientDistrict: recipientDistrict.trim(),
        recipientUpazila: recipientUpazila.trim(),
        bloodGroup: bloodGroup.trim().toUpperCase(),
        donationDate: donationDate.trim(),
        donationTime: donationTime.trim(),
        hospitalName: hospitalName.trim(),
        fullAddress: fullAddress.trim(),
        contactNumber: contactNumber.trim(),
        requestMessage:
          typeof message === "string" ? message.trim() : "",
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

      if (cleanData.contactNumber.length > 30) {
        return res.status(400).json({
          success: false,
          message: "Contact number cannot exceed 30 characters",
        });
      }

      if (cleanData.requestMessage.length > 1000) {
        return res.status(400).json({
          success: false,
          message: "Message cannot exceed 1000 characters",
        });
      }

      if (!allowedBloodGroups.includes(cleanData.bloodGroup)) {
        return res.status(400).json({
          success: false,
          message: "Invalid blood group",
        });
      }

      if (!isValidDonationDate(cleanData.donationDate)) {
        return res.status(400).json({
          success: false,
          message: "Invalid donation date",
        });
      }

      if (!isValidDonationTime(cleanData.donationTime)) {
        return res.status(400).json({
          success: false,
          message: "Invalid donation time",
        });
      }

      // Requester information comes from the logged-in admin.
      // Patient information comes from the submitted form.
      if (!currentUser.name || !currentUser.email) {
        return res.status(400).json({
          success: false,
          message: "Admin profile information is incomplete",
        });
      }

      const newRequest = {
        requesterId: String(currentUser._id),
        requesterName: currentUser.name,
        requesterEmail: currentUser.email,
        requesterPhone: currentUser.phone || "",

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
      console.error("Admin Create Donation Request Error:", error);

      return res.status(500).json({
        success: false,
        message: "Failed to create donation request",
      });
    }
  }
);

// ==========================================
// ADMIN API 4: GET ALL DONATION REQUESTS
// GET /api/admin/donation-requests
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

      if (status && !allowedDonationStatuses.includes(status)) {
        return res.status(400).json({
          success: false,
          message: "Invalid donation request status",
        });
      }

      if (typeof bloodGroup !== "string") {
        return res.status(400).json({
          success: false,
          message: "Invalid blood group",
        });
      }

      const normalizedBloodGroup = bloodGroup.trim().toUpperCase();

      if (
        normalizedBloodGroup &&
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
        Number.parseInt(String(page), 10) || 1
      );

      const pageLimit = Math.min(
        100,
        Math.max(1, Number.parseInt(String(limit), 10) || 10)
      );

      const conditions = [];

      if (status) conditions.push({ status });

      if (normalizedBloodGroup) {
        conditions.push({ bloodGroup: normalizedBloodGroup });
      }

      const cleanSearch = search.trim();

      if (cleanSearch) {
        const searchRegex = new RegExp(escapeRegex(cleanSearch), "i");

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

      const query =
        conditions.length > 0 ? { $and: conditions } : {};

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
// ADMIN API 5: UPDATE ANY DONATION REQUEST
// PATCH /api/admin/donation-requests/:id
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
        "contactNumber",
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
        "contactNumber" in updateData &&
        updateData.contactNumber.length > 30
      ) {
        return res.status(400).json({
          success: false,
          message: "Contact number cannot exceed 30 characters",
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

      if ("bloodGroup" in updateData) {
        updateData.bloodGroup = updateData.bloodGroup.toUpperCase();

        if (!allowedBloodGroups.includes(updateData.bloodGroup)) {
          return res.status(400).json({
            success: false,
            message: "Invalid blood group",
          });
        }
      }

      if (
        "donationDate" in updateData &&
        !isValidDonationDate(updateData.donationDate)
      ) {
        return res.status(400).json({
          success: false,
          message: "Invalid donation date",
        });
      }

      if (
        "donationTime" in updateData &&
        !isValidDonationTime(updateData.donationTime)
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
// ADMIN API 6: DELETE ANY DONATION REQUEST
// DELETE /api/admin/donation-requests/:id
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
// ADMIN API 7: UPDATE ANY DONATION REQUEST STATUS
// PATCH /api/admin/donation-requests/:id/status
// ==========================================
app.patch(
  "/api/admin/donation-requests/:id/status",
  verifyAuth,
  authorizeRole("admin"),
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

      if (!allowedDonationStatuses.includes(status)) {
        return res.status(400).json({
          success: false,
          message:
            "Invalid status. Allowed: pending, inprogress, done, canceled",
        });
      }

      const db = getDB();
      const collection = db.collection("donationRequests");

      const result = await collection.updateOne(
        { _id: new ObjectId(id) },
        {
          $set: {
            status,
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
        message: "Donation request status updated successfully",
        data: updatedRequest,
      });
    } catch (error) {
      console.error("Admin Update Donation Request Status Error:", error);

      return res.status(500).json({
        success: false,
        message: "Failed to update donation request status",
      });
    }
  }
);

// ==========================================
// ADMIN API 8: UPDATE USER ROLE
// PATCH /api/admin/users/:id/role
// ==========================================
app.patch(
  "/api/admin/users/:id/role",
  verifyAuth,
  authorizeRole("admin"),
  async (req, res) => {
    try {
      const { id } = req.params;
      const { role } = req.body;

      if (!ObjectId.isValid(id)) {
        return res.status(400).json({
          success: false,
          message: "Invalid user ID",
        });
      }

      const allowedRoles = ["donor", "volunteer", "admin"];

      if (!allowedRoles.includes(role)) {
        return res.status(400).json({
          success: false,
          message: "Invalid role. Allowed roles: donor, volunteer, admin",
        });
      }

      if (String(id) === String(req.user.id)) {
        return res.status(400).json({
          success: false,
          message: "You cannot change your own role",
        });
      }

      const db = getDB();
      const usersCollection = db.collection("user");

      const user = await usersCollection.findOne(getUserQuery(id));

      if (!user) {
        return res.status(404).json({
          success: false,
          message: "User not found",
        });
      }

      const currentRole = user.role || "donor";

      if (currentRole === role) {
        return res.status(200).json({
          success: true,
          message: `User is already ${role}`,
          data: {
            id: String(user._id),
            name: user.name || "",
            email: user.email || "",
            previousRole: currentRole,
            role,
          },
        });
      }

      const allowedTransitions = {
        donor: ["volunteer", "admin"],
        volunteer: ["donor", "admin"],
        admin: [],
      };

      if (
        !allowedTransitions[currentRole] ||
        !allowedTransitions[currentRole].includes(role)
      ) {
        return res.status(400).json({
          success: false,
          message: `Cannot change role from ${currentRole} to ${role}`,
        });
      }

      const result = await usersCollection.updateOne(
        getUserQuery(id),
        {
          $set: {
            role,
            updatedAt: new Date(),
          },
        }
      );

      if (result.matchedCount === 0) {
        return res.status(404).json({
          success: false,
          message: "User not found",
        });
      }

      return res.status(200).json({
        success: true,
        message: `User role updated from ${currentRole} to ${role} successfully`,
        data: {
          id: String(user._id),
          name: user.name || "",
          email: user.email || "",
          previousRole: currentRole,
          role,
        },
      });
    } catch (error) {
      console.error("Admin Update User Role Error:", error);

      return res.status(500).json({
        success: false,
        message: "Failed to update user role",
      });
    }
  }
);

// ==========================================
// ADMIN API 9: BLOCK / UNBLOCK USER
// PATCH /api/admin/users/:id/status
// ==========================================
app.patch(
  "/api/admin/users/:id/status",
  verifyAuth,
  authorizeRole("admin"),
  async (req, res) => {
    try {
      const { id } = req.params;
      const { status } = req.body;

      if (!ObjectId.isValid(id)) {
        return res.status(400).json({
          success: false,
          message: "Invalid user ID",
        });
      }

      const allowedStatuses = ["active", "blocked"];

      if (!allowedStatuses.includes(status)) {
        return res.status(400).json({
          success: false,
          message: "Invalid status. Allowed: active, blocked",
        });
      }

      if (String(id) === String(req.user.id)) {
        return res.status(400).json({
          success: false,
          message: "You cannot change your own account status",
        });
      }

      const db = getDB();
      const usersCollection = db.collection("user");

      const user = await usersCollection.findOne(getUserQuery(id));

      if (!user) {
        return res.status(404).json({
          success: false,
          message: "User not found",
        });
      }

      const currentStatus = user.status || "active";

      if (currentStatus === status) {
        return res.status(200).json({
          success: true,
          message: `User is already ${status}`,
          data: {
            id: String(user._id),
            name: user.name || "",
            email: user.email || "",
            status: currentStatus,
          },
        });
      }

      const result = await usersCollection.updateOne(
        getUserQuery(id),
        {
          $set: {
            status,
            updatedAt: new Date(),
          },
        }
      );

      if (result.matchedCount === 0) {
        return res.status(404).json({
          success: false,
          message: "User not found",
        });
      }

      return res.status(200).json({
        success: true,
        message: `User ${
          status === "blocked" ? "blocked" : "unblocked"
        } successfully`,
        data: {
          id: String(user._id),
          name: user.name || "",
          email: user.email || "",
          previousStatus: currentStatus,
          status,
        },
      });
    } catch (error) {
      console.error("Admin Block/Unblock User Error:", error);

      return res.status(500).json({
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
