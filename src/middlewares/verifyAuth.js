
import { createRemoteJWKSet, jwtVerify } from "jose";
import { ObjectId } from "mongodb";
import { getDB } from "../config/db.js";

const authBaseUrl = process.env.AUTH_BASE_URL;

if (!authBaseUrl) {
  throw new Error("AUTH_BASE_URL is missing in backend .env");
}

const JWKS = createRemoteJWKSet(
  new URL("/api/auth/jwks", authBaseUrl)
);

export const verifyAuth = async (req, res, next) => {
  try {
    const authorization = req.headers.authorization;

    if (!authorization || !authorization.startsWith("Bearer ")) {
      return res.status(401).json({
        success: false,
        message: "Authentication required",
      });
    }

    const token = authorization.split(" ")[1];

    const { payload } = await jwtVerify(token, JWKS, {
      issuer: authBaseUrl,
      audience: authBaseUrl,
    });

    if (!payload.sub) {
      return res.status(401).json({
        success: false,
        message: "Invalid authentication token",
      });
    }

    const db = getDB();
    const userId = payload.sub;

    // Support both String and ObjectId MongoDB IDs
    const userQueries = [{ _id: userId }];

    if (ObjectId.isValid(userId)) {
      userQueries.push({
        _id: new ObjectId(userId),
      });
    }

    const user = await db.collection("user").findOne({
      $or: userQueries,
    });

    if (!user) {
      console.log("User not found in MongoDB. JWT sub:", userId);

      return res.status(404).json({
        success: false,
        message: "User account not found",
      });
    }

    if (user.status === "blocked") {
      return res.status(403).json({
        success: false,
        message: "Your account has been blocked",
      });
    }

    req.user = {
      id: String(user._id),
      name: user.name,
      email: user.email,
      role: user.role || "donor",
      status: user.status || "active",
    };

    next();
  } catch (error) {
    console.error("Authentication error:", error.message);

    return res.status(401).json({
      success: false,
      message: "Invalid or expired authentication token",
    });
  }
};

export const authorizeRole = (...roles) => {
  return (req, res, next) => {
    if (!req.user || !roles.includes(req.user.role)) {
      return res.status(403).json({
        success: false,
        message: "You do not have permission to access this resource",
      });
    }

    next();
  };
};
