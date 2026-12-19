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
  updateProfile,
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
  onSnapshot,
} from "https://www.gstatic.com/firebasejs/10.14.1/firebase-firestore.js";

import { firebaseConfig, FIREBASE_CONFIGURED } from "../firebase-config.js";
import { dayKey, toDate, monthRange, splitWork, snapGongsu, isLeaderWorkRecord, LEADER_ALLOWANCE } from "./calc.js";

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
    "auth/unauthorized-domain": "승인되지 않은 사이트 주소입니다. Firebase 콘솔 > Authentication > Settings > 승인된 도메인에 사이트 주소를 추가해 주세요.",
    "permission-denied": "권한이 없습니다. 관리자에게 문의하세요.",
    "unavailable": "서버에 연결할 수 없습니다. 네트워크를 확인해 주세요.",
    "failed-precondition": "Firestore 설정(인덱스)이 필요합니다. 관리자에게 문의하세요.",
    "not-found": "대상을 찾을 수 없습니다.",
    "resource-exhausted": "요청이 너무 많습니다. 잠시 후 다시 시도해 주세요.",
  };
  if (map[code]) return map[code];
  if (code.startsWith("auth/requests-from-referer")) {
    return "이 사이트 주소가 Firebase 승인된 도메인에 없습니다. 관리자에게 도메인 추가를 요청해 주세요.";
  }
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

/** 계정 상태 — 문서의 status 값을 읽되, 예전 문서(status 없음)도 안전하게 해석합니다. */
export const USER_STATUSES = ["pending", "approved", "rejected", "inactive"];

export const STATUS_LABEL = {
  pending: "승인 대기",
  approved: "팀원",
  rejected: "가입 거절",
  inactive: "비활성",
};

export function normalizeStatus(raw = {}) {
  if (raw.role === "admin") return "approved";
  const value = String(raw.status || "").toLowerCase();
  if (value === "pending" || value === "waiting" || value === "requested") return "pending";
  if (value === "rejected" || value === "denied") return "rejected";
  if (value === "inactive" || value === "disabled" || value === "blocked") return "inactive";
  if (value === "approved" || value === "member" || value === "active") return "approved";
  // status 필드가 없는 기존 문서: active 값으로 판단
  return raw.active === false ? "inactive" : "approved";
}

/**
 * 생년월일 표기를 한 가지로 맞춥니다 — '1981-03-09', '1981.3.9', '1981년 3월 9일',
 * '19810309' 를 모두 'YYYY-MM-DD' 로 바꾸고, 알아볼 수 없으면 빈 값으로 둡니다.
 */
export function normalizeBirthDate(value) {
  const text = String(value ?? "").trim();
  if (!text) return "";
  const digits = text.replace(/[^0-9]/g, "");
  if (digits.length === 8) {
    return toBirthDate(digits.slice(0, 4), digits.slice(4, 6), digits.slice(6, 8));
  }
  const match = text.match(/^(\d{4})\D+(\d{1,2})\D+(\d{1,2})\D*$/);
  if (match) return toBirthDate(match[1], match[2], match[3]);
  return "";
}

function toBirthDate(year, month, day) {
  const m = Number(month);
  const d = Number(day);
  if (!(m >= 1 && m <= 12) || !(d >= 1 && d <= 31)) return "";
  return `${year}-${String(m).padStart(2, "0")}-${String(d).padStart(2, "0")}`;
}

