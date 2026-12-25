import { GoogleGenAI } from "@google/genai";

export const MAX_PAYLOAD_BYTES = 100 * 1024; // 100 KB
export const REQUEST_TIMEOUT_MS = 48000; // Aman di bawah maxDuration 60s Vercel

// Pemetaan mode ramah guru ke Environment Variable Vercel
export function resolveModelByMode(modeInput) {
  const fastModel = process.env.GEMINI_MODEL_FAST || "gemini-3.5-flash-lite";
  const balancedModel = process.env.GEMINI_MODEL_BALANCED || "gemini-3.8-flash";
  const deepModel = process.env.GEMINI_MODEL_DEEP || "gemini-4-hydrogen";

  const normalized = String(modeInput || "").trim().toLowerCase();
  if (normalized === "fast" || normalized === "cepat" || normalized === fastModel) {
    return { mode: "fast", model: fastModel, fallback: balancedModel };
  }
  if (normalized === "deep" || normalized === "mendalam" || normalized === deepModel) {
    return { mode: "deep", model: deepModel, fallback: balancedModel };
  }
  return { mode: "balanced", model: balancedModel, fallback: fastModel };
}

export function getAllowedOrigins(req) {
  const envOrigins = (process.env.ALLOWED_ORIGINS || "")
    .split(",")
    .map((o) => o.trim())
    .filter(Boolean);

  if (envOrigins.length > 0) return envOrigins;

  // Izinkan same-origin Vercel host dan localhost untuk pengembangan
  const host = req?.headers?.host || "";
  const defaults = [
    "http://localhost:3000",
    "http://127.0.0.1:3000",
    "http://localhost:5500",
    "http://127.0.0.1:5500"
  ];
  if (host) {
    defaults.push(`https://${host}`, `http://${host}`);
  }
  return defaults;
}

export function applySecurityHeaders(req, res) {
  const origin = req?.headers?.origin || "";
  const allowedOrigins = getAllowedOrigins(req);

  res.setHeader("X-Content-Type-Options", "nosniff");
  res.setHeader("X-Frame-Options", "DENY");
  res.setHeader("Referrer-Policy", "strict-origin-when-cross-origin");
  res.setHeader("Vary", "Origin");

  if (!origin) {
    // Request same-origin tanpa header Origin
    return { allowed: true };
  }

  if (allowedOrigins.includes(origin)) {
    res.setHeader("Access-Control-Allow-Origin", origin);
    res.setHeader("Access-Control-Allow-Methods", "POST, OPTIONS");
    res.setHeader("Access-Control-Allow-Headers", "Content-Type");
    return { allowed: true };
  }

  return { allowed: false, origin };
}

export function parseAndValidateBody(req) {
  if (!req?.body) return { body: {}, error: null, status: 200 };

  let rawLength = 0;
  let parsed = null;

  if (typeof req.body === "string") {
    rawLength = Buffer.byteLength(req.body, "utf8");
    if (rawLength > MAX_PAYLOAD_BYTES) {
      return {
        body: null,
        error: "Ukuran data permintaan melebihi batas maksimal 100 KB.",
        status: 413
      };
    }
    try {
      parsed = JSON.parse(req.body);
    } catch {
      return {
        body: null,
        error: "Format body permintaan bukan JSON yang valid.",
        status: 400
      };
    }
  } else if (typeof req.body === "object" && !Array.isArray(req.body)) {
    rawLength = Buffer.byteLength(JSON.stringify(req.body), "utf8");
    if (rawLength > MAX_PAYLOAD_BYTES) {
      return {
        body: null,
        error: "Ukuran data permintaan melebihi batas maksimal 100 KB.",
        status: 413
      };
    }
    parsed = req.body;
  } else {
    return {
      body: null,
      error: "Format body permintaan tidak didukung.",
      status: 400
    };
  }

  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
    return {
      body: null,
      error: "Payload JSON harus berupa objek.",
      status: 400
    };
  }

  return { body: parsed, error: null, status: 200 };
}

