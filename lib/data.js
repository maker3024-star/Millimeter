/* =========================================================================
   데이터 계층 — Firebase Auth / Firestore 접근을 이 파일에 모았습니다.
   앱의 다른 파일은 이 파일의 함수만 사용합니다.
   ========================================================================= */

import { initializeApp, deleteApp } from "https://www.gstatic.com/firebasejs/10.14.1/firebase-app.js";
import {
  getAuth,
  onAuthStateChanged,
  signInWithEmailAndPassword,
  signOut,
  sendPasswordResetEmail,
  createUserWithEmailAndPassword,
} from "https://www.gstatic.com/firebasejs/10.14.1/firebase-auth.js";
import {
  getFirestore,
  collection,
  doc,
  getDoc,
  getDocs,
  setDoc,
  addDoc,
  updateDoc,
  deleteDoc,
  query,
  where,
  serverTimestamp,
  Timestamp,
} from "https://www.gstatic.com/firebasejs/10.14.1/firebase-firestore.js";

import { firebaseConfig, FIREBASE_CONFIGURED } from "../firebase-config.js";
import { dayKey, toDate, monthRange, splitWork } from "./calc.js";

let app = null;
let auth = null;
let db = null;

export const isConfigured = FIREBASE_CONFIGURED;

export function init() {
  if (!FIREBASE_CONFIGURED) return { ok: false };
  if (app) return { ok: true, app, auth, db };
  try {
    app = initializeApp(firebaseConfig);
    auth = getAuth(app);
    db = getFirestore(app);
    return { ok: true, app, auth, db };
  } catch (error) {
    console.error("[firebase] 초기화 실패", error);
    return { ok: false, error };
  }
}

export function authInstance() {
  return auth;
}

export function onAuth(callback) {
  const state = init();
  if (!state.ok) return () => {};
  return onAuthStateChanged(auth, callback);
}

/** Firebase 오류를 한국어 문구로 */
export function errorMessage(error) {
  const code = error?.code || "";
  const map = {
    "auth/invalid-email": "이메일 형식이 올바르지 않습니다.",
    "auth/user-disabled": "사용이 중지된 계정입니다. 관리자에게 문의하세요.",
    "auth/user-not-found": "등록된 계정을 찾을 수 없습니다. 관리자에게 계정 등록을 요청하세요.",
    "auth/wrong-password": "비밀번호가 맞지 않습니다.",
    "auth/invalid-credential": "이메일 또는 비밀번호가 맞지 않습니다.",
    "auth/invalid-login-credentials": "이메일 또는 비밀번호가 맞지 않습니다.",
    "auth/too-many-requests": "로그인 시도가 너무 많습니다. 잠시 후 다시 시도해 주세요.",
    "auth/network-request-failed": "네트워크 연결을 확인해 주세요.",
    "auth/email-already-in-use": "이미 가입된 이메일입니다.",
    "auth/weak-password": "비밀번호는 6자 이상이어야 합니다.",
    "auth/operation-not-allowed": "이메일/비밀번호 로그인이 Firebase 콘솔에서 활성화되어 있지 않습니다.",
    "auth/requires-recent-login": "보안을 위해 다시 로그인한 뒤 시도해 주세요.",
    "permission-denied": "권한이 없습니다. 관리자에게 문의하세요.",
    "unavailable": "서버에 연결할 수 없습니다. 네트워크를 확인해 주세요.",
    "failed-precondition": "Firestore 설정(인덱스)이 필요합니다. 관리자에게 문의하세요.",
    "not-found": "대상을 찾을 수 없습니다.",
    "resource-exhausted": "요청이 너무 많습니다. 잠시 후 다시 시도해 주세요.",
  };
  if (map[code]) return map[code];
  const raw = error?.message || "알 수 없는 오류가 발생했습니다.";
  return raw.replace(/^Firebase:\s*/, "").replace(/\s*\(.*\)\.?$/, "");
}

/* ---------------- 인증 ---------------- */

export async function login(email, password) {
  const state = init();
  if (!state.ok) throw new Error("Firebase 설정이 필요합니다.");
  return signInWithEmailAndPassword(auth, String(email).trim(), password);
}

export async function logout() {
  if (!auth) return;
  await signOut(auth);
}

