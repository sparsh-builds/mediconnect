const fs = require("node:fs");
const path = require("node:path");
const assert = require("node:assert/strict");
const { after, before, beforeEach, test } = require("node:test");
const {
  assertFails,
  assertSucceeds,
  initializeTestEnvironment,
} = require("@firebase/rules-unit-testing");
const { doc, getDoc, setDoc, updateDoc } = require("firebase/firestore");

const projectId = "demo-mediconnect";
let testEnv;

before(async () => {
  testEnv = await initializeTestEnvironment({
    projectId,
    firestore: {
      rules: fs.readFileSync(path.resolve(__dirname, "../../../firestore.rules"), "utf8"),
    },
  });
});

after(async () => {
  await testEnv.cleanup();
});

beforeEach(async () => {
  await testEnv.clearFirestore();
  await testEnv.withSecurityRulesDisabled(async (context) => {
    const db = context.firestore();
    await setDoc(doc(db, "users", "patient-1"), { role: "patient" });
    await setDoc(doc(db, "users", "hospital-1"), { role: "hospital" });
    await setDoc(doc(db, "users", "bloodbank-1"), { role: "bloodbank" });
    await setDoc(doc(db, "users", "admin-1"), { role: "admin" });
    await setDoc(doc(db, "hospitals", "hospital-1"), {
      userId: "hospital-1",
      isVerified: false,
      beds: {
        icu: { total: 0, available: 0 },
        oxygen: { total: 0, available: 0 },
        general: { total: 0, available: 0 },
      },
    });
    await setDoc(doc(db, "bloodbanks", "bloodbank-1"), {
      userId: "bloodbank-1",
      isVerified: false,
      stock: { "A+": 0 },
    });
  });
});

test("users can create only their own patient profile", async () => {
  const patientDb = testEnv.authenticatedContext("new-patient").firestore();
  await assertSucceeds(setDoc(doc(patientDb, "users", "new-patient"), { role: "patient" }));
  await assertFails(setDoc(doc(patientDb, "users", "new-provider"), { role: "patient" }));
  await assertFails(setDoc(doc(patientDb, "users", "new-doctor"), { role: "doctor" }));
});

test("provider roles require an admin-approved request", async () => {
  const patientDb = testEnv.authenticatedContext("patient-1").firestore();
  const request = doc(patientDb, "roleRequests", "patient-1");

  await assertSucceeds(setDoc(request, {
    userId: "patient-1",
    name: "Provider Applicant",
    email: "applicant@example.test",
    requestedRole: "hospital",
    status: "pending",
  }));
  await assertFails(updateDoc(request, { status: "approved" }));
  await assertFails(setDoc(doc(patientDb, "roleRequests", "admin-1"), {
    userId: "admin-1",
    requestedRole: "admin",
    status: "pending",
  }));

  const adminDb = testEnv.authenticatedContext("admin-1").firestore();
  await assertSucceeds(updateDoc(doc(adminDb, "users", "patient-1"), { role: "hospital" }));
  await assertFails(setDoc(doc(patientDb, "hospitals", "patient-1"), { isVerified: true }));
});

test("new facilities remain unverified and use the canonical schemas", async () => {
  const hospitalDb = testEnv.authenticatedContext("hospital-1").firestore();
  const hospital = await getDoc(doc(hospitalDb, "hospitals", "hospital-1"));
  const hospitalData = hospital.data();
  assert.strictEqual(hospitalData.isVerified, false);
  assert.deepStrictEqual(hospitalData.beds, {
    icu: { total: 0, available: 0 },
    oxygen: { total: 0, available: 0 },
    general: { total: 0, available: 0 },
  });

  const bankDb = testEnv.authenticatedContext("bloodbank-1").firestore();
  const bank = await getDoc(doc(bankDb, "bloodbanks", "bloodbank-1"));
  assert.strictEqual(bank.data().isVerified, false);
  await assertSucceeds(updateDoc(doc(bankDb, "bloodbanks", "bloodbank-1"), {
    stock: { "A+": 1 },
  }));
  await assertFails(setDoc(doc(bankDb, "blood_banks", "bloodbank-1"), { stock: {} }));
});

test("appointments cannot be created or changed by clients", async () => {
  const patientDb = testEnv.authenticatedContext("patient-1").firestore();
  const appointment = doc(patientDb, "appointments", "client-created");
  await assertFails(setDoc(appointment, { patientId: "patient-1", paymentStatus: "paid" }));

  await testEnv.withSecurityRulesDisabled(async (context) => {
    await setDoc(doc(context.firestore(), "appointments", "server-created"), {
      patientId: "patient-1",
      status: "confirmed",
    });
  });
  await assertFails(updateDoc(doc(patientDb, "appointments", "server-created"), { status: "cancelled" }));
});
