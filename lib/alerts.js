/* =========================================================================
   알림 숫자 배지 — 확인(읽음) 상태 저장 · 건수 계산 · 폰 홈 화면 앱 배지
   -------------------------------------------------------------------------
   - 확인 상태는 기기(localStorage)마다 사용자 uid 별로 저장합니다.
       키: mm:alerts:v1:<uid>
       값: { v, baseline, sites[], recruiting[], jobSeeking[], expenseReactions{id: status} }
   - 처음 쓰는 기기에서는 ‘기준선’을 한 번 잡습니다.
       · 이미 있던 현장 · 이미 켜져 있던 모집중 · 이미 켜져 있던 구직중 ·
         이미 승인/거절 처리된 내 지출은 새 알림으로 세지 않습니다.
       · 지금 pending 인 가입 승인 · pending 지출 · 안 본 공지는 바로 보입니다.
   - 현장 탭(비관리자)을 보면 새 현장 · 모집중 · 지출 결과 반응을 ‘본 것’으로 처리하고,
     관리자는 정산 탭을 보면 내 지출의 승인/거절 반응을 ‘본 것’으로 처리합니다.
     (지출 승인 대기 · 가입 승인 대기는 ‘미처리 건수’라서 화면을 봐도 사라지지 않고
      승인/거절 등으로 처리하면 줄어듭니다)
   - 배지 위치:
       · 관리자: (내가 팀장인 현장의) 승인 대기 지출 + 내 지출 반응 → ‘정산’ 탭
         — 관리자라도 팀장이 아닌 현장의 pending 지출은 승인할 수 없으므로 그 건은 세지 않습니다.
       · 비관리자: 새 현장 · 모집중 · 내 지출 반응 (+ 현장 팀장이면 그 현장 승인 대기) → ‘현장’ 탭
     ========================================================================= */

const KEY_PREFIX = "mm:alerts:v1:";
const BADGE_MAX = 99;

/** 배지에 표시할 글자 — 99건 넘으면 ‘99+’ */
export function badgeText(count) {
  const n = Math.max(0, Math.floor(Number(count) || 0));
  return n > BADGE_MAX ? `${BADGE_MAX}+` : String(n);
}

function keyFor(uid) {
  return `${KEY_PREFIX}${uid || "anon"}`;
}

function blankStore() {
  return { v: 1, baseline: false, sites: [], recruiting: [], jobSeeking: [], expenseReactions: {} };
}

function cleanList(value) {
  if (!Array.isArray(value)) return [];
  return [...new Set(value.filter((item) => typeof item === "string" && item))];
}

function cleanReactions(value) {
  const out = {};
  if (!value || typeof value !== "object") return out;
  for (const [id, status] of Object.entries(value)) {
    if (id && (status === "approved" || status === "rejected")) out[id] = status;
  }
  return out;
}

export function loadAlertStore(uid) {
  try {
    const raw = localStorage.getItem(keyFor(uid));
    if (raw) {
      const parsed = JSON.parse(raw);
      if (parsed && typeof parsed === "object") {
        return {
          v: 1,
          baseline: parsed.baseline === true,
          sites: cleanList(parsed.sites),
          recruiting: cleanList(parsed.recruiting),
          jobSeeking: cleanList(parsed.jobSeeking),
          expenseReactions: cleanReactions(parsed.expenseReactions),
        };
      }
    }
  } catch (error) {
    /* 저장소를 못 쓰면 이번에는 새 알림 수를 세지 않습니다 */
  }
  return blankStore();
}

function saveAlertStore(uid, store) {
  try {
    localStorage.setItem(keyFor(uid), JSON.stringify(store));
  } catch (error) {
    /* 저장소를 못 쓰면 확인 상태가 남지 않습니다 */
  }
}

/**
 * 이 기기에서 처음 쓰는 사용자라면 ‘지금 있는 것들’을 기준선으로 한 번 잡습니다.
 * (이미 있던 현장·모집중·구직중·이미 처리된 내 지출은 새 알림으로 세지 않음)
 */
export function ensureAlertBaseline(uid, { sites = [], members = [], myExpenses = [] } = {}) {
  if (!uid) return blankStore();
  const store = loadAlertStore(uid);
  if (store.baseline) return store;
  const siteList = (Array.isArray(sites) ? sites : []).filter((site) => site && site.id);
  const memberList = (Array.isArray(members) ? members : []).filter((m) => m && m.uid);
  store.baseline = true;
  store.sites = cleanList(siteList.map((site) => site.id));
  store.recruiting = cleanList(siteList.filter((site) => site.recruiting === true).map((site) => site.id));
  store.jobSeeking = cleanList(
    memberList.filter((m) => m.status === "approved" && m.jobSeeking === true && m.uid !== uid).map((m) => m.uid)
  );
  store.expenseReactions = {};
  for (const item of Array.isArray(myExpenses) ? myExpenses : []) {
    if (item && item.id && (item.status === "approved" || item.status === "rejected")) {
      store.expenseReactions[item.id] = item.status;
    }
  }
  saveAlertStore(uid, store);
  return store;
}

