/* ============================================================
   Firebase wiring — Auth + Firestore, loaded as a native ES module
   straight from Google's CDN. No npm, no bundler, no build step:
   this file (and app.js, which imports it) is served exactly as
   written, from any static host.

   Auto-connects to the local Firebase Emulator Suite when the page
   is served from localhost/127.0.0.1, so `firebase emulators:start`
   + a static server gives you a fully working offline dev/test loop
   without touching a real project.
   ============================================================ */
import { initializeApp } from "https://www.gstatic.com/firebasejs/11.6.1/firebase-app.js";
import {
  getAuth, connectAuthEmulator, onAuthStateChanged,
  createUserWithEmailAndPassword, signInWithEmailAndPassword, updateProfile,
  signOut, sendPasswordResetEmail
} from "https://www.gstatic.com/firebasejs/11.6.1/firebase-auth.js";
import {
  initializeFirestore, connectFirestoreEmulator, persistentLocalCache, persistentMultipleTabManager,
  doc, setDoc, updateDoc, deleteField, getDoc,
  collection, addDoc, onSnapshot, query, orderBy, limit, serverTimestamp, arrayUnion
} from "https://www.gstatic.com/firebasejs/11.6.1/firebase-firestore.js";
import { firebaseConfig } from "./firebase-config.js";

const isLocalDev = ["localhost", "127.0.0.1"].includes(location.hostname);

const app = initializeApp(firebaseConfig);
const auth = getAuth(app);
const db = initializeFirestore(app, {
  localCache: persistentLocalCache({ tabManager: persistentMultipleTabManager() })
});

if (isLocalDev) {
  connectAuthEmulator(auth, "http://127.0.0.1:9099", { disableWarnings: true });
  connectFirestoreEmulator(db, "127.0.0.1", 8080);
}

/* ---------------- auth ---------------- */
export function onAuth(cb) { return onAuthStateChanged(auth, cb); }
export function currentUser() { return auth.currentUser; }

export async function signUp(email, password, displayName) {
  const cred = await createUserWithEmailAndPassword(auth, email, password);
  await updateProfile(cred.user, { displayName });
  return cred.user;
}
export function signIn(email, password) {
  return signInWithEmailAndPassword(auth, email, password);
}
export function signOutUser() { return signOut(auth); }
export function resetPassword(email) { return sendPasswordResetEmail(auth, email); }

/* ---------------- engagements ---------------- */
export function watchEngagements(cb) {
  const q = query(collection(db, "engagements"), orderBy("updatedAt", "desc"));
  return onSnapshot(q, snap => {
    cb(snap.docs.map(d => ({ id: d.id, ...d.data() })));
  }, err => { console.error("watchEngagements", err); cb([], err); });
}

export async function createEngagement(fields) {
  const user = currentUser();
  const ref = doc(collection(db, "engagements"));
  await setDoc(ref, Object.assign({}, fields, {
    createdBy: user ? user.uid : null,
    createdByName: user ? user.displayName : null,
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp()
  }));
  return ref.id;
}

export function updateEngagementFields(engagementId, patch) {
  const ref = doc(db, "engagements", engagementId);
  return setDoc(ref, Object.assign({}, patch, { updatedAt: serverTimestamp() }), { merge: true });
}

export function watchEngagement(engagementId, cb) {
  return onSnapshot(doc(db, "engagements", engagementId), snap => {
    cb(snap.exists() ? { id: snap.id, ...snap.data() } : null);
  }, err => console.error("watchEngagement", err));
}

/* ---------------- per-checklist synced state ----------------
   One document per checklist key inside an engagement, e.g.
   engagements/{id}/checklistState/planning. Holds item states,
   hidden rows, and any custom sections/columns/items added for
   that engagement. */
function checklistRef(engagementId, checklistKey) {
  return doc(db, "engagements", engagementId, "checklistState", checklistKey);
}

export function watchChecklistState(engagementId, checklistKey, cb) {
  return onSnapshot(checklistRef(engagementId, checklistKey), snap => {
    cb(snap.exists() ? snap.data() : emptyChecklistState());
  }, err => console.error("watchChecklistState", checklistKey, err));
}

