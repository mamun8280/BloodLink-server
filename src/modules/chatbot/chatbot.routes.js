
import express from "express";
import { GoogleGenAI } from "@google/genai";

const router = express.Router();

const sleep = (ms) =>
  new Promise((resolve) => setTimeout(resolve, ms));

router.post("/", async (req, res) => {
  console.log("BloodLink Chatbot API Called");

  try {
    const { message } = req.body;

    console.log("Received message:", message);

    // Validate message
    if (!message || typeof message !== "string" || !message.trim()) {
      return res.status(400).json({
        success: false,
        message: "Please provide a valid message.",
      });
    }

    if (message.length > 2000) {
      return res.status(400).json({
        success: false,
        message: "Message cannot exceed 2000 characters.",
      });
    }

    // Check Gemini API Key
    if (!process.env.GEMINI_API_KEY) {
      console.error("GEMINI_API_KEY is missing!");

      return res.status(500).json({
        success: false,
        message: "Gemini API key is not configured.",
      });
    }

    const ai = new GoogleGenAI({
      apiKey: process.env.GEMINI_API_KEY,
    });

    const systemInstruction = `
You are BloodLink Assistant, an AI assistant for a blood donation platform.

Your responsibilities:
1. Answer questions about blood donation eligibility.
2. Explain preparation before donating blood.
3. Explain the blood donation process.
4. Explain aftercare following blood donation.
5. Help users who want to donate blood understand the next steps.
6. Provide simple, friendly and easy-to-understand information.

Important rules:
- Focus on blood donation and related educational topics.
- Understand Bangla, English and Banglish.
- Reply in the same language used by the user whenever possible.
- If someone says "ami rokto dibo" or wants to donate blood,
  appreciate their intention and explain the next steps.
- Do not diagnose medical conditions or prescribe medicines.
- Do not personally decide whether someone is eligible to donate.
- Recommend consulting a qualified healthcare professional
  or blood donation center for personal medical advice.
- Never claim to replace a doctor.
- Keep responses friendly, clear and concise.
`;

    let response;
    let lastError;

    // Automatic retry: maximum 3 attempts
    for (let attempt = 1; attempt <= 3; attempt++) {
      try {
        console.log(`Sending request to Gemini (Attempt ${attempt}/3)...`);

        response = await ai.models.generateContent({
          model: "gemini-3.5-flash-lite",
          contents: message.trim(),
          config: {
            systemInstruction,
          },
        });

        break;
      } catch (error) {
        lastError = error;

        const retryableStatuses = [429, 500, 502, 503, 504];

        if (
          !retryableStatuses.includes(error.status) ||
          attempt === 3
        ) {
          throw error;
        }

        console.log(
          `Gemini temporarily unavailable. Retrying in ${attempt * 2} seconds...`
        );

        await sleep(attempt * 2000);
      }
    }

    const reply = response?.text;

    if (!reply) {
      throw new Error("Gemini returned an empty response.");
    }

    console.log("Gemini response received successfully.");

    return res.status(200).json({
      success: true,
      reply,
    });
  } catch (error) {
    console.error("BloodLink Chatbot Error:", error);

    return res.status(error.status === 503 ? 503 : 500).json({
      success: false,
      message:
        "Sorry! The AI assistant is temporarily unavailable. Please try again.",
    });
  }
});

export default router;
