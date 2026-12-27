
import { MongoClient } from "mongodb";

let db;
let client;
let connectionPromise;

export const connectDB = async () => {
  if (db) {
    return db;
  }

  if (connectionPromise) {
    return connectionPromise;
  }

  connectionPromise = (async () => {
    const uri = process.env.MONGODB_URI;
    const dbName = process.env.DB_NAME;

    if (!uri) {
      throw new Error("MONGODB_URI is missing");
    }

    if (!dbName) {
      throw new Error("DB_NAME is missing");
    }

    try {
      client = new MongoClient(uri);

      await client.connect();

      db = client.db(dbName);

      console.log(`MongoDB Connected: ${dbName}`);

      return db;
    } catch (error) {
      client = null;
      db = null;
      throw error;
    } finally {
      connectionPromise = null;
    }
  })();

  return connectionPromise;
};

export const getDB = () => {
  if (!db) {
    throw new Error("Database is not connected");
  }

  return db;
};
