/* =========================================================================
   권한 도우미
   -------------------------------------------------------------------------
   1) 출퇴근 기록 수정은 ‘그 현장의 팀장’만
      - 기록(attendance)의 siteId 에 해당하는 현장(sites) 문서의 leaderUid 가
        지금 로그인한 사용자의 uid 와 같을 때만 수정할 수 있습니다.
      - 관리자(role === 'admin')라도 그 현장의 팀장이 아니면 수정할 수 없습니다.
      - 일반 팀원이어도 그 현장의 팀장으로 지정되어 있으면 수정할 수 있습니다.
      - 현장에 팀장이 미지정이거나 다른 현장의 기록이면 수정할 수 없습니다.

   2) ‘구직중’(users.jobSeeking) 토글은 본인과 관리자만
      - canToggleJobSeeking(ctx, targetUid)

   3) ‘모집중’(sites.recruiting) 토글은 관리자와 그 현장의 팀장만
      - canToggleRecruiting(ctx, site)

   4) 현장 지출 내역(siteExpenses) 추가·수정·삭제·승인은 ‘그 현장의 팀장’ 또는 ‘관리자’
      - canManageSiteExpenses(ctx, site): 그 현장의 팀장(leaderUid === 내 uid)인지
        (출퇴근 기록 수정(canEditRecord)과 같은 기준 — 팀장이 직접 올린 지출은 바로 승인됩니다)
      - canReviewSiteExpenses(ctx, site): 팀장이거나 관리자(role === 'admin')인지
        정산 → 현장 상세의 ‘지출 내역’ 카드는 관리자만 들어올 수 있어서,
        관리자가 그 현장의 팀장이 아니어도 지출을 추가·승인·거절·수정·삭제할 수 있습니다.
      - 일반 팀원은 본인이 올린 ‘승인 대기(pending)’ 건만 수정·삭제할 수 있습니다.
      - 조회는 관리자와 그 현장의 팀장이 할 수 있습니다(Firestore 규칙 read 와 같은 기준).
   ========================================================================= */

/** 관리자(role === 'admin')인지 */
export function isAdminUser(ctx) {
  return ctx?.profile?.role === "admin" || ctx?.isAdmin === true;
}

/**
 * 공지 작성·수정·삭제 권한 — 관리자만.
 * 읽기는 승인된 팀원과 관리자 모두 가능합니다(Firestore 규칙 notices read 와 같은 기준).
 */
export function canManageNotices(ctx) {
  return isAdminUser(ctx);
}

/**
 * ‘구직중’ 토글 권한 — 본인과 관리자만.
 * @param {object} ctx
 * @param {string} targetUid 상태를 바꾸려는 팀원의 uid
 */
export function canToggleJobSeeking(ctx, targetUid) {
  const uid = ctx?.profile?.uid;
  if (!uid || !targetUid) return false;
  if (isAdminUser(ctx)) return true;
  return uid === targetUid;
}

/**
 * ‘모집중’ 토글 권한 — 관리자와 그 현장의 팀장(일반 팀원 포함)만.
 * @param {object} ctx
 * @param {object} site 현장 문서 (leaderUid 비교)
 */
export function canToggleRecruiting(ctx, site) {
  if (isAdminUser(ctx)) return true;
  const uid = ctx?.profile?.uid;
  if (!uid || !site) return false;
  return Boolean(site.leaderUid) && site.leaderUid === uid;
}

/** 현장 id → 현장 문서 */
export function findSite(sites, siteId) {
  if (!siteId) return null;
  return (Array.isArray(sites) ? sites : []).find((site) => site && site.id === siteId) || null;
}

/** 그 현장의 팀장인지 */
export function isSiteLeader(ctx, siteId) {
  const uid = ctx?.profile?.uid;
  if (!uid || !siteId) return false;
  const site = findSite(ctx.sites, siteId);
  return Boolean(site && site.leaderUid && site.leaderUid === uid);
}

/** 이 기록을 지금 사용자가 수정할 수 있는지 */
export function canEditRecord(ctx, record) {
  if (!record || !record.siteId) return false;
  return isSiteLeader(ctx, record.siteId);
}

/**
 * 현장 지출 내역 추가·수정·삭제 권한 — 그 현장의 팀장(leaderUid === 내 uid)만.
 * - 관리자 역할이라도 그 현장의 팀장이 아니면 false
 * - 일반 팀원이라도 그 현장의 팀장이면 true
 * @param {object} ctx
 * @param {object} site 현장 문서 (leaderUid 비교)
 */
export function canManageSiteExpenses(ctx, site) {
  const uid = ctx?.profile?.uid || ctx?.uid;
  if (!uid || !site) return false;
  return Boolean(site.leaderUid) && site.leaderUid === uid;
}

/**
 * 현장 지출 내역 승인·거절·수정·삭제 권한 — 그 현장의 팀장 또는 관리자.
 * [주의] Firestore 규칙(siteExpenses update/delete)도 관리자를 허용해야 실제로 저장됩니다.
 */
export function canReviewSiteExpenses(ctx, site) {
  if (!site) return false;
  return isAdminUser(ctx) || canManageSiteExpenses(ctx, site);
}

/** 지금 사용자가 팀장으로 있는 현장 목록 */
export function ledSites(ctx) {
  const uid = ctx?.profile?.uid;
  if (!uid) return [];
  return (Array.isArray(ctx.sites) ? ctx.sites : []).filter((site) => site && site.leaderUid && site.leaderUid === uid);
}

/** 현장의 팀장 이름 (없으면 빈 문자열) */
export function leaderNameOf(sites, siteId) {
  const site = findSite(sites, siteId);
  if (!site || !site.leaderUid) return "";
  return site.leaderName || "";
}