function makeCounts({
  notices = 0,
  newSites = 0,
  recruiting = 0,
  expenseReactions = 0,
  leaderPending = 0,
  jobSeeking = 0,
  pendingSignups = 0,
  settlePending = 0,
  isAdmin = false,
} = {}) {
  const noticeCount = Math.max(0, Number(notices) || 0);
  /* 관리자: 내가 팀장인 현장의 지출 승인 대기·내 지출 반응은 ‘정산’ 탭 배지로 (현장 관리에서는 지출 버튼을 뺐음).
     비관리자: 새 현장·모집중·내 지출 반응·(현장 팀장이면) 승인 대기는 ‘현장’ 탭 배지로. */
  const sites = newSites + recruiting + (isAdmin ? 0 : expenseReactions + leaderPending);
  const team = isAdmin ? jobSeeking + pendingSignups : 0;
  const settle = isAdmin ? settlePending + expenseReactions : 0;
  const tabs = {};
  if (sites > 0) tabs.sites = sites;
  if (team > 0) tabs.team = team;
  if (settle > 0) tabs.settle = settle;
  return {
    notices: noticeCount,
    sites,
    team,
    settle,
    tabs,
    total: noticeCount + sites + team + settle,
    parts: { newSites, recruiting, expenseReactions, leaderPending, jobSeeking, pendingSignups, settlePending },
  };
}

/**
 * 지금 화면 상태로 탭·공지 버튼·앱 아이콘 배지 숫자를 계산합니다.
 * 필요 없는(지워진 현장, 꺼진 모집중, 해제된 구직중, 지워진 지출) 확인 기록은 함께 정리합니다.
 */
export function computeAlertCounts(input = {}) {
  const {
    uid = "",
    isAdmin = false,
    sites = [],
    members = [],
    pendingUsers = [],
    unseenNotices = 0,
    myExpenses = [],
    leaderPending = [],
  } = input;

  const notices = Math.max(0, Number(unseenNotices) || 0);
  /* 내가 팀장인 현장의 승인 대기 지출 — 승인 권한이 있는 팀장에게만 의미가 있고,
     관리자라면 ‘정산’ 탭 배지에, 비관리자 팀장이라면 ‘현장’ 탭 배지에 들어갑니다.
     (관리자라도 팀장이 아닌 현장의 pending 지출은 승인할 수 없으므로 세지 않습니다) */
  const leaderPendingCount = (Array.isArray(leaderPending) ? leaderPending : []).length;
  const pendingSignups = isAdmin ? (pendingUsers || []).length : 0;
  const settlePending = isAdmin ? leaderPendingCount : 0;

  const store = loadAlertStore(uid);
  if (!uid || !store.baseline) {
    // 기준선을 잡기 전에는 현장/구직중/지출 반응을 새 알림으로 세지 않습니다.
    return makeCounts({ notices, leaderPending: leaderPendingCount, pendingSignups, settlePending, isAdmin });
  }

  const siteList = (Array.isArray(sites) ? sites : []).filter((site) => site && site.id);
  const siteIds = new Set(siteList.map((site) => site.id));
  const recruitingIds = new Set(siteList.filter((site) => site.recruiting === true).map((site) => site.id));
  const memberList = (Array.isArray(members) ? members : []).filter((m) => m && m.uid);
  const jobIds = new Set(
    memberList.filter((m) => m.status === "approved" && m.jobSeeking === true && m.uid !== uid).map((m) => m.uid)
  );
  const expenseList = (Array.isArray(myExpenses) ? myExpenses : []).filter((e) => e && e.id);

  let dirty = false;

  /* 꺼지거나 사라진 것은 확인 기록에서 빼 둡니다 — 나중에 다시 켜면 새 알림으로 보입니다. */
  const nextSites = store.sites.filter((id) => siteIds.has(id));
  if (nextSites.length !== store.sites.length) {
    store.sites = nextSites;
    dirty = true;
  }
  const nextRecruiting = store.recruiting.filter((id) => recruitingIds.has(id));
  if (nextRecruiting.length !== store.recruiting.length) {
    store.recruiting = nextRecruiting;
    dirty = true;
  }
  const nextJob = store.jobSeeking.filter((id) => jobIds.has(id));
  if (nextJob.length !== store.jobSeeking.length) {
    store.jobSeeking = nextJob;
    dirty = true;
  }

  /* 내가 올린 지출의 결과(승인/거절) 중 아직 확인하지 않은 건수 */
  const seenMap = store.expenseReactions;
  const ownIds = new Set(expenseList.map((item) => item.id));
  let expenseReactions = 0;
  for (const item of expenseList) {
    const isResult = item.status === "approved" || item.status === "rejected";
    if (!isResult) {
      if (item.id in seenMap) {
        delete seenMap[item.id];
        dirty = true;
      }
      continue;
    }
    if (seenMap[item.id] !== item.status) expenseReactions += 1;
  }
  for (const id of Object.keys(seenMap)) {
    if (!ownIds.has(id)) {
      delete seenMap[id];
      dirty = true;
    }
  }
  if (dirty) saveAlertStore(uid, store);

  const seenSites = new Set(store.sites);
  const seenRecruiting = new Set(store.recruiting);
  const seenJob = new Set(store.jobSeeking);

  const newSites = siteList.filter((site) => !seenSites.has(site.id)).length;
  const recruiting = siteList.filter((site) => site.recruiting === true && !seenRecruiting.has(site.id)).length;
  const jobSeeking = isAdmin
    ? memberList.filter((m) => m.uid !== uid && m.status === "approved" && m.jobSeeking === true && !seenJob.has(m.uid)).length
    : 0;

  return makeCounts({
    notices,
    newSites,
    recruiting,
    expenseReactions,
    leaderPending: leaderPendingCount,
    jobSeeking,
    pendingSignups,
    settlePending,
    isAdmin,
  });
}

