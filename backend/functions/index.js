const { onRequest } = require("firebase-functions/v2/https");
const { defineSecret } = require("firebase-functions/params");
const cors = require("cors")({ origin: true });
const crypto = require("crypto");
const { GoogleGenAI } = require("@google/genai");
const { getApps, initializeApp } = require("firebase-admin/app");
const { getAuth } = require("firebase-admin/auth");
const { getFirestore } = require("firebase-admin/firestore");

const RAZORPAY_KEY_SECRET = defineSecret("RAZORPAY_KEY_SECRET");
const GEMINI_API_KEY = defineSecret("GEMINI_API_KEY");

if (!getApps().length) initializeApp();

const db = getFirestore();

class HttpError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

function requiredEnv(name) {
  const value = process.env[name];
  if (!value) throw new HttpError(500, `Missing required configuration: ${name}`);
  return value;
}

function getRazorpay() {
  const Razorpay = require("razorpay");
  return new Razorpay({
    key_id: requiredEnv("RAZORPAY_KEY_ID"),
    key_secret: requireSecret(RAZORPAY_KEY_SECRET, "RAZORPAY_KEY_SECRET"),
  });
}

function requireSecret(secret, name) {
  const value = secret.value();
  if (!value) throw new HttpError(500, `Missing required configuration: ${name}`);
  return value;
}

function withAuth(roles, handler) {
  return (req, res) => cors(req, res, async () => {
    if (req.method === "OPTIONS") return res.status(204).send("");
    if (req.method !== "POST") return res.status(405).json({ error: "Method Not Allowed" });

    try {
      const authorization = req.get("authorization") || "";
      const match = authorization.match(/^Bearer (.+)$/i);
      if (!match) throw new HttpError(401, "A Firebase ID token is required.");

      let decoded;
      try {
        decoded = await getAuth().verifyIdToken(match[1]);
      } catch {
        throw new HttpError(401, "The Firebase ID token is invalid or expired.");
      }
      const userSnapshot = await db.collection("users").doc(decoded.uid).get();
      const profile = userSnapshot.exists ? userSnapshot.data() : null;
      if (!profile || !roles.includes(profile.role)) {
        throw new HttpError(403, "Your account role is not permitted to perform this action.");
      }

      await handler(req, res, { uid: decoded.uid, role: profile.role, profile });
    } catch (error) {
      if (error instanceof HttpError) {
        return res.status(error.status).json({ error: error.message });
      }
      console.error("Cloud Function request failed:", error);
      return res.status(500).json({ error: "The request could not be completed." });
    }
  });
}

function requireString(value, name) {
  if (typeof value !== "string" || !value.trim()) {
    throw new HttpError(400, `${name} is required.`);
  }
  return value.trim();
}

function verifySignature(orderId, paymentId, signature, secret) {
  const expected = crypto
    .createHmac("sha256", secret)
    .update(`${orderId}|${paymentId}`)
    .digest();
  let received;
  try {
    received = Buffer.from(signature, "hex");
  } catch {
    return false;
  }
  return received.length === expected.length && crypto.timingSafeEqual(received, expected);
}

function getSlot(slots, slotTime) {
  return Array.isArray(slots) ? slots.find((slot) => slot.time === slotTime) : undefined;
}