export async function requestPasswordReset(email) {
  const state = init();
  if (!state.ok) throw new Error("Firebase 설정이 필요합니다.");
  await sendPasswordResetEmail(auth, String(email).trim());
}

/* ---------------- 사용자(팀원) ---------------- */

export function normalizeUser(id, raw = {}) {
  return {
    uid: id,
    name: raw.name || raw.displayName || raw.memberName || "(이름 없음)",
    email: raw.email || "",
    role: raw.role === "admin" ? "admin" : "member",
    dailyWage: Number(raw.dailyWage ?? raw.dailywage ?? raw.wage ?? 300000) || 300000,
    phone: raw.phone || "",
    emergencyContact: raw.emergencyContact || "",
    bankName: raw.bankName || "",
    accountHolder: raw.accountHolder || "",
    accountNumber: raw.accountNumber || "",
    notes: raw.notes || "",
    active: raw.active !== false,
    createdAt: raw.createdAt || null,
    updatedAt: raw.updatedAt || null,
  };
}

export async function getUserProfile(uid) {
  init();
  const snap = await getDoc(doc(db, "users", uid));
  return snap.exists() ? normalizeUser(snap.id, snap.data()) : null;
}

export async function listUsers() {
  init();
  const snap = await getDocs(collection(db, "users"));
  return snap.docs
    .map((d) => normalizeUser(d.id, d.data()))
    .filter((u) => u.active)
    .sort((a, b) => a.name.localeCompare(b.name, "ko"));
}

/** 로그인은 됐지만 users 문서가 없을 때 본인 문서 생성 (권한: member) */
export async function createOwnProfile(uid, { name, email }) {
  init();
  const payload = {
    name: name || email || "팀원",
    email: email || "",
    role: "member",
    dailyWage: 300000,
    active: true,
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  };
  await setDoc(doc(db, "users", uid), payload);
  return normalizeUser(uid, payload);
}

function memberPayload(payload) {
  return {
    name: String(payload.name || "").trim(),
    email: String(payload.email || "").trim(),
    role: payload.role === "admin" ? "admin" : "member",
    dailyWage: Number(payload.dailyWage ?? payload.dailywage) || 300000,
    phone: String(payload.phone || "").trim(),
    emergencyContact: String(payload.emergencyContact || "").trim(),
    bankName: String(payload.bankName || "").trim(),
    accountHolder: String(payload.accountHolder || "").trim(),
    accountNumber: String(payload.accountNumber || "").trim(),
    notes: String(payload.notes || "").trim(),
    active: payload.active !== false,
    updatedAt: serverTimestamp(),
  };
}

/** 관리자: 팀원 문서 저장 (uid 지정 시 수정) */
export async function saveMember(payload, uid) {
  init();
  if (!uid) throw new Error("팀원 문서 ID가 필요합니다. 로그인 계정을 먼저 만들어 주세요.");
  await updateDoc(doc(db, "users", uid), memberPayload(payload));
  return uid;
}

/** 본인이 수정할 수 있는 항목만 저장 (권한/일당은 관리자만 수정) */
export async function saveMyContact(uid, payload) {
  init();
  await updateDoc(doc(db, "users", uid), {
    phone: String(payload.phone || "").trim(),
    emergencyContact: String(payload.emergencyContact || "").trim(),
    bankName: String(payload.bankName || "").trim(),
    accountHolder: String(payload.accountHolder || "").trim(),
    accountNumber: String(payload.accountNumber || "").trim(),
    updatedAt: serverTimestamp(),
  });
}

export async function deleteMember(uid) {
  init();
  await deleteDoc(doc(db, "users", uid));
}

/**
 * 관리자: 로그인 계정(이메일/비밀번호) + users 문서를 한 번에 생성합니다.
 * 보조 Firebase 앱(Secondary)을 사용해 관리자 로그인이 풀리지 않도록 합니다.
 */
export async function createMemberAccount({ email, password, profile }) {
  init();
  const secondaryApp = initializeApp(firebaseConfig, `Secondary-${Date.now()}`);
  try {
    const secondaryAuth = getAuth(secondaryApp);
    const credential = await createUserWithEmailAndPassword(secondaryAuth, String(email).trim(), password);
    const uid = credential.user.uid;
    await signOut(secondaryAuth);
    await setDoc(doc(db, "users", uid), {
      ...memberPayload(profile),
      createdAt: serverTimestamp(),
    });
    return uid;
  } finally {
    try {
      await deleteApp(secondaryApp);
    } catch (e) {
      /* noop */
    }
  }
}