export function normalizeUser(id, raw = {}) {
  return {
    uid: id,
    name: raw.name || raw.displayName || raw.memberName || "(이름 없음)",
    email: raw.email || "",
    role: raw.role === "admin" ? "admin" : "member",
    status: normalizeStatus(raw),
    statusNote: raw.statusNote || "",
    updatedBy: raw.updatedBy || "",
    dailyWage: Number(raw.dailyWage ?? raw.dailywage ?? raw.wage ?? 300000) || 300000,
    phone: raw.phone || "",
    birthDate: normalizeBirthDate(raw.birthDate || raw.birthdate || ""),
    region: raw.region || raw.area || "",
    /* 예전 문서 호환: 비상연락처는 이제 화면에서 쓰지 않지만 값이 있으면 읽어만 둡니다. */
    emergencyContact: raw.emergencyContact || "",
    bankName: raw.bankName || "",
    accountHolder: raw.accountHolder || "",
    accountNumber: raw.accountNumber || "",
    notes: raw.notes || "",
    /* 구직중 상태 — 팀원 관리 카드에서 관리자가 바로 켜고 끕니다(기본값 false). */
    jobSeeking: raw.jobSeeking === true,
    active: raw.active !== false,
    /* 내가 팀장으로 있는 현장 id 목록 — 현장 관리에서 관리자가 맞춰 두며,
       출퇴근 기록 목록 조회 보안 규칙(attendance list)에 쓰입니다. */
    leaderSiteIds: Array.isArray(raw.leaderSiteIds) ? raw.leaderSiteIds.filter(Boolean) : [],
    createdAt: raw.createdAt || null,
    updatedAt: raw.updatedAt || null,
  };
}

export async function getUserProfile(uid) {
  init();
  const snap = await getDoc(doc(db, "users", uid));
  return snap.exists() ? normalizeUser(snap.id, snap.data()) : null;
}

/** 관리자: 전체 계정(대기·거절·비활성 포함). 앱에서 승인 대기 목록을 나눠 씁니다. */
export async function listUsers() {
  init();
  const snap = await getDocs(collection(db, "users"));
  return snap.docs
    .map((d) => normalizeUser(d.id, d.data()))
    .sort((a, b) => a.name.localeCompare(b.name, "ko"));
}

/** 본인 계정 문서의 실시간 구독 (승인되면 대기 화면이 자동으로 열립니다) */
export function watchProfile(uid, callback) {
  init();
  if (!uid || !db) return () => {};
  return onSnapshot(
    doc(db, "users", uid),
    (snap) => callback(snap.exists() ? normalizeUser(snap.id, snap.data()) : null),
    (error) => console.warn("[profile] 상태 구독 실패", error)
  );
}

/**
 * 로그인은 됐지만 users 문서가 없을 때 본인이 ‘승인 대기’ 문서를 만듭니다.
 * (일당·권한은 넣지 않습니다 — 관리자가 승인할 때 지정합니다. 보안 규칙도 이를 강제합니다.)
 */
export async function createPendingProfile(uid, { name, email, phone = "" }) {
  init();
  const payload = {
    name: String(name || "").trim() || String(email || "").trim() || "가입 신청자",
    email: String(email || "").trim(),
    phone: String(phone || "").trim(),
    role: "member",
    status: "pending",
    active: false,
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  };
  await setDoc(doc(db, "users", uid), payload);
  return normalizeUser(uid, { ...payload, createdAt: new Date(), updatedAt: new Date() });
}

/** 회원가입: 로그인 계정 생성 → 이름 설정 → 승인 대기 문서 생성 */
export async function signUp({ email, password, name, phone = "" }) {
  const state = init();
  if (!state.ok) throw new Error("Firebase 설정이 필요합니다.");
  const trimmedEmail = String(email || "").trim();
  const credential = await createUserWithEmailAndPassword(auth, trimmedEmail, password);
  const displayName = String(name || "").trim();
  try {
    await updateProfile(credential.user, { displayName });
  } catch (error) {
    // 이름은 문서에도 저장하므로 실패해도 가입은 계속합니다.
    console.warn("[auth] displayName 설정 실패", error);
  }
  const profile = await createPendingProfile(credential.user.uid, {
    name: displayName,
    email: trimmedEmail,
    phone,
  });
  return { user: credential.user, profile };
}

/**
 * 관리자: 계정 상태 변경 (승인 / 승인 대기로 되돌리기 / 비활성 / 거절).
 * 승인할 때만 일당을 지정합니다. role 은 건드리지 않아 관리자 계정이 잠기지 않습니다.
 */