exports.analyzeMedicalReport = onRequest(
  {
    region: "asia-south1",
    cors: true,
    timeoutSeconds: 120,
    memory: "1GiB",
    maxInstances: 10,
    secrets: [GEMINI_API_KEY],
  },
  withAuth(["patient"], async (req, res) => {
    const { fileBase64, mimeType = "image/png", docTitle = "Medical Document", category = "General" } = req.body || {};
    if (typeof fileBase64 !== "string" || !fileBase64) {
      throw new HttpError(400, "Missing document or image payload.");
    }

    const cleanBase64 = fileBase64.replace(/^data:[a-zA-Z0-9/+\-.]+;base64,/, "");
    const clinicalPrompt = `
You are a Board-Certified Clinical Pathologist and Patient Health Educator AI on the MediConnect platform.
Analyze this medical document or visual medical condition photo (e.g. lab report, prescription, skin allergy, radiology scan).

Document Name: ${docTitle}
Category: ${category}

Tasks:
1. Identify whether this is a structured lab report (e.g., Blood, CBC, Thyroid, Urine) or a clinical/visual photo (e.g., skin allergy, rash, wound, X-ray).
2. If it contains numeric biomarkers, extract the exact Parameter Name, Measured Value, Reference Range, and flag it as "normal", "low", or "high". If visual (like an allergic rash), describe key visual findings as parameters.
3. Classify overall urgency into one of: "Normal" | "Moderate" | "Critical".
4. Write 2-3 clear, compassionate summary bullet points explaining the clinical findings in plain, non-jargon English.
5. Provide 2-3 actionable, safe lifestyle or dietary precautions.

Respond STRICTLY in valid JSON matching this schema:
{
  "reportTitle": "string",
  "urgency": "Normal" | "Moderate" | "Critical",
  "documentType": "string",
  "biomarkers": [
    { "parameter": "string", "value": "string", "range": "string", "status": "normal" | "low" | "high" }
  ],
  "summary": ["string"],
  "dietPrecautions": ["string"]
}
`;

    const ai = new GoogleGenAI({ apiKey: requireSecret(GEMINI_API_KEY, "GEMINI_API_KEY") });
    const response = await ai.models.generateContent({
      model: "gemini-2.5-flash",
      contents: [{
        role: "user",
        parts: [
          { text: clinicalPrompt },
          { inlineData: { mimeType, data: cleanBase64 } },
        ],
      }],
      config: { responseMimeType: "application/json", temperature: 0.1 },
    });

    let result;
    try {
      result = JSON.parse(response.text);
    } catch (error) {
      console.error("Clinical analysis returned invalid JSON:", error);
      throw new HttpError(502, "The analysis service returned an invalid response.");
    }
    return res.status(200).json({
      success: true,
      ...result,
      analyzedAt: new Date().toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" }),
    });
  })
);

exports.createRazorpayOrder = onRequest(
  { region: "asia-south1", cors: true, secrets: [RAZORPAY_KEY_SECRET] },
  withAuth(["patient"], async (req, res, { uid }) => {
    const doctorId = requireString(req.body?.doctorId, "Doctor");
    const slotTime = requireString(req.body?.slotTime, "Slot");
    const date = requireString(req.body?.date, "Date");
    const doctorSnapshot = await db.collection("doctors").doc(doctorId).get();
    if (!doctorSnapshot.exists || doctorSnapshot.data().isApproved === false) {
      throw new HttpError(404, "The selected doctor is unavailable.");
    }

    const doctor = doctorSnapshot.data();
    const slot = getSlot(doctor.slots, slotTime);
    if (!slot || slot.isFull) throw new HttpError(409, "This consultation slot is unavailable.");
    const fee = Number(doctor.fee);
    if (!Number.isFinite(fee) || fee <= 0) throw new HttpError(400, "The consultation fee is invalid.");

    const order = await getRazorpay().orders.create({
      amount: Math.round(fee * 100),
      currency: "INR",
      receipt: `mc_${crypto.randomBytes(12).toString("hex")}`,
      notes: { userId: uid, doctorId, slotTime, date },
    });
    return res.status(200).json(order);
  })
);