/**
 * 그 화면을 열어 확인했을 때 ‘본 것’으로 처리합니다.
 *  - sites : 새 현장 · 모집중 · 내 지출 결과 반응 (비관리자는 지출 승인 대기도 미처리라 유지)
 *  - team  : 구직중 알림 (가입 승인 대기는 미처리라 유지)
 *  - settle: (관리자) 내 지출 승인/거절 결과 반응 (승인 대기는 미처리라 유지)
 */
export function acknowledgeAlerts(uid, tab, { sites = [], members = [], myExpenses = [] } = {}) {
  if (!uid) return;
  const store = loadAlertStore(uid);
  if (!store.baseline) return;
  const before = JSON.stringify(store);

  if (tab === "sites") {
    const siteList = (Array.isArray(sites) ? sites : []).filter((site) => site && site.id);
    store.sites = cleanList(siteList.map((site) => site.id));
    store.recruiting = cleanList(siteList.filter((site) => site.recruiting === true).map((site) => site.id));
    for (const item of Array.isArray(myExpenses) ? myExpenses : []) {
      if (item && item.id && (item.status === "approved" || item.status === "rejected")) {
        store.expenseReactions[item.id] = item.status;
      }
    }
  } else if (tab === "team") {
    const list = (Array.isArray(members) ? members : []).filter(
      (m) => m && m.uid && m.uid !== uid && m.status === "approved" && m.jobSeeking === true
    );
    store.jobSeeking = cleanList(list.map((m) => m.uid));
  } else if (tab === "settle") {
    /* 관리자: 정산 탭을 열면 내 지출의 승인/거절 반응을 ‘본 것’으로 처리 */
    for (const item of Array.isArray(myExpenses) ? myExpenses : []) {
      if (item && item.id && (item.status === "approved" || item.status === "rejected")) {
        store.expenseReactions[item.id] = item.status;
      }
    }
  } else {
    return;
  }
  if (JSON.stringify(store) !== before) saveAlertStore(uid, store);
}

/* ---------------- 폰 홈 화면 앱 아이콘 배지 (PWA Badging API) ---------------- */

let lastAppBadge = null;

/** 알림 합계가 바뀔 때마다 앱 아이콘 배지를 맞춥니다. 지원하지 않는 브라우저에서는 조용히 넘어갑니다. */
export function syncAppBadge(total) {
  const count = Math.max(0, Math.floor(Number(total) || 0));
  if (lastAppBadge === count) return;
  lastAppBadge = count;
  try {
    if (typeof navigator === "undefined") return;
    if (count > 0) {
      if (typeof navigator.setAppBadge === "function") {
        const result = navigator.setAppBadge(count);
        if (result && typeof result.catch === "function") result.catch(() => {});
      }
    } else if (typeof navigator.clearAppBadge === "function") {
      const result = navigator.clearAppBadge();
      if (result && typeof result.catch === "function") result.catch(() => {});
    }
  } catch (error) {
    /* Badging API 미지원 브라우저 */
  }
}