export async function setUserStatus(uid, { status, dailyWage, note, editor = "" } = {}) {
  init();
  if (!USER_STATUSES.includes(status)) throw new Error("알 수 없는 상태입니다.");
  if (!uid) throw new Error("계정 ID가 필요합니다.");
  const payload = {
    status,
    active: status === "approved",
    statusUpdatedAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
    updatedBy: String(editor || "").trim(),
  };
  if (status === "approved") {
    const wage = Number(String(dailyWage ?? "").replace(/[,\s원]/g, ""));
    payload.dailyWage = Number.isFinite(wage) && wage > 0 ? Math.round(wage) : 300000;
    payload.statusNote = "";
    payload.approvedAt = serverTimestamp();
  } else if (note !== undefined) {
    payload.statusNote = String(note || "").trim();
  }
  await updateDoc(doc(db, "users", uid), payload);
  return { uid, status };
}

function memberPayload(payload) {
  const role = payload.role === "admin" ? "admin" : "member";
  // 상태와 active 는 항상 같이 움직입니다 (active 는 보안 규칙 호환용).
  let status = USER_STATUSES.includes(payload.status)
    ? payload.status
    : payload.active === false
      ? "inactive"
      : "approved";
  if (role === "admin") status = "approved";
  return {
    name: String(payload.name || "").trim(),
    email: String(payload.email || "").trim(),
    role,
    status,
    dailyWage: Number(payload.dailyWage ?? payload.dailywage) || 300000,
    phone: String(payload.phone || "").trim(),
    birthDate: normalizeBirthDate(payload.birthDate),
    region: String(payload.region || "").trim(),
    bankName: String(payload.bankName || "").trim(),
    accountHolder: String(payload.accountHolder || "").trim(),
    accountNumber: String(payload.accountNumber || "").trim(),
    notes: String(payload.notes || "").trim(),
    jobSeeking: payload.jobSeeking === true,
    active: status === "approved",
    updatedAt: serverTimestamp(),
    updatedBy: String(payload.updatedBy || "").trim(),
  };
}

/** 관리자: 팀원 문서 저장 (uid 지정 시 수정) */
export async function saveMember(payload, uid) {
  init();
  if (!uid) throw new Error("팀원 문서 ID가 필요합니다. 로그인 계정을 먼저 만들어 주세요.");
  await updateDoc(doc(db, "users", uid), memberPayload(payload));
  return uid;
}

/**
 * 본인이 수정할 수 있는 항목만 저장 (권한/일당은 관리자만 수정).
 * 저장한 값을 돌려주므로, 화면은 이 값으로 팀원 목록까지 바로 맞출 수 있습니다.
 */
export async function saveMyProfile(uid, payload) {
  init();
  const patch = {
    phone: String(payload.phone || "").trim(),
    birthDate: normalizeBirthDate(payload.birthDate),
    region: String(payload.region || "").trim(),
    bankName: String(payload.bankName || "").trim(),
    accountHolder: String(payload.accountHolder || "").trim(),
    accountNumber: String(payload.accountNumber || "").trim(),
  };
  await updateDoc(doc(db, "users", uid), { ...patch, updatedAt: serverTimestamp() });
  return patch;
}

/** 예전 이름(saveMyContact) 호환 */
export const saveMyContact = saveMyProfile;

export async function deleteMember(uid) {
  init();
  await deleteDoc(doc(db, "users", uid));
}

/** 관리자: 팀원 카드의 ‘구직중’ 상태만 바로 켜고 끕니다 (users 문서 jobSeeking 필드). */
export async function setMemberJobSeeking(uid, jobSeeking) {
  init();
  if (!uid) throw new Error("팀원 ID가 필요합니다.");
  const value = jobSeeking === true;
  await updateDoc(doc(db, "users", uid), { jobSeeking: value, updatedAt: serverTimestamp() });
  return value;
}

/**
 * 관리자: 현장 문서의 leaderUid 를 기준으로 각 계정 문서의 leaderSiteIds 를 맞춥니다.
 * (목록 조회 보안 규칙이 users/{uid}.leaderSiteIds 를 읽습니다. 팀장이 바뀐 현장도 여기서 정리됩니다.)
 * @returns {Promise<number>} 실제로 바뀐 계정 수
 */