exports.bookAppointmentWithLock = onRequest(
  { region: "asia-south1", cors: true, secrets: [RAZORPAY_KEY_SECRET] },
  withAuth(["patient"], async (req, res, { uid, profile }) => {
    const doctorId = requireString(req.body?.doctorId, "Doctor");
    const slotTime = requireString(req.body?.slotTime, "Slot");
    const date = requireString(req.body?.date, "Date");
    const orderId = requireString(req.body?.razorpayOrderId, "Razorpay order ID");
    const paymentId = requireString(req.body?.razorpayPaymentId, "Razorpay payment ID");
    const signature = requireString(req.body?.razorpaySignature, "Razorpay signature");
    const consultationMode = requireString(req.body?.consultationMode, "Consultation mode");
    const patientPhone = typeof req.body?.patientPhone === "string" ? req.body.patientPhone.slice(0, 40) : "";

    const doctorRef = db.collection("doctors").doc(doctorId);
    const doctorSnapshot = await doctorRef.get();
    if (!doctorSnapshot.exists || doctorSnapshot.data().isApproved === false) {
      throw new HttpError(404, "The selected doctor is unavailable.");
    }

    const doctor = doctorSnapshot.data();
    const fee = Number(doctor.fee);
    const amount = Math.round(fee * 100);
    if (!Number.isFinite(fee) || fee <= 0) throw new HttpError(400, "The consultation fee is invalid.");

    const razorpay = getRazorpay();
    const [order, payment] = await Promise.all([
      razorpay.orders.fetch(orderId),
      razorpay.payments.fetch(paymentId),
    ]);
    const notes = order.notes || {};
    if (
      !verifySignature(orderId, paymentId, signature, requireSecret(RAZORPAY_KEY_SECRET, "RAZORPAY_KEY_SECRET"))
      || order.amount !== amount
      || order.currency !== "INR"
      || payment.order_id !== orderId
      || payment.amount !== amount
      || payment.currency !== "INR"
      || payment.status !== "captured"
      || notes.userId !== uid
      || notes.doctorId !== doctorId
      || notes.slotTime !== slotTime
      || notes.date !== date
    ) {
      throw new HttpError(400, "Payment verification failed.");
    }

    const slot = getSlot(doctor.slots, slotTime);
    if (!slot || slot.isFull) throw new HttpError(409, "This consultation slot has already been reserved.");

    const appointmentRef = db.collection("appointments").doc();
    const appointment = {
      id: appointmentRef.id,
      tokenId: `MC-${crypto.randomInt(100000, 1000000)}`,
      doctorId,
      doctor: doctor.name || "Specialist",
      specialty: doctor.specialty || "General Medicine",
      hospital: doctor.hospital || "",
      patientId: uid,
      patientName: profile.name || "Patient",
      patientEmail: profile.email || "",
      patientPhone,
      consultationMode,
      date,
      time: slotTime,
      fee,
      paymentStatus: "paid",
      status: "confirmed",
      razorpayPaymentId: paymentId,
      razorpayOrderId: orderId,
      createdAt: new Date().toISOString(),
    };

    await db.runTransaction(async (transaction) => {
      const currentDoctor = await transaction.get(doctorRef);
      if (!currentDoctor.exists) throw new HttpError(404, "The selected doctor is unavailable.");
      const currentSlots = currentDoctor.data().slots;
      const currentSlot = getSlot(currentSlots, slotTime);
      if (!currentSlot || currentSlot.isFull) {
        throw new HttpError(409, "This consultation slot has already been reserved.");
      }
      transaction.update(doctorRef, {
        slots: currentSlots.map((item) => item.time === slotTime ? { ...item, isFull: true } : item),
        updatedAt: new Date().toISOString(),
      });
      transaction.create(appointmentRef, appointment);
    });

    return res.status(200).json({ success: true, appointment });
  })
);

exports.updateBedInventory = onRequest(
  { region: "asia-south1", cors: true },
  withAuth(["hospital", "admin"], async (req, res, { uid, role }) => {
    const hospitalId = requireString(req.body?.hospitalId, "Hospital");
    const bedType = req.body?.bedType;
    const action = req.body?.action;
    if (!["icu", "oxygen", "general"].includes(bedType) || !["admit", "discharge"].includes(action)) {
      throw new HttpError(400, "Invalid bed type or action.");
    }
    if (role !== "admin" && uid !== hospitalId) throw new HttpError(403, "You cannot update this hospital.");

    const hospitalRef = db.collection("hospitals").doc(hospitalId);
    await db.runTransaction(async (transaction) => {
      const hospitalSnapshot = await transaction.get(hospitalRef);
      if (!hospitalSnapshot.exists) throw new HttpError(404, "Hospital record not found.");
      const beds = hospitalSnapshot.data().beds || {};
      const current = beds[bedType];
      if (!current || !Number.isInteger(current.total) || !Number.isInteger(current.available)) {
        throw new HttpError(400, `The ${bedType} bed capacity has not been configured.`);
      }
      if (action === "admit" && current.available <= 0) {
        throw new HttpError(409, `No ${bedType.toUpperCase()} beds are available.`);
      }
      if (action === "discharge" && current.available >= current.total) {
        throw new HttpError(409, `${bedType.toUpperCase()} beds are already at capacity.`);
      }
      const next = {
        ...current,
        available: current.available + (action === "admit" ? -1 : 1),
      };
      transaction.update(hospitalRef, {
        [`beds.${bedType}`]: next,
        updatedAt: new Date().toISOString(),
      });
    });
    return res.status(200).json({ success: true, message: "Bed telemetry updated." });
  })
);

