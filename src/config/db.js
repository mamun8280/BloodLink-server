
import { MongoClient } from "mongodb";

let db;
let client;

export const connectDB = async () => {
  try {
    const uri = process.env.MONGODB_URI;
    const dbName = process.env.DB_NAME;

    if (!uri) {
      throw new Error("MONGODB_URI is missing in .env file");
    }

    client = new MongoClient(uri);

    await client.connect();

    db = client.db(dbName);

    console.log(`MongoDB Connected: ${dbName}`);

    return db;
  } catch (error) {
    console.error("MongoDB Connection Failed:", error.message);
    process.exit(1);
  }
};

export const getDB = () => {
  if (!db) {
    throw new Error("Database is not connected");
  }

  return db;
};
