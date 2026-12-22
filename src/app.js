
import express from "express";
import cors from "cors";
import chatbotRoutes from "./modules/chatbot/chatbot.routes.js";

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
  res.status(200).json({
    success: true,
    message: "Welcome to BloodLink API",
    status: "Server is running",
  });
});

// Chatbot API
app.use("/api/chatbot", chatbotRoutes);

// 404 Handler
app.use((req, res) => {
  res.status(404).json({
    success: false,
    message: "API route not found",
  });
});

export default app;
