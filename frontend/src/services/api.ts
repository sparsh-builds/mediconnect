import { auth } from "@/firebaseconfig";

const projectId = import.meta.env.VITE_FIREBASE_PROJECT_ID;
const region = import.meta.env.VITE_FIREBASE_FUNCTIONS_REGION || "asia-south1";
const FUNCTIONS_BASE_URL =
  import.meta.env.VITE_FUNCTIONS_BASE_URL ||
  (import.meta.env.DEV
    ? `http://127.0.0.1:5001/${projectId}/${region}`
    : `https://${region}-${projectId}.cloudfunctions.net`);

async function postFunction<T>(name: string, payload: Record<string, unknown>): Promise<T> {
  const currentUser = auth.currentUser;
  if (!currentUser) throw new Error("Please sign in before continuing.");

  const idToken = await currentUser.getIdToken();
  const response = await fetch(`${FUNCTIONS_BASE_URL}/${name}`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${idToken}`,
    },
    body: JSON.stringify(payload),
  });
  const result = await response.json();
  if (!response.ok) throw new Error(result.error || `The ${name} request failed.`);
  return result as T;
}

export interface BookingPayment {
  doctorId: string;
  slotTime: string;
  date: string;
  consultationMode: string;
  patientPhone?: string;
  razorpayOrderId: string;
  razorpayPaymentId: string;
  razorpaySignature: string;
}

export async function analyzeMedicalReport(payload: {
  fileBase64: string;
  mimeType: string;
  docTitle: string;
  category: string;
}) {
  return postFunction<Record<string, unknown>>("analyzeMedicalReport", payload);
}

export async function createRazorpayOrder(booking: Pick<BookingPayment, "doctorId" | "slotTime" | "date">) {
  return postFunction<Record<string, unknown>>("createRazorpayOrder", booking);
}

export async function createAppointmentBooking(payload: BookingPayment) {
  const result = await postFunction<{ appointment: Record<string, unknown> }>(
    "bookAppointmentWithLock",
    payload
  );
  return result.appointment;
}

export async function updateBedInventory(payload: {
  hospitalId: string;
  bedType: "icu" | "oxygen" | "general";
  action: "admit" | "discharge";
}) {
  return postFunction<{ success: boolean; message: string }>("updateBedInventory", payload);
}

export async function updateBedCapacity(payload: {
  hospitalId: string;
  beds: { icu: number; oxygen: number; general: number };
}) {
  return postFunction<{ success: boolean; message: string }>("updateBedCapacity", payload);
}

export async function deductBloodStock(payload: {
  bloodBankId: string;
  bloodGroup: string;
  units: number;
}) {
  return postFunction<{ success: boolean; message: string }>("deductBloodStock", payload);
}
