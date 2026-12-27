
import "dotenv/config";

import app from "./app.js";
import { connectDB } from "./config/db.js";

// Local development server
if (process.env.NODE_ENV !== "production") {
  const PORT = process.env.PORT || 5000;

  connectDB()
    .then(() => {
      app.listen(PORT, () => {
        console.log(`BloodLink Server running on port ${PORT}`);
        console.log(`Server URL: http://localhost:${PORT}`);
      });
    })
    .catch((error) => {
      console.error("Server startup failed:", error.message);
    });
}

// Export Express app for Vercel
export default app;
