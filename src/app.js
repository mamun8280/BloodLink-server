
import express from "express";
import cors from "cors";
import { ObjectId } from "mongodb";
import Stripe from "stripe";

import chatbotRoutes from "./modules/chatbot/chatbot.routes.js";
import { verifyAuth, authorizeRole } from "./middlewares/verifyAuth.js";
import { getDB } from "./config/db.js";

const app = express();

// ==========================================
// CORS CONFIGURATION
// ==========================================

app.use(
  cors({
    origin: [
      process.env.CLIENT_URL || "http://localhost:3000",
    ],
    credentials: true,
    methods: ["GET", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"],
    allowedHeaders: ["Content-Type", "Authorization"],
  })
);

// ==========================================
// STRIPE HELPER
// ==========================================

const getStripe = () => {
  if (!process.env.STRIPE_SECRET_KEY) {
    throw new Error("STRIPE_SECRET_KEY is missing from .env");
  }

  return new Stripe(process.env.STRIPE_SECRET_KEY);
};



// ==========================================
// MONGODB CONNECTION MIDDLEWARE
// ==========================================

app.use(async (req, res, next) => {
  try {
    await connectDB();
    next();
  } catch (error) {
    console.error("MongoDB Connection Error:", error.message);

    return res.status(500).json({
      success: false,
      message: "Database connection failed",
    });
  }
});






// ==========================================
// STRIPE WEBHOOK
// IMPORTANT: Must be BEFORE express.json()
// POST /api/funding/webhook
// ==========================================

app.post(
  "/api/funding/webhook",
  express.raw({ type: "application/json" }),
  async (req, res) => {
    try {
      if (!process.env.STRIPE_WEBHOOK_SECRET) {
        throw new Error("STRIPE_WEBHOOK_SECRET is missing from .env");
      }

      const signature = req.headers["stripe-signature"];

      if (!signature) {
        return res.status(400).json({
          success: false,
          message: "Stripe signature is missing",
        });
      }

      const stripe = getStripe();

      const event = stripe.webhooks.constructEvent(
        req.body,
        signature,
        process.env.STRIPE_WEBHOOK_SECRET
      );

      const db = getDB();
      const fundings = db.collection("fundings");

      // Successful payment
      if (
        event.type === "checkout.session.completed" ||
        event.type === "checkout.session.async_payment_succeeded"
      ) {
        const session = event.data.object;

        if (session.payment_status === "paid") {
          const result = await fundings.updateOne(
            {
              stripeSessionId: session.id,
            },
            {
              $set: {
                paymentStatus: "successful",
                paymentIntentId:
                  typeof session.payment_intent === "string"
                    ? session.payment_intent
                    : session.payment_intent?.id || "",
                updatedAt: new Date(),
              },
            }
          );

          if (result.matchedCount === 0) {
            console.error(
              "Funding record not found for session:",
              session.id
            );

            // Stripe will retry this event.
            return res.status(500).json({
              success: false,
              message: "Funding record not found",
            });
          }
        }
      }

      // Failed or expired payment
      if (
        event.type === "checkout.session.expired" ||
        event.type === "checkout.session.async_payment_failed"
      ) {
        const session = event.data.object;

        await fundings.updateOne(
          {
            stripeSessionId: session.id,
            paymentStatus: "pending",
          },
          {
            $set: {
              paymentStatus: "failed",
              updatedAt: new Date(),
            },
          }
        );
      }

      return res.status(200).json({
        received: true,
      });
    } catch (error) {
      console.error("Stripe Webhook Error:", error.message);

      return res.status(400).json({
        success: false,
        message: "Stripe webhook verification failed",
      });
    }
  }
);

// ==========================================
// NORMAL MIDDLEWARE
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

const getFundingUser = async (db, userId) =>
  db.collection("user").findOne(getUserQuery(userId));

// ==========================================
// HEALTH CHECK API
// GET /
// ==========================================

app.get("/", (req, res) => {
  return res.status(200).json({
    success: true,
    message: "Welcome to BloodLink API",
    status: "Server is running",
  });
});

// ==========================================
// PROFILE API 1: GET PROFILE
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
// PROFILE API 2: UPDATE PROFILE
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

    for (const field of [
      "name",
      "phone",
      "bloodGroup",
      "district",
      "upazila",
    ]) {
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
// DONOR API 1: CREATE DONATION REQUEST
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
          message: "Your account is blocked. You cannot create donation requests.",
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
// DONOR API 2: GET MY DONATION REQUESTS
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
        Number.parseInt(String(page), 10) || 1
      );

      const pageLimit = Math.min(
        100,
        Math.max(1, Number.parseInt(String(limit), 10) || 10)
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
// DONOR API 3: GET SINGLE DONATION REQUEST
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
// DONOR API 4: UPDATE DONATION REQUEST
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
// DONOR API 5: UPDATE DONATION REQUEST STATUS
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

      if (!["done", "canceled"].includes(status)) {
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
// DONOR API 6: DELETE DONATION REQUEST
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
// ADMIN API 1: COMPLETE DASHBOARD OVERVIEW
// GET /api/admin/dashboard/stats
// ADMIN ONLY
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
      const fundingCollection = db.collection("fundings");

      // Donor includes users without an explicitly assigned role.
      const donorQuery = {
        $or: [
          { role: "donor" },
          { role: { $exists: false } },
          { role: null },
          { role: "" },
        ],
      };

      // Fetch all dashboard data together.
      const [
        totalUsers,
        totalDonors,
        totalVolunteers,
        totalDonationRequests,
        pendingRequests,
        inProgressRequests,
        completedDonations,
        cancelledRequests,
        fundingResult,
        recentRequests,
        recentUsers,
        recentFundings,
      ] = await Promise.all([
        // User statistics
        usersCollection.countDocuments({}),
        usersCollection.countDocuments(donorQuery),
        usersCollection.countDocuments({ role: "volunteer" }),

        // Donation request statistics
        donationCollection.countDocuments({}),
        donationCollection.countDocuments({ status: "pending" }),
        donationCollection.countDocuments({ status: "inprogress" }),
        donationCollection.countDocuments({ status: "done" }),
        donationCollection.countDocuments({ status: "canceled" }),

        // Successful funding statistics
        fundingCollection.aggregate([
          {
            $match: {
              paymentStatus: "successful",
            },
          },
          {
            $group: {
              _id: null,
              totalFunding: { $sum: "$amount" },
              successfulContributions: { $sum: 1 },
            },
          },
        ]).toArray(),

        // Latest 5 donation requests
        donationCollection
          .find({})
          .sort({ createdAt: -1, _id: -1 })
          .limit(5)
          .toArray(),

        // Latest 5 registered users
        usersCollection
          .find(
            {},
            {
              projection: {
                name: 1,
                email: 1,
                image: 1,
                role: 1,
                status: 1,
                createdAt: 1,
              },
            }
          )
          .sort({ createdAt: -1, _id: -1 })
          .limit(5)
          .toArray(),

        // Latest 5 funding records
        fundingCollection
          .find(
            {},
            {
              projection: {
                userName: 1,
                userEmail: 1,
                amount: 1,
                currency: 1,
                paymentStatus: 1,
                createdAt: 1,
              },
            }
          )
          .sort({ createdAt: -1, _id: -1 })
          .limit(5)
          .toArray(),
      ]);

      const fundingStats = fundingResult[0] || {
        totalFunding: 0,
        successfulContributions: 0,
      };

      return res.status(200).json({
        success: true,
        message: "Admin dashboard overview retrieved successfully",

        data: {
          statistics: {
            totalUsers,
            totalDonors,
            totalVolunteers,

            totalDonationRequests,
            pendingRequests,
            inProgressRequests,
            completedDonations,
            cancelledRequests,

            totalFunding: fundingStats.totalFunding,
            successfulContributions:
              fundingStats.successfulContributions,

            currency: "BDT",
          },

          recentActivity: {
            donationRequests: recentRequests,
            users: recentUsers,
            fundings: recentFundings,
          },
        },
      });
    } catch (error) {
      console.error("Admin Dashboard Overview Error:", error);

      return res.status(500).json({
        success: false,
        message: "Failed to retrieve admin dashboard overview",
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
      const fundingCollection = db.collection("fundings");

      const donorQuery = {
        $or: [
          { role: "donor" },
          { role: { $exists: false } },
          { role: null },
          { role: "" },
        ],
      };

      const [
        totalDonors,
        totalDonationRequests,
        fundingResult,
      ] = await Promise.all([
        usersCollection.countDocuments(donorQuery),
        donationCollection.countDocuments({}),
        fundingCollection.aggregate([
          { $match: { paymentStatus: "successful" } },
          {
            $group: {
              _id: null,
              total: { $sum: "$amount" },
            },
          },
        ]).toArray(),
      ]);

      return res.status(200).json({
        success: true,
        message: "Volunteer dashboard statistics retrieved successfully",
        data: {
          totalDonors,
          totalDonationRequests,
          totalFunding: fundingResult[0]?.total || 0,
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

      const existingRequest = await collection.findOne({
        _id: requestId,
      });

      if (!existingRequest) {
        return res.status(404).json({
          success: false,
          message: "Donation request not found",
        });
      }

      if (
        status === "inprogress" &&
        existingRequest.status !== "pending"
      ) {
        return res.status(400).json({
          success: false,
          message: "Only pending requests can be marked as in progress",
        });
      }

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

      if (
        cleanData.recipientName.length > 100 ||
        cleanData.hospitalName.length > 150 ||
        cleanData.fullAddress.length > 250 ||
        cleanData.contactNumber.length > 30 ||
        cleanData.requestMessage.length > 1000
      ) {
        return res.status(400).json({
          success: false,
          message: "One or more fields exceed the allowed length",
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

      const lengthLimits = {
        recipientName: 100,
        hospitalName: 150,
        fullAddress: 250,
        contactNumber: 30,
        requestMessage: 1000,
      };

      for (const [field, max] of Object.entries(lengthLimits)) {
        if (field in updateData && updateData[field].length > max) {
          return res.status(400).json({
            success: false,
            message: `${field} cannot exceed ${max} characters`,
          });
        }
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

      const result = await db.collection("donationRequests").deleteOne({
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
// ADMIN API 7: UPDATE DONATION REQUEST STATUS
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
          message: "Invalid status. Allowed: pending, inprogress, done, canceled",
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

      await usersCollection.updateOne(
        getUserQuery(id),
        {
          $set: {
            role,
            updatedAt: new Date(),
          },
        }
      );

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

      if (!["active", "blocked"].includes(status)) {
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

      await usersCollection.updateOne(
        getUserQuery(id),
        {
          $set: {
            status,
            updatedAt: new Date(),
          },
        }
      );

      return res.status(200).json({
        success: true,
        message: `User ${status === "blocked" ? "blocked" : "unblocked"} successfully`,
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
// FUNDING API 1: PUBLIC FUNDING SUMMARY
// GET /api/funding/summary
// ==========================================

app.get("/api/funding/summary", async (req, res) => {
  try {
    const db = getDB();

    const result = await db.collection("fundings").aggregate([
      {
        $match: {
          paymentStatus: "successful",
        },
      },
      {
        $group: {
          _id: null,
          totalAmount: { $sum: "$amount" },
          totalContributions: { $sum: 1 },
        },
      },
    ]).toArray();

    const summary = result[0] || {
      totalAmount: 0,
      totalContributions: 0,
    };

    return res.status(200).json({
      success: true,
      data: {
        totalFunding: summary.totalAmount,
        totalContributions: summary.totalContributions,
        currency: "BDT",
      },
    });
  } catch (error) {
    console.error("Funding Summary Error:", error);

    return res.status(500).json({
      success: false,
      message: "Failed to retrieve funding summary",
    });
  }
});



// ==========================================
// FUNDING API 2: CREATE STRIPE CHECKOUT
// POST /api/funding/checkout
// DONOR ONLY
// ==========================================

app.post(
  "/api/funding/checkout",
  verifyAuth,
  authorizeRole("donor"),
  async (req, res) => {
    let fundingId = null;

    try {
      // 1. Validate contribution amount
      const amount = Number(req.body?.amount);

      if (
        !Number.isSafeInteger(amount) ||
        amount < 100 ||
        amount > 100000
      ) {
        return res.status(400).json({
          success: false,
          message: "Amount must be between 100 and 100000 BDT",
        });
      }

      // 2. Get database and user
      const db = getDB();
      const fundings = db.collection("fundings");

      const user = await getFundingUser(db, req.user.id);

      if (!user) {
        return res.status(404).json({
          success: false,
          message: "User account not found",
        });
      }

      if (user.status === "blocked") {
        return res.status(403).json({
          success: false,
          message: "Blocked users cannot make contributions",
        });
      }

      if (!user.name || !user.email) {
        return res.status(400).json({
          success: false,
          message: "Please complete your profile before contributing",
        });
      }

      // 3. Initialize Stripe
      const stripe = getStripe();

      // 4. Create pending funding record
      const now = new Date();

      const newFunding = {
        userId: String(user._id),
        userName: user.name,
        userEmail: user.email,
        amount,
        currency: "BDT",
        paymentStatus: "pending",
        stripeSessionId: "",
        paymentIntentId: "",
        createdAt: now,
        updatedAt: now,
      };

      const insertResult = await fundings.insertOne(newFunding);

      fundingId = insertResult.insertedId;

      if (!fundingId) {
        throw new Error("Failed to create funding database record");
      }

      // 5. Prepare frontend URL
      const clientUrl = (
        process.env.CLIENT_URL || "http://localhost:3000"
      ).replace(/\/+$/, "");

      // 6. Create Stripe Checkout Session
      let session;

      try {
        session = await stripe.checkout.sessions.create(
          {
            mode: "payment",

            customer_email: user.email,

            client_reference_id: String(fundingId),

            metadata: {
              fundingId: String(fundingId),
              userId: String(user._id),
            },

            line_items: [
              {
                price_data: {
                  currency: "bdt",

                  product_data: {
                    name: "BloodLink Donation",
                    description:
                      "Support BloodLink's platform, development and operations",
                  },

                  // BDT uses two decimal places.
                  // 100 BDT = 10000 minor units.
                  unit_amount: amount * 100,
                },

                quantity: 1,
              },
            ],

            success_url:
              `${clientUrl}/dashboard/funding/success?session_id={CHECKOUT_SESSION_ID}`,

            cancel_url:
              `${clientUrl}/dashboard/funding/cancel`,
          },
          {
            idempotencyKey: `bloodlink-funding-${fundingId}`,
          }
        );
      } catch (stripeError) {
        // Stripe session creation failed.
        console.error("Stripe Session Creation Failed:", {
          message: stripeError.message,
          type: stripeError.type,
          code: stripeError.code,
          decline_code: stripeError.decline_code,
          statusCode: stripeError.statusCode,
          requestId: stripeError.requestId,
        });

        // Mark the pending funding record as failed.
        try {
          await fundings.updateOne(
            { _id: fundingId },
            {
              $set: {
                paymentStatus: "failed",
                updatedAt: new Date(),
              },
            }
          );
        } catch (databaseError) {
          console.error(
            "Failed to update funding record after Stripe error:",
            databaseError.message
          );
        }

        throw stripeError;
      }

      // 7. Ensure Stripe returned a valid Checkout URL.
      if (!session || !session.id || !session.url) {
        console.error("Stripe returned an invalid Checkout Session:", {
          sessionId: session?.id,
          hasUrl: Boolean(session?.url),
        });

        throw new Error(
          "Stripe did not return a valid Checkout URL"
        );
      }

      // 8. Save Stripe session ID in MongoDB.
      // Do not mark this payment as failed if this database
      // update fails: a valid Stripe session already exists.
      try {
        const updateResult = await fundings.updateOne(
          { _id: fundingId },
          {
            $set: {
              stripeSessionId: session.id,
              updatedAt: new Date(),
            },
          }
        );

        if (updateResult.matchedCount === 0) {
          throw new Error(
            "Funding record was not found while saving Stripe session ID"
          );
        }
      } catch (databaseError) {
        console.error(
          "Stripe session created but MongoDB session ID save failed:",
          {
            fundingId: String(fundingId),
            sessionId: session.id,
            message: databaseError.message,
          }
        );

        return res.status(500).json({
          success: false,
          message:
            "Payment session was created, but we could not save its details. Please contact support before trying again.",
        });
      }

      // 9. Return Checkout URL to frontend.
      return res.status(200).json({
        success: true,
        message: "Stripe Checkout created successfully",
        data: {
          checkoutUrl: session.url,
          sessionId: session.id,
        },
      });
    } catch (error) {
      console.error("Create Funding Checkout Error:", {
        message: error.message,
        type: error.type,
        code: error.code,
        decline_code: error.decline_code,
        statusCode: error.statusCode,
        requestId: error.requestId,
        rawMessage: error.raw?.message,
      });

      const isDevelopment =
        process.env.NODE_ENV !== "production";

      return res.status(500).json({
        success: false,
        message: isDevelopment
          ? error.raw?.message || error.message
          : "Unable to create payment session. Please try again.",
      });
    }
  }
);




// ==========================================
// FUNDING API 3: MY FUNDING HISTORY
// GET /api/funding/my
// DONOR ONLY
// ==========================================

app.get(
  "/api/funding/my",
  verifyAuth,
  authorizeRole("donor"),
  async (req, res) => {
    try {
      const db = getDB();

      const currentPage = Math.max(
        1,
        Number.parseInt(String(req.query.page || "1"), 10) || 1
      );

      const pageLimit = Math.min(
        100,
        Math.max(
          1,
          Number.parseInt(String(req.query.limit || "10"), 10) || 10
        )
      );

      const query = {
        userId: String(req.user.id),
      };

      const collection = db.collection("fundings");
      const total = await collection.countDocuments(query);

      const records = await collection
        .find(query)
        .sort({ createdAt: -1, _id: -1 })
        .skip((currentPage - 1) * pageLimit)
        .limit(pageLimit)
        .toArray();

      return res.status(200).json({
        success: true,
        message: "Funding history retrieved successfully",
        data: records,
        pagination: {
          total,
          page: currentPage,
          limit: pageLimit,
          totalPages: Math.ceil(total / pageLimit),
        },
      });
    } catch (error) {
      console.error("My Funding History Error:", error);

      return res.status(500).json({
        success: false,
        message: "Failed to retrieve funding history",
      });
    }
  }
);

// ==========================================
// FUNDING API 4: VERIFIED PAYMENT RECEIPT
// GET /api/funding/receipt/:sessionId
// DONOR ONLY
// ==========================================

app.get(
  "/api/funding/receipt/:sessionId",
  verifyAuth,
  authorizeRole("donor"),
  async (req, res) => {
    try {
      const { sessionId } = req.params;

      if (
        typeof sessionId !== "string" ||
        !sessionId.startsWith("cs_")
      ) {
        return res.status(400).json({
          success: false,
          message: "Invalid Stripe session ID",
        });
      }

      const db = getDB();
      const stripe = getStripe();

      const fundings = db.collection("fundings");

      const funding = await fundings.findOne({
        stripeSessionId: sessionId,
        userId: String(req.user.id),
      });

      if (!funding) {
        return res.status(404).json({
          success: false,
          message: "Funding record not found",
        });
      }

      // Verify payment directly with Stripe.
      const session = await stripe.checkout.sessions.retrieve(sessionId);

      if (
        session.payment_status !== "paid" ||
        session.metadata?.fundingId !== String(funding._id) ||
        session.metadata?.userId !== String(req.user.id)
      ) {
        return res.status(409).json({
          success: false,
          message: "Payment has not been verified successfully yet",
        });
      }

      await fundings.updateOne(
        {
          _id: funding._id,
          userId: String(req.user.id),
        },
        {
          $set: {
            paymentStatus: "successful",
            paymentIntentId:
              typeof session.payment_intent === "string"
                ? session.payment_intent
                : session.payment_intent?.id || "",
            updatedAt: new Date(),
          },
        }
      );

      const verifiedFunding = await fundings.findOne({
        _id: funding._id,
      });

      return res.status(200).json({
        success: true,
        message: "Payment receipt retrieved successfully",
        data: {
          id: String(verifiedFunding._id),
          donorName: verifiedFunding.userName,
          donorEmail: verifiedFunding.userEmail,
          amount: verifiedFunding.amount,
          currency: verifiedFunding.currency,
          transactionId: verifiedFunding.paymentIntentId,
          sessionId: verifiedFunding.stripeSessionId,
          paymentMethod: "Stripe",
          paymentStatus: "successful",
          paymentDate: verifiedFunding.updatedAt,
        },
      });
    } catch (error) {
      console.error("Funding Receipt Error:", error);

      return res.status(500).json({
        success: false,
        message: "Failed to retrieve payment receipt",
      });
    }
  }
);

// ==========================================
// FUNDING API 5: ADMIN GET ALL FUNDING RECORDS
// GET /api/admin/funding
// ADMIN ONLY
// ==========================================

app.get(
  "/api/admin/funding",
  verifyAuth,
  authorizeRole("admin"),
  async (req, res) => {
    try {
      const db = getDB();
      const collection = db.collection("fundings");

      const {
        search = "",
        status = "all",
        page = "1",
        limit = "10",
      } = req.query;

      const selectedStatus = String(status).toLowerCase();

      if (
        !["all", "pending", "successful", "failed"].includes(
          selectedStatus
        )
      ) {
        return res.status(400).json({
          success: false,
          message: "Invalid funding payment status",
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

      if (selectedStatus !== "all") {
        conditions.push({
          paymentStatus: selectedStatus,
        });
      }

      const cleanSearch = search.trim();

      if (cleanSearch) {
        const searchRegex = new RegExp(escapeRegex(cleanSearch), "i");

        conditions.push({
          $or: [
            { userName: searchRegex },
            { userEmail: searchRegex },
            { stripeSessionId: searchRegex },
            { paymentIntentId: searchRegex },
          ],
        });
      }

      const query =
        conditions.length > 0 ? { $and: conditions } : {};

      const total = await collection.countDocuments(query);

      const records = await collection
        .find(query)
        .sort({ createdAt: -1, _id: -1 })
        .skip((currentPage - 1) * pageLimit)
        .limit(pageLimit)
        .toArray();

      return res.status(200).json({
        success: true,
        message: "All funding records retrieved successfully",
        data: records,
        pagination: {
          total,
          page: currentPage,
          limit: pageLimit,
          totalPages: Math.ceil(total / pageLimit),
        },
      });
    } catch (error) {
      console.error("Admin Get Funding Records Error:", error);

      return res.status(500).json({
        success: false,
        message: "Failed to retrieve funding records",
      });
    }
  }
);

// ==========================================
// CHATBOT API
// ==========================================

app.use("/api/chatbot", chatbotRoutes);



// ==========================================
// PUBLIC DONOR SEARCH API
// GET /api/public/donors
// PUBLIC - No authentication required
// ==========================================

app.get("/api/public/donors", async (req, res) => {
  try {
    const db = getDB();
    const collection = db.collection("user");

    const {
      bloodGroup = "",
      district = "",
      upazila = "",
      search = "",
      page = "1",
      limit = "12",
    } = req.query;

    // Validate query parameters
    const params = [bloodGroup, district, upazila, search, page, limit];

    if (params.some((value) => typeof value !== "string")) {
      return res.status(400).json({
        success: false,
        message: "Invalid search parameters",
      });
    }

    if (
      bloodGroup.length > 10 ||
      district.length > 100 ||
      upazila.length > 100 ||
      search.length > 100
    ) {
      return res.status(400).json({
        success: false,
        message: "Search parameter is too long",
      });
    }

    const allowedGroups = [
      "A+", "A-", "B+", "B-",
      "AB+", "AB-", "O+", "O-",
    ];

    const normalizedBloodGroup = bloodGroup.trim().toUpperCase();

    if (
      normalizedBloodGroup &&
      !allowedGroups.includes(normalizedBloodGroup)
    ) {
      return res.status(400).json({
        success: false,
        message: "Invalid blood group",
      });
    }

    const currentPage = Math.max(1, parseInt(page, 10) || 1);
    const pageLimit = Math.min(
      50,
      Math.max(1, parseInt(limit, 10) || 12)
    );

    // Escape special regex characters
    const escapeSearch = (value) =>
      value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

    /** @type {any[]} */
    const conditions = [
      {
        $or: [
          { role: "donor" },
          { role: { $exists: false } },
          { role: null },
          { role: "" },
        ],
      },
      {
        status: { $ne: "blocked" },
      },
    ];

    // Blood group filter
    if (normalizedBloodGroup) {
      conditions.push({
        bloodGroup: normalizedBloodGroup,
      });
    }

    // District filter
    if (district.trim()) {
      conditions.push({
        district: new RegExp(
          `^${escapeSearch(district.trim())}$`,
          "i"
        ),
      });
    }

    // Upazila filter
    if (upazila.trim()) {
      conditions.push({
        upazila: new RegExp(
          `^${escapeSearch(upazila.trim())}$`,
          "i"
        ),
      });
    }

    // General search
    if (search.trim()) {
      const searchRegex = new RegExp(
        escapeSearch(search.trim()),
        "i"
      );

      conditions.push({
        $or: [
          { name: searchRegex },
          { district: searchRegex },
          { upazila: searchRegex },
        ],
      });
    }

    const query = {
      $and: conditions,
    };

    // Email intentionally excluded from public response
    const projection = {
      _id: 1,
      name: 1,
      image: 1,
      phone: 1,
      bloodGroup: 1,
      district: 1,
      upazila: 1,
    };

    const total = await collection.countDocuments(query);

    const donors = await collection
      .find(query, { projection })
      .sort({ createdAt: -1, _id: -1 })
      .skip((currentPage - 1) * pageLimit)
      .limit(pageLimit)
      .toArray();

    const formattedDonors = donors.map((/** @type {any} */ donor) => ({
      _id: donor._id,
      name: donor.name || "Blood Donor",
      image: donor.image || "",
      phone: donor.phone || "",
      bloodGroup: donor.bloodGroup || "",
      district: donor.district || "",
      upazila: donor.upazila || "",
    }));

    return res.status(200).json({
      success: true,
      message: "Donors retrieved successfully",
      data: formattedDonors,
      pagination: {
        total,
        page: currentPage,
        limit: pageLimit,
        totalPages: Math.ceil(total / pageLimit),
      },
    });
  } catch (error) {
    console.error("Public Donor Search Error:", error);

    return res.status(500).json({
      success: false,
      message: "Failed to retrieve donors",
    });
  }
});




// ==========================================
// PUBLIC HOMEPAGE API 1: HOMEPAGE STATISTICS
// GET /api/public/home-stats
// PUBLIC
// ==========================================

app.get("/api/public/home-stats", async (req, res) => {
  try {
    const db = getDB();

    const users = db.collection("user");
    const requests = db.collection("donationRequests");

    const donorQuery = {
      $or: [
        { role: "donor" },
        { role: { $exists: false } },
        { role: null },
        { role: "" },
      ],
    };

    const [
      totalUsers,
      totalDonors,
      totalVolunteers,
      totalDonationRequests,
      pendingRequests,
      completedDonations,
    ] = await Promise.all([
      users.countDocuments({}),
      users.countDocuments(donorQuery),
      users.countDocuments({ role: "volunteer" }),
      requests.countDocuments({}),
      requests.countDocuments({ status: "pending" }),
      requests.countDocuments({ status: "done" }),
    ]);

    return res.status(200).json({
      success: true,
      data: {
        totalUsers,
        totalDonors,
        totalVolunteers,
        totalDonationRequests,
        pendingRequests,
        completedDonations,
      },
    });
  } catch (error) {
    console.error("Public Homepage Stats Error:", error);

    return res.status(500).json({
      success: false,
      message: "Failed to retrieve homepage statistics",
    });
  }
});


// ==========================================
// PUBLIC HOMEPAGE API 2: LATEST PENDING REQUESTS
// GET /api/public/donation-requests
// PUBLIC
// ==========================================

app.get("/api/public/donation-requests", async (req, res) => {
  try {
    const db = getDB();

    const limit = Math.min(
      12,
      Math.max(
        1,
        Number.parseInt(String(req.query.limit || "6"), 10) || 6
      )
    );

    const requests = await db
      .collection("donationRequests")
      .find(
        { status: "pending" },
        {
          projection: {
            recipientName: 1,
            recipientDistrict: 1,
            recipientUpazila: 1,
            hospitalName: 1,
            bloodGroup: 1,
            donationDate: 1,
            donationTime: 1,
            status: 1,
            createdAt: 1,
          },
        }
      )
      .sort({ createdAt: -1, _id: -1 })
      .limit(limit)
      .toArray();

    return res.status(200).json({
      success: true,
      message: "Latest pending donation requests retrieved successfully",
      data: requests,
    });
  } catch (error) {
    console.error("Public Donation Requests Error:", error);

    return res.status(500).json({
      success: false,
      message: "Failed to retrieve donation requests",
    });
  }
});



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