/** 관리자: 로그인 계정 없이 명단 문서만 추가 (초기 명단 붙여넣기용) */
export async function createMemberDoc(profile) {
  init();
  const ref = doc(collection(db, "users"));
  await setDoc(ref, { ...memberPayload(profile), createdAt: serverTimestamp() });
  return ref.id;
}

/* ---------------- 현장 ---------------- */

export function normalizeSite(id, raw = {}) {
  return {
    id,
    name: raw.name || raw.siteName || "(이름 없음)",
    address: raw.address || "",
    lat: raw.lat != null ? Number(raw.lat) : raw.latitude != null ? Number(raw.latitude) : null,
    lng: raw.lng != null ? Number(raw.lng) : raw.longitude != null ? Number(raw.longitude) : null,
    radius: Number(raw.radius ?? raw.radiusMeters ?? 200) || 200,
    startDate: raw.startDate || "",
    endDate: raw.endDate || "",
    notes: raw.notes || "",
    memberUids: Array.isArray(raw.memberUids) ? raw.memberUids : [],
    active: raw.active !== false,
    createdAt: raw.createdAt || null,
    updatedAt: raw.updatedAt || null,
  };
}

export async function listSites() {
  init();
  const snap = await getDocs(collection(db, "sites"));
  return snap.docs
    .map((d) => normalizeSite(d.id, d.data()))
    .sort((a, b) => Number(b.active) - Number(a.active) || a.name.localeCompare(b.name, "ko"));
}

export async function saveSite(site, id) {
  init();
  const payload = {
    name: String(site.name || "").trim(),
    address: String(site.address || "").trim(),
    lat: site.lat == null || site.lat === "" ? null : Number(site.lat),
    lng: site.lng == null || site.lng === "" ? null : Number(site.lng),
    radius: Number(site.radius) || 200,
    startDate: site.startDate || "",
    endDate: site.endDate || "",
    notes: String(site.notes || "").trim(),
    memberUids: Array.isArray(site.memberUids) ? site.memberUids : [],
    active: site.active !== false,
    updatedAt: serverTimestamp(),
  };
  if (id) {
    await updateDoc(doc(db, "sites", id), payload);
    return id;
  }
  const ref = doc(collection(db, "sites"));
  await setDoc(ref, { ...payload, createdAt: serverTimestamp() });
  return ref.id;
}

export async function deleteSite(id) {
  init();
  await deleteDoc(doc(db, "sites", id));
}

/* ---------------- 출퇴근 기록 ---------------- */

function firstDefined(raw, keys) {
  for (const key of keys) {
    if (raw[key] !== undefined && raw[key] !== null) return raw[key];
  }
  return null;
}

function coordsOf(raw, prefix, fallbackRaw) {
  const lat = raw[`${prefix}Lat`] ?? (prefix === "checkIn" ? raw.lat : raw.endLat);
  const lng = raw[`${prefix}Lng`] ?? (prefix === "checkIn" ? raw.lng : raw.endLng);
  const distance = raw[`${prefix}Distance`] ?? raw[`${prefix}DistanceM`];
  const obj =
    fallbackRaw && typeof fallbackRaw === "object" && typeof fallbackRaw.toDate !== "function"
      ? fallbackRaw
      : null;
  const finalLat = lat ?? obj?.lat ?? null;
  const finalLng = lng ?? obj?.lng ?? null;
  return {
    lat: finalLat == null || finalLat === "" ? null : Number(finalLat),
    lng: finalLng == null || finalLng === "" ? null : Number(finalLng),
    distance: distance == null ? null : Number(distance),
  };
}

/**
 * 기존 attendance 컬렉션의 다양한 형태를 흡수해 표준 형태로 변환합니다.
 * (이전에 쓰던 문서를 지우거나 덮어쓰지 않고 그대로 읽기 위한 장치)
 */