export function cleanJsonText(rawText) {
  return String(rawText || "")
    .trim()
    .replace(/^```(?:json)?\s*/i, "")
    .replace(/\s*```$/i, "")
    .trim();
}

function isRetryableError(error) {
  const status = error?.status || error?.code || error?.response?.status;
  const message = String(error?.message || "").toLowerCase();
  return (
    status === 503 ||
    status === 429 ||
    message.includes("503") ||
    message.includes("429") ||
    message.includes("unavailable") ||
    message.includes("high demand") ||
    message.includes("resource_exhausted")
  );
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function withTimeout(promise, timeoutMs) {
  let timer;
  const timeoutPromise = new Promise((_, reject) => {
    timer = setTimeout(() => {
      const err = new Error("Waktu tunggu server ke layanan AI habis (timeout).");
      err.status = 504;
      reject(err);
    }, timeoutMs);
  });
  try {
    return await Promise.race([promise, timeoutPromise]);
  } finally {
    clearTimeout(timer);
  }
}

export async function generateStructuredJSON({
  apiKey,
  modeInput,
  contents,
  systemInstruction,
  responseSchema,
  maxRetries = 1
}) {
  const ai = new GoogleGenAI({ apiKey });
  const { mode, model: primaryModel, fallback: fallbackModel } = resolveModelByMode(modeInput);

  const callModel = async (targetModel) => {
    return withTimeout(
      ai.models.generateContent({
        model: targetModel,
        contents,
        config: {
          systemInstruction,
          responseMimeType: "application/json",
          responseSchema
        }
      }),
      REQUEST_TIMEOUT_MS
    );
  };

  let lastError = null;
  for (let attempt = 0; attempt <= maxRetries; attempt += 1) {
    try {
      const response = await callModel(primaryModel);
      return { response, modelUsed: primaryModel, modeUsed: mode };
    } catch (error) {
      lastError = error;
      if (isRetryableError(error) && attempt < maxRetries) {
        const backoffMs = 1200 * (attempt + 1);
        await sleep(backoffMs);
        continue;
      }
      break;
    }
  }

  if (isRetryableError(lastError) && primaryModel !== fallbackModel) {
    console.warn(`[MejaGuru Fallback] ${primaryModel} gagal, beralih ke ${fallbackModel}`);
    const fallbackResponse = await callModel(fallbackModel);
    return { response: fallbackResponse, modelUsed: fallbackModel, modeUsed: mode };
  }

  throw lastError;
}

export function formatPublicError(error, defaultMessage) {
  const rawStatus = Number.isInteger(error?.status)
    ? error.status
    : Number.isInteger(error?.code)
    ? error.code
    : 500;
  const statusCode = rawStatus >= 400 && rawStatus <= 599 ? rawStatus : 500;
  const rawMsg = String(error?.message || "");

  if (statusCode === 429 || /429|RESOURCE_EXHAUSTED|quota/i.test(rawMsg)) {
    return {
      statusCode: 429,
      message: "Batas kuota permintaan AI sementara tercapai. Tunggu 15–30 detik lalu coba lagi."
    };
  }
  if (statusCode === 503 || /503|unavailable|high demand/i.test(rawMsg)) {
    return {
      statusCode: 503,
      message: "Layanan AI sedang sibuk. Silakan coba kembali beberapa saat lagi."
    };
  }
  if (statusCode === 504 || /timeout/i.test(rawMsg)) {
    return {
      statusCode: 504,
      message: "Waktu proses AI habis (timeout). Coba gunakan mode Cepat atau kurangi jumlah pertemuan."
    };
  }
  if (statusCode === 404 || /NOT_FOUND/i.test(rawMsg)) {
    return {
      statusCode: 404,
      message: "Konfigurasi model AI pada server tidak ditemukan. Periksa Environment Variable Vercel."
    };
  }

  // Sanitasi: jangan pernah kembalikan stack trace ke client
  return {
    statusCode,
    message: defaultMessage || "Terjadi kesalahan pada server saat memproses permintaan."
  };
}
