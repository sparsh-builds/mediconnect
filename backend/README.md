# MediConnect backend

## Configuration

Copy `frontend/.env.example` to `frontend/.env.local` and provide the Firebase
client configuration and Razorpay public key. Frontend Firebase configuration
is required at startup; payment functions do not accept a missing key.

Set the server-only keys as Firebase Functions secrets:

```powershell
firebase functions:secrets:set RAZORPAY_KEY_SECRET
firebase functions:secrets:set GEMINI_API_KEY
```

Set `RAZORPAY_KEY_ID` in the Functions environment (for local development,
use an ignored `backend/functions/.env.<project-id>` file). Do not put secret values
in the frontend environment or source control. The seed script uses Application
Default Credentials and requires `DEMO_PASSWORD`; it does not use a checked-in
service-account key.

## Deploy

```powershell
firebase deploy --only firestore:rules
cd backend/functions
npm install
firebase deploy --only functions
```

Every HTTP function requires a Firebase ID token and a database-backed role.
Appointment orders use the doctor's server-side fee, and confirmation verifies
the Razorpay order, captured payment, amount, and signature before atomically
locking the slot and creating the appointment.

## Firestore rules tests

The test script starts the Firestore emulator and runs the rules suite:

```powershell
cd backend/functions
npm install
npm run test:rules
```

## Seed demo records

Authenticate with Application Default Credentials, then set the demo password
in the shell before running the root seed script:

```powershell
gcloud auth application-default login
$env:DEMO_PASSWORD = "choose-a-local-demo-password"
cd ../..
node seed.js
```

Demo hospital and blood-bank records use the canonical `beds` and `stock`
schemas. New facilities created after admin role approval start with zero
inventory and `isVerified: false`.