export function normalizeRecord(id, raw = {}) {
  const checkInRaw = firstDefined(raw, ["checkInAt", "startAt", "start", "checkIn", "inAt", "clockIn"]);
  const checkOutRaw = firstDefined(raw, ["checkOutAt", "endAt", "end", "checkOut", "outAt", "clockOut"]);
  const checkIn = toDate(checkInRaw);
  const checkOut = toDate(checkOutRaw);
  const date = raw.date || (checkIn ? dayKey(checkIn) : "");
  const movesRaw = Array.isArray(raw.moves) ? raw.moves : Array.isArray(raw.route) ? raw.route : [];
  const split = checkIn && checkOut ? splitWork(checkIn, checkOut) : { gongsu: 0 };
  const gongsuValue = Number(raw.gongsu ?? raw.workUnits ?? raw.unit ?? split.gongsu);
  return {
    id,
    uid: raw.uid || raw.userId || raw.memberUid || raw.user || "",
    memberName: raw.memberName || raw.name || raw.userName || "",
    memberEmail: raw.memberEmail || raw.email || "",
    date,
    siteId: raw.siteId || "",
    siteName: raw.siteName || (typeof raw.site === "string" ? raw.site : ""),
    checkIn,
    checkOut,
    checkInCoords: coordsOf(raw, "checkIn", checkInRaw),
    checkOutCoords: coordsOf(raw, "checkOut", checkOutRaw),
    moves: movesRaw
      .map((m, index) => ({
        label: m.label || m.name || `경유지 ${index + 1}`,
        at: toDate(m.at || m.time || m.timestamp),
        lat: m.lat != null ? Number(m.lat) : null,
        lng: m.lng != null ? Number(m.lng) : null,
        note: m.note || "",
        distance: m.distance != null ? Number(m.distance) : null,
      }))
      .filter((m) => m.at),
    gongsu: Number.isFinite(gongsuValue) ? Math.round(gongsuValue * 1000) / 1000 : 0,
    memo: raw.memo || raw.note || "",
    editLog: Array.isArray(raw.editLog) ? raw.editLog : [],
    updatedAt: raw.updatedAt || null,
    raw,
  };
}

function mapDocs(snap) {
  return snap.docs.map((d) => normalizeRecord(d.id, d.data()));
}

function sortRecords(records) {
  return records.sort((a, b) => {
    const at = a.checkIn ? a.checkIn.getTime() : 0;
    const bt = b.checkIn ? b.checkIn.getTime() : 0;
    return bt - at;
  });
}

/** 본인 기록 (모든 기간) — 규칙상 본인 문서만 읽을 수 있어 uid 조건 필수 */
export async function listMyRecords(uid) {
  init();
  if (!uid) return [];
  const snap = await getDocs(query(collection(db, "attendance"), where("uid", "==", uid)));
  return sortRecords(mapDocs(snap));
}

/** 관리자: 해당 월 전체 기록 */
export async function listMonthRecords(monthKey) {
  init();
  const { start, end } = monthRange(monthKey);
  const collectionRef = collection(db, "attendance");
  try {
    const snap = await getDocs(
      query(collectionRef, where("date", ">=", start), where("date", "<", end))
    );
    return sortRecords(mapDocs(snap)).filter((r) => (r.date || "").startsWith(monthKey) || r.checkIn);
  } catch (error) {
    console.warn("[attendance] 월 조건 조회 실패 — 전체 조회로 대체", error);
    const snap = await getDocs(collectionRef);
    return sortRecords(mapDocs(snap).filter((r) => (r.date || "").startsWith(monthKey)));
  }
}

/** 관리자: 전체 기록 (모든 기간) */
export async function listAllRecords() {
  init();
  const snap = await getDocs(collection(db, "attendance"));
  return sortRecords(mapDocs(snap));
}

export async function getRecord(id) {
  init();
  const snap = await getDoc(doc(db, "attendance", id));
  return snap.exists() ? normalizeRecord(snap.id, snap.data()) : null;
}

export async function createCheckIn({ uid, memberName, memberEmail, site, coords, distance, memo = "" }) {
  init();
  const now = new Date();
  const payload = {
    uid,
    memberName,
    memberEmail,
    date: dayKey(now),
    siteId: site.id,
    siteName: site.name,
    checkInAt: Timestamp.fromDate(now),
    checkInLat: coords.lat,
    checkInLng: coords.lng,
    checkInDistance: Math.round(distance),
    checkOutAt: null,
    moves: [],
    gongsu: 0,
    memo,
    editLog: [],
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  };
  const ref = await addDoc(collection(db, "attendance"), payload);
  return ref.id;
}