exports.updateBedCapacity = onRequest(
  { region: "asia-south1", cors: true },
  withAuth(["hospital", "admin"], async (req, res, { uid, role }) => {
    const hospitalId = requireString(req.body?.hospitalId, "Hospital");
    const requestedBeds = req.body?.beds;
    const bedTypes = ["icu", "oxygen", "general"];
    if (!requestedBeds || bedTypes.some((type) =>
      !Number.isInteger(requestedBeds[type]) || requestedBeds[type] < 0 || requestedBeds[type] > 10000
    )) {
      throw new HttpError(400, "Each bed capacity must be a non-negative whole number.");
    }
    if (role !== "admin" && uid !== hospitalId) throw new HttpError(403, "You cannot update this hospital.");

    const hospitalRef = db.collection("hospitals").doc(hospitalId);
    await db.runTransaction(async (transaction) => {
      const hospitalSnapshot = await transaction.get(hospitalRef);
      if (!hospitalSnapshot.exists) throw new HttpError(404, "Hospital record not found.");
      const beds = hospitalSnapshot.data().beds || {};
      for (const type of bedTypes) {
        const available = Number(beds[type]?.available) || 0;
        if (requestedBeds[type] < available) {
          throw new HttpError(400, `The ${type} capacity cannot be less than currently available beds.`);
        }
      }
      transaction.update(hospitalRef, {
        beds: Object.fromEntries(bedTypes.map((type) => [
          type,
          { total: requestedBeds[type], available: Number(beds[type]?.available) || 0 },
        ])),
        updatedAt: new Date().toISOString(),
      });
    });
    return res.status(200).json({ success: true, message: "Bed capacity updated." });
  })
);

exports.deductBloodStock = onRequest(
  { region: "asia-south1", cors: true },
  withAuth(["bloodbank", "admin"], async (req, res, { uid, role }) => {
    const bloodBankId = requireString(req.body?.bloodBankId, "Blood bank");
    const bloodGroup = req.body?.bloodGroup;
    const units = req.body?.units === undefined ? 1 : Number(req.body.units);
    const bloodGroups = ["A+", "A-", "B+", "B-", "AB+", "AB-", "O+", "O-"];
    if (!bloodGroups.includes(bloodGroup) || !Number.isInteger(units) || units < 1 || units > 100) {
      throw new HttpError(400, "Invalid blood group or unit count.");
    }
    if (role !== "admin" && uid !== bloodBankId) throw new HttpError(403, "You cannot update this blood bank.");

    const bankRef = db.collection("bloodbanks").doc(bloodBankId);
    await db.runTransaction(async (transaction) => {
      const bankSnapshot = await transaction.get(bankRef);
      if (!bankSnapshot.exists) throw new HttpError(404, "Blood bank not found.");
      const stock = bankSnapshot.data().stock || {};
      const available = Number(stock[bloodGroup]) || 0;
      if (available < units) throw new HttpError(409, `Insufficient units for ${bloodGroup}.`);
      transaction.update(bankRef, {
        [`stock.${bloodGroup}`]: available - units,
        updatedAt: new Date().toISOString(),
      });
    });
    return res.status(200).json({ success: true, message: `Deducted ${units} units of ${bloodGroup}` });
  })
);
