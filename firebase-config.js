/* ============================================================
   Firebase project configuration — FILL THIS IN.

   Firebase Console → your project → ⚙ Project settings → General
   → "Your apps" → Web app → SDK setup and configuration → Config.

   This object is not a secret. Firebase web API keys only identify
   which project a request belongs to — they don't grant access by
   themselves. Actual access control lives in firestore.rules (who can
   read/write) and Firebase Authentication (who can sign in). See the
   README for full setup steps, including the one line you must edit
   in firestore.rules before this is safe to put on the public internet.
   ============================================================ */
export const firebaseConfig = {
  apiKey: "YOUR_API_KEY",
  authDomain: "YOUR_PROJECT_ID.firebaseapp.com",
  projectId: "YOUR_PROJECT_ID",
  storageBucket: "YOUR_PROJECT_ID.appspot.com",
  messagingSenderId: "YOUR_SENDER_ID",
  appId: "YOUR_APP_ID"
};