export function emptyChecklistState() {
  return { items: {}, hidden: {}, customItems: {}, customSections: [], customColumns: [] };
}

function patchChecklist(engagementId, checklistKey, partial) {
  return setDoc(checklistRef(engagementId, checklistKey), partial, { merge: true });
}

export function setItemField(engagementId, checklistKey, itemId, patch) {
  const user = currentUser();
  const full = Object.assign({}, patch, {
    updatedBy: user ? user.uid : null,
    updatedByName: user ? user.displayName : null,
    updatedAt: serverTimestamp()
  });
  return patchChecklist(engagementId, checklistKey, { items: { [itemId]: full } });
}

export function hideItem(engagementId, checklistKey, itemId) {
  return patchChecklist(engagementId, checklistKey, { hidden: { [itemId]: true } });
}

export async function clearHidden(engagementId, checklistKey) {
  const ref = checklistRef(engagementId, checklistKey);
  const snap = await getDoc(ref);
  const data = snap.exists() ? snap.data() : emptyChecklistState();
  return setDoc(ref, Object.assign({}, data, { hidden: {} }));
}

// Full overwrite (not merge) — used by "reset this engagement" to actually
// clear every field rather than leave stale items behind.
export function resetChecklist(engagementId, checklistKey) {
  return setDoc(checklistRef(engagementId, checklistKey), emptyChecklistState());
}

export function addCustomSection(engagementId, checklistKey, section) {
  return patchChecklist(engagementId, checklistKey, { customSections: arrayUnion(section) });
}
export function addCustomColumn(engagementId, checklistKey, column) {
  return patchChecklist(engagementId, checklistKey, { customColumns: arrayUnion(column) });
}
export function addCustomItem(engagementId, checklistKey, sectionKey, item) {
  return patchChecklist(engagementId, checklistKey, { customItems: { [sectionKey]: arrayUnion(item) } });
}
export function renameCustomSection(engagementId, checklistKey, sectionKey, label) {
  return getDoc(checklistRef(engagementId, checklistKey)).then(snap => {
    const data = snap.exists() ? snap.data() : emptyChecklistState();
    const list = (data.customSections || []).map(s => s.key === sectionKey ? Object.assign({}, s, { label }) : s);
    return setDoc(checklistRef(engagementId, checklistKey), { customSections: list }, { merge: true });
  });
}

// Used by JSON progress import: writes many items to one checklist in a single
// document write instead of one round-trip per item.
export function bulkPatchChecklist(engagementId, checklistKey, partialDoc) {
  return patchChecklist(engagementId, checklistKey, partialDoc);
}

export function setCustomColumnValue(engagementId, checklistKey, itemId, colKey, value) {
  const user = currentUser();
  return patchChecklist(engagementId, checklistKey, {
    items: { [itemId]: {
      custom: { [colKey]: value },
      updatedBy: user ? user.uid : null,
      updatedByName: user ? user.displayName : null,
      updatedAt: serverTimestamp()
    } }
  });
}

export function bulkSetStatus(engagementId, checklistKey, itemIds, status) {
  const user = currentUser();
  const items = {};
  itemIds.forEach(id => {
    items[id] = { status, updatedBy: user ? user.uid : null, updatedByName: user ? user.displayName : null, updatedAt: serverTimestamp() };
  });
  return patchChecklist(engagementId, checklistKey, { items });
}

/* ---------------- activity feed ---------------- */
export function logActivity(engagementId, entry) {
  const user = currentUser();
  return addDoc(collection(db, "engagements", engagementId, "activity"), Object.assign({}, entry, {
    byUid: user ? user.uid : null,
    byName: (user && user.displayName) || (user && user.email) || "Someone",
    at: serverTimestamp()
  })).catch(err => console.error("logActivity", err));
}

export function watchActivity(engagementId, cb, max = 25) {
  const q = query(collection(db, "engagements", engagementId, "activity"), orderBy("at", "desc"), limit(max));
  return onSnapshot(q, snap => cb(snap.docs.map(d => ({ id: d.id, ...d.data() }))), err => console.error("watchActivity", err));
}

export { deleteField };
export const IS_LOCAL_DEV = isLocalDev;