export async function checkOutRecord(record, { coords, distance }) {
  init();
  const now = new Date();
  const split = splitWork(record.checkIn, now);
  const editLog = [
    ...(record.editLog || []),
    { at: new Date().toISOString(), action: "checkout", by: "self" },
  ];
  await updateDoc(doc(db, "attendance", record.id), {
    checkOutAt: Timestamp.fromDate(now),
    checkOutLat: coords.lat,
    checkOutLng: coords.lng,
    checkOutDistance: Math.round(distance),
    gongsu: split.gongsu,
    editLog,
    updatedAt: serverTimestamp(),
  });
}

export async function addMoveToRecord(record, { label, coords, distance, note = "" }) {
  init();
  const now = new Date();
  const moves = [
    ...(record.moves || []),
    {
      label,
      at: Timestamp.fromDate(now),
      lat: coords.lat,
      lng: coords.lng,
      distance: Math.round(distance),
      note,
    },
  ];
  await updateDoc(doc(db, "attendance", record.id), {
    moves,
    updatedAt: serverTimestamp(),
  });
}

/**
 * 관리자: 출퇴근 기록 수정 (시작/종료 시각, 현장, 메모) + 수정 로그
 */
export async function updateRecord(record, patch, editor = "") {
  init();
  const checkIn = patch.checkIn || record.checkIn || null;
  const checkOut = patch.checkOut === undefined ? record.checkOut : patch.checkOut;
  const split = checkIn && checkOut ? splitWork(checkIn, checkOut) : { gongsu: 0 };
  const log = [
    ...(record.editLog || []),
    {
      at: new Date().toISOString(),
      action: "edit",
      by: editor,
      before: {
        checkInAt: record.checkIn ? record.checkIn.toISOString() : null,
        checkOutAt: record.checkOut ? record.checkOut.toISOString() : null,
        siteName: record.siteName,
        memo: record.memo,
      },
      after: {
        checkInAt: checkIn ? checkIn.toISOString() : null,
        checkOutAt: checkOut ? checkOut.toISOString() : null,
        siteName: patch.siteName ?? record.siteName,
        memo: patch.memo ?? record.memo,
      },
    },
  ];
  await updateDoc(doc(db, "attendance", record.id), {
    checkInAt: checkIn ? Timestamp.fromDate(checkIn) : null,
    checkOutAt: checkOut ? Timestamp.fromDate(checkOut) : null,
    date: patch.date || (checkIn ? dayKey(checkIn) : record.date),
    siteId: patch.siteId ?? record.siteId,
    siteName: patch.siteName ?? record.siteName,
    memo: patch.memo ?? record.memo,
    gongsu: split.gongsu,
    editLog: log,
    updatedAt: serverTimestamp(),
  });
}

export async function deleteRecord(id) {
  init();
  await deleteDoc(doc(db, "attendance", id));
}

/** 관리자: 누락된 기록을 직접 추가 */
export async function createManualRecord({ uid, memberName, memberEmail, checkIn, checkOut, site, memo, editor }) {
  init();
  const split = checkIn && checkOut ? splitWork(checkIn, checkOut) : { gongsu: 0 };
  const payload = {
    uid,
    memberName,
    memberEmail: memberEmail || "",
    date: checkIn ? dayKey(checkIn) : dayKey(new Date()),
    siteId: site?.id || "",
    siteName: site?.name || "",
    checkInAt: checkIn ? Timestamp.fromDate(checkIn) : null,
    checkInLat: null,
    checkInLng: null,
    checkInDistance: null,
    checkOutAt: checkOut ? Timestamp.fromDate(checkOut) : null,
    checkOutLat: null,
    checkOutLng: null,
    checkOutDistance: null,
    moves: [],
    gongsu: split.gongsu,
    memo: memo || "",
    editLog: [{ at: new Date().toISOString(), action: "create", by: editor || "admin" }],
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  };
  const ref = await addDoc(collection(db, "attendance"), payload);
  return ref.id;
}