export async function repairLeaderSiteIds(sites = []) {
  init();
  const users = await listUsers();
  const wanted = new Map();
  for (const site of Array.isArray(sites) ? sites : []) {
    if (!site || !site.id || !site.leaderUid) continue;
    if (!wanted.has(site.leaderUid)) wanted.set(site.leaderUid, []);
    wanted.get(site.leaderUid).push(site.id);
  }
  let changed = 0;
  for (const user of users) {
    const want = [...new Set(wanted.get(user.uid) || [])].sort();
    const have = [...new Set(Array.isArray(user.leaderSiteIds) ? user.leaderSiteIds : [])].sort();
    if (JSON.stringify(want) === JSON.stringify(have)) continue;
    await updateDoc(doc(db, "users", user.uid), { leaderSiteIds: want });
    changed += 1;
  }
  return changed;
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
    /* 현장을 올린 사람 = 팀장 (예전 문서에는 없을 수 있음) */
    leaderUid: raw.leaderUid || raw.createdByUid || "",
    leaderName: raw.leaderName || raw.createdByName || "",
    /* 모집중 상태 — 현장 관리 카드에서 관리자가 바로 켜고 끕니다(기본값 false). */
    recruiting: raw.recruiting === true,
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
    leaderUid: String(site.leaderUid || "").trim(),
    leaderName: String(site.leaderName || "").trim(),
    recruiting: site.recruiting === true,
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

/** 관리자: 현장 카드의 ‘모집중’ 상태만 바로 켜고 끕니다 (sites 문서 recruiting 필드). */
export async function setSiteRecruiting(id, recruiting) {
  init();
  if (!id) throw new Error("현장 ID가 필요합니다.");
  const value = recruiting === true;
  await updateDoc(doc(db, "sites", id), { recruiting: value, updatedAt: serverTimestamp() });
  return value;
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
  /*
   * 공수 계산식이 바뀌어도 예전 기록이 새 기준으로 보이게, 출·퇴근 시각이 둘 다 있으면
   * 저장된 gongsu 대신 지금 계산식을 씁니다. (저장된 값은 시각이 없을 때만 사용)
   */
  const gongsuValue = checkIn && checkOut ? split.gongsu : Number(raw.gongsu ?? raw.workUnits ?? raw.unit ?? split.gongsu);
  /* 조퇴 표시 — 새 기록은 earlyLeave, 예전/외부 기록은 leaveType 으로도 읽습니다. */
  const earlyLeave = raw.earlyLeave === true || raw.leaveType === "early" || raw.status === "early";
  /* 거리 외 퇴근 — 18:00 이후 현장 반경 밖에서 누른 퇴근(checkOut.offSite). 공수·정산 계산은 그대로입니다. */
  const offSite = raw.offSite === true || raw.checkOutOffSite === true;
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
    gongsu: Number.isFinite(gongsuValue) ? snapGongsu(gongsuValue) : 0,
    earlyLeave,
    offSite,
    earlyLeaveReason: raw.earlyLeaveReason || raw.leaveReason || "",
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

/** 현장 팀장: 자신이 팀장인 현장의 전체 기록 (모든 기간) — siteId in 조건 필수(보안 규칙) */
export async function listLeaderRecords(siteIds = []) {
  init();
  const ids = [...new Set((siteIds || []).filter(Boolean))];
  if (!ids.length) return [];
  const collectionRef = collection(db, "attendance");
  const records = [];
  /* Firestore in 쿼리는 한 번에 10개까지 */
  for (let i = 0; i < ids.length; i += 10) {
    const chunk = ids.slice(i, i + 10);
    const snap = await getDocs(query(collectionRef, where("siteId", "in", chunk)));
    records.push(...mapDocs(snap));
  }
  return sortRecords(records);
}

/**
 * 정산용 — 기록마다 반장(현장 팀장) 수당 대상 여부를 붙여 돌려줍니다.
 * 어느 한 현장이라도 팀장(leaderUid)으로 지정된 사람이 출근·퇴근을 모두 기록한 근무일마다
 * 반장 수당 120,000원이 붙습니다. (자신이 팀장인 현장이 아닌 다른 현장에서 일한 날에도 붙습니다)
 */
export function annotateLeaderAllowance(records = [], sites = []) {
  return (Array.isArray(records) ? records : []).map((record) => {
    const leaderWork = isLeaderWorkRecord(record, sites);
    return {
      ...record,
      leaderWork,
      leaderAllowance: leaderWork ? LEADER_ALLOWANCE : 0,
    };
  });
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

/**
 * 퇴근 기록 (일반 퇴근 / 조퇴 공통)
 *  - earlyLeave: 조퇴로 기록합니다. 실제 근무 시간으로 공수를 그대로 계산하고,
 *    조퇴 표시(earlyLeave/leaveType/earlyLeaveReason)만 덧붙입니다.
 *    (기존 문서에 없는 필드라 보안 규칙·공수 계산·정산 집계는 그대로 동작합니다)
 *  - offSite: 18:00(한국 시간) 이후 현장 반경 밖에서 누른 퇴근(거리 외 퇴근).
 *    기록 시각은 누른 시각 그대로 checkOutAt 에 저장하고, offSite=true 표시만 덧붙입니다.
 *    공수 계산·정산 집계는 다른 퇴근과 완전히 같습니다.
 */
export async function checkOutRecord(record, { coords, distance, earlyLeave = false, note = "", offSite = false } = {}) {
  init();
  const now = new Date();
  const split = splitWork(record.checkIn, now);
  const editLog = [
    ...(record.editLog || []),
    { at: now.toISOString(), action: earlyLeave ? "early-leave" : "checkout", by: "self", ...(offSite ? { offSite: true } : {}) },
  ];
  const payload = {
    checkOutAt: Timestamp.fromDate(now),
    checkOutLat: coords?.lat ?? null,
    checkOutLng: coords?.lng ?? null,
    checkOutDistance: distance == null ? null : Math.round(distance),
    gongsu: split.gongsu,
    editLog,
    updatedAt: serverTimestamp(),
  };
  if (earlyLeave) {
    payload.earlyLeave = true;
    payload.leaveType = "early";
    payload.earlyLeaveReason = String(note || "").trim() || "조퇴";
  }
  if (offSite) {
    payload.offSite = true;
  }
  await updateDoc(doc(db, "attendance", record.id), payload);
  return { at: now, gongsu: split.gongsu, earlyLeave, offSite };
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
 * 현장 팀장: 출퇴근 기록 수정 (시작/종료 시각, 현장, 조퇴 여부·사유, 메모) + 수정 로그
 *  - 보안 규칙상 그 현장(record.siteId)의 팀장만 호출할 수 있습니다.
 *  - 조퇴를 해제하면 leaveType 도 'normal' 로 바꿔 예전 early 표시가 남지 않게 합니다.
 */
export async function updateRecord(record, patch, editor = "") {
  init();
  const checkIn = patch.checkIn || record.checkIn || null;
  const checkOut = patch.checkOut === undefined ? record.checkOut : patch.checkOut;
  const split = checkIn && checkOut ? splitWork(checkIn, checkOut) : { gongsu: 0 };
  const earlyLeave = patch.earlyLeave === undefined ? Boolean(record.earlyLeave) : Boolean(patch.earlyLeave);
  const earlyLeaveReason = earlyLeave ? String(patch.earlyLeaveReason ?? record.earlyLeaveReason ?? "").trim() || "조퇴" : "";
  /* 거리 외 퇴근 표시는 수정해도 그대로 남깁니다(팀장이 퇴근 시각만 고쳐도 ‘거리 외’ 사실은 유지). */
  const offSite = patch.offSite === undefined ? Boolean(record.offSite) : Boolean(patch.offSite);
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
        earlyLeave: Boolean(record.earlyLeave),
        earlyLeaveReason: record.earlyLeaveReason || "",
        offSite: Boolean(record.offSite),
      },
      after: {
        checkInAt: checkIn ? checkIn.toISOString() : null,
        checkOutAt: checkOut ? checkOut.toISOString() : null,
        siteName: patch.siteName ?? record.siteName,
        memo: patch.memo ?? record.memo,
        earlyLeave,
        earlyLeaveReason,
        offSite,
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
    earlyLeave,
    leaveType: earlyLeave ? "early" : "normal",
    earlyLeaveReason,
    offSite,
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

/* ---------------- 공지 (notices) ---------------- */

/** 공지 카테고리 — 앱 전체에서 쓰는 세 가지 */
export const NOTICE_CATEGORIES = [
  { id: "update", label: "업데이트" },
  { id: "site", label: "현장" },
  { id: "urgent", label: "긴급" },
];

export function noticeCategoryLabel(category) {
  return (NOTICE_CATEGORIES.find((c) => c.id === category) || NOTICE_CATEGORIES[0]).label;
}

function noticeTime(value) {
  if (!value) return 0;
  if (value instanceof Date) return value.getTime();
  if (typeof value.toDate === "function") return value.toDate().getTime();
  const parsed = new Date(value);
  return Number.isNaN(parsed.getTime()) ? 0 : parsed.getTime();
}

/** Firestore notices 문서를 표준 형태로 변환합니다. */
export function normalizeNotice(id, raw = {}) {
  const category = NOTICE_CATEGORIES.some((c) => c.id === raw.category) ? raw.category : "update";
  return {
    id,
    title: String(raw.title || "").trim() || "(제목 없음)",
    body: String(raw.body || ""),
    category,
    pinned: raw.pinned === true,
    createdAt: raw.createdAt || null,
    createdBy: raw.createdBy || "",
    createdByName: raw.createdByName || "",
    updatedAt: raw.updatedAt || null,
  };
}

/** 공지 정렬 — 상단 고정(pinned) 우선, 그다음 최신순(createdAt) */
export function sortNotices(notices = []) {
  return [...(Array.isArray(notices) ? notices : [])].sort(
    (a, b) => Number(Boolean(b.pinned)) - Number(Boolean(a.pinned)) || noticeTime(b.createdAt) - noticeTime(a.createdAt)
  );
}

/** 승인된 팀원·관리자: 공지 목록 (보안 규칙이 읽기를 허용) */
export async function listNotices() {
  init();
  const snap = await getDocs(collection(db, "notices"));
  return sortNotices(snap.docs.map((d) => normalizeNotice(d.id, d.data())));
}

/**
 * 관리자: 공지 작성/수정.
 *  - id 가 있으면 수정(updateDoc), 없으면 새 문서(setDoc)를 만듭니다.
 *  - createdBy/createdAt 은 처음 만들 때만 기록하고 수정 때는 updatedAt/updatedBy 만 갱신합니다.
 */
export async function saveNotice(notice = {}, { id = "", uid = "", name = "" } = {}) {
  init();
  const title = String(notice.title || "").trim();
  const body = String(notice.body || "").trim();
  if (!title) throw new Error("공지 제목을 입력해 주세요.");
  if (!body) throw new Error("공지 내용을 입력해 주세요.");
  const category = NOTICE_CATEGORIES.some((c) => c.id === notice.category) ? notice.category : "update";
  const payload = {
    title,
    body,
    category,
    pinned: notice.pinned === true,
    updatedAt: serverTimestamp(),
    updatedBy: String(uid || ""),
    updatedByName: String(name || "").trim(),
  };
  if (id) {
    await updateDoc(doc(db, "notices", id), payload);
    return id;
  }
  const ref = doc(collection(db, "notices"));
  await setDoc(ref, {
    ...payload,
    createdAt: serverTimestamp(),
    createdBy: String(uid || ""),
    createdByName: String(name || "").trim(),
  });
  return ref.id;
}

/** 관리자: 공지 삭제 */
export async function deleteNotice(id) {
  init();
  if (!id) throw new Error("공지 ID가 필요합니다.");
  await deleteDoc(doc(db, "notices", id));
}

/* ---------------- 현장 지출 내역 (siteExpenses) ---------------- */

/** 지출 분류 — 현장 상세 ‘지출 내역’ 카드와 현장 탭 ‘지출 내역’ 모달에서 함께 씁니다. */
export const EXPENSE_CATEGORIES = [
  { id: "meal_travel", label: "식비 및 이동경비" },
  { id: "materials_misc", label: "부자재 및 기타잡비" },
];

/** 지출 상태 — 팀원이 올리면 pending(승인 대기), 그 현장 팀장이 승인하면 approved(승인됨)·거절하면 rejected(거절됨) */
export const EXPENSE_STATUSES = ["pending", "approved", "rejected"];

export function expenseCategoryLabel(category) {
  return (EXPENSE_CATEGORIES.find((c) => c.id === category) || EXPENSE_CATEGORIES[0]).label;
}

function expenseStatusOf(value) {
  return EXPENSE_STATUSES.includes(value) ? value : "pending";
}

/** Firestore siteExpenses 문서를 표준 형태로 변환합니다. */
export function normalizeExpense(id, raw = {}) {
  const date = String(raw.date || "").slice(0, 10);
  const category = EXPENSE_CATEGORIES.some((c) => c.id === raw.category) ? raw.category : "meal_travel";
  return {
    id,
    siteId: String(raw.siteId || ""),
    siteName: String(raw.siteName || ""),
    uid: String(raw.uid || ""),
    userName: String(raw.userName || ""),
    date,
    month: String(raw.month || date.slice(0, 7)),
    category,
    memo: String(raw.memo || ""),
    amount: Math.max(0, Math.round(Number(raw.amount) || 0)),
    status: expenseStatusOf(raw.status),
    reviewedBy: String(raw.reviewedBy || ""),
    reviewedByName: String(raw.reviewedByName || ""),
    reviewedAt: raw.reviewedAt || null,
    createdBy: String(raw.createdBy || raw.uid || ""),
    createdByName: String(raw.createdByName || raw.userName || ""),
    createdAt: raw.createdAt || null,
    updatedAt: raw.updatedAt || null,
    updatedBy: String(raw.updatedBy || ""),
    updatedByName: String(raw.updatedByName || ""),
  };
}

/** 지출 정렬 — 날짜 최신순, 같은 날은 최근에 입력한 것이 위 */
function sortExpenses(list) {
  return [...(Array.isArray(list) ? list : [])].sort(
    (a, b) => String(b.date || "").localeCompare(String(a.date || "")) || noticeTime(b.createdAt) - noticeTime(a.createdAt)
  );
}

/**
 * 관리자: 해당 월 전체 현장 지출 (모든 현장).
 *  - 보안 규칙 게시 전(permission-denied)에는 다른 조회로 대체하지 않고 그대로 알려 줍니다.
 *    (화면은 이 오류를 받아 ‘다시 시도’ 안내를 보여 줍니다)
 */
export async function listMonthExpenses(monthKey) {
  init();
  const collectionRef = collection(db, "siteExpenses");
  try {
    const snap = await getDocs(query(collectionRef, where("month", "==", monthKey)));
    return sortExpenses(snap.docs.map((d) => normalizeExpense(d.id, d.data())));
  } catch (error) {
    if (error?.code === "permission-denied") throw error;
    console.warn("[siteExpenses] 월 조건 조회 실패 — 전체 조회로 대체", error);
    const snap = await getDocs(collectionRef);
    return sortExpenses(
      snap.docs.map((d) => normalizeExpense(d.id, d.data())).filter((item) => item.month === monthKey)
    );
  }
}

/**
 * 관리자: 모든 현장의 승인 대기(pending) 지출 — 정산·현장 탭 알림 숫자 배지에 씁니다.
 * (보안 규칙: 관리자는 siteExpenses 읽기 허용)
 */
export async function listPendingExpenses() {
  init();
  const snap = await getDocs(query(collection(db, "siteExpenses"), where("status", "==", "pending")));
  return sortExpenses(snap.docs.map((d) => normalizeExpense(d.id, d.data())));
}

/** 현장 하나의 지출 내역 (전체 기간) — 그 현장의 팀장과 관리자만 읽을 수 있습니다(보안 규칙) */
export async function listSiteExpenses(siteId) {
  init();
  if (!siteId) return [];
  const snap = await getDocs(query(collection(db, "siteExpenses"), where("siteId", "==", siteId)));
  return sortExpenses(snap.docs.map((d) => normalizeExpense(d.id, d.data())));
}

/** 내가 올린 지출 (모든 현장) — 일반 팀원은 자기 문서만 읽을 수 있습니다(보안 규칙) */
export async function listMyExpenses(uid) {
  init();
  if (!uid) return [];
  const snap = await getDocs(query(collection(db, "siteExpenses"), where("uid", "==", uid)));
  return sortExpenses(snap.docs.map((d) => normalizeExpense(d.id, d.data())));
}

function cleanExpenseFields(expense = {}) {
  const date = String(expense.date || "").slice(0, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) throw new Error("날짜를 입력해 주세요.");
  const category = EXPENSE_CATEGORIES.some((c) => c.id === expense.category) ? expense.category : "";
  if (!category) throw new Error("지출 종류를 골라 주세요.");
  const memo = String(expense.memo || "").trim();
  if (!memo) throw new Error("지출 내용을 입력해 주세요.");
  const amount = Math.round(Number(String(expense.amount ?? "").replace(/[,\s원]/g, "")));
  if (!Number.isFinite(amount) || amount <= 0) throw new Error("금액을 0보다 크게 입력해 주세요.");
  return { date, month: date.slice(0, 7), category, memo, amount };
}

/**
 * 현장 지출 저장 (추가/수정).
 *  - 팀원이 새로 등록하면 status: 'pending' (현장 팀장 승인 대기)
 *  - 그 현장의 팀장이 새로 등록하면 status: 'approved' (바로 승인)
 *  - 수정:
 *      · 팀장(asLeader): 지출한 팀원(uid)·현장(siteId)은 그대로 두고 내용을 고칩니다.
 *      · 팀원 본인(selfEdit): 승인 대기(pending) 건만 date·month·category·memo·amount·updatedAt 만 바꿉니다.
 *        (Firestore 규칙의 허용 필드와 같은 범위 — 그 외 필드는 보내지 않습니다)
 */
export async function saveSiteExpense(expense = {}, { id = "", uid = "", name = "", asLeader = false, selfEdit = false } = {}) {
  init();
  const fields = cleanExpenseFields(expense);
  if (id) {
    if (selfEdit) {
      await updateDoc(doc(db, "siteExpenses", id), {
        date: fields.date,
        month: fields.month,
        category: fields.category,
        memo: fields.memo,
        amount: fields.amount,
        updatedAt: serverTimestamp(),
      });
      return id;
    }
    await updateDoc(doc(db, "siteExpenses", id), {
      ...fields,
      updatedAt: serverTimestamp(),
      updatedBy: String(uid || ""),
      updatedByName: String(name || "").trim(),
    });
    return id;
  }

  const siteId = String(expense.siteId || "").trim();
  if (!siteId) throw new Error("현장이 지정되지 않아 지출을 저장할 수 없습니다.");
  if (!uid) throw new Error("지출한 팀원 정보가 필요합니다.");
  const status = asLeader ? "approved" : "pending";
  const payload = {
    siteId,
    siteName: String(expense.siteName || "").trim(),
    uid: String(uid),
    userName: String(expense.userName || name || "").trim(),
    ...fields,
    status,
    reviewedBy: asLeader ? String(uid) : "",
    reviewedByName: asLeader ? String(name || "").trim() : "",
    reviewedAt: asLeader ? serverTimestamp() : null,
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
    createdBy: String(uid),
    createdByName: String(expense.userName || name || "").trim(),
  };
  const ref = doc(collection(db, "siteExpenses"));
  await setDoc(ref, payload);
  return ref.id;
}

/** 현장 팀장: 승인 대기 지출을 승인(approved) 또는 거절(rejected) 처리 */
export async function reviewSiteExpense(id, status, { uid = "", name = "" } = {}) {
  init();
  if (!id) throw new Error("지출 ID가 필요합니다.");
  if (status !== "approved" && status !== "rejected") throw new Error("알 수 없는 처리 상태입니다.");
  await updateDoc(doc(db, "siteExpenses", id), {
    status,
    reviewedBy: String(uid || ""),
    reviewedByName: String(name || "").trim(),
    reviewedAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
    updatedBy: String(uid || ""),
    updatedByName: String(name || "").trim(),
  });
  return status;
}

/** 현장 지출 삭제 — 그 현장의 팀장, 또는 본인이 올린 승인 대기(pending) 건만(보안 규칙) */
export async function deleteSiteExpense(id) {
  init();
  if (!id) throw new Error("지출 ID가 필요합니다.");
  await deleteDoc(doc(db, "siteExpenses", id));
}
