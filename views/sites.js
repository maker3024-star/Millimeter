/* =========================================================================
   화면: 현장 관리 · 현장 현황
   - 관리자: 현장 추가·수정·삭제, 모든 현장의 ‘모집중’ 토글
   - 일반 팀원(현장 팀장 포함): 현장 현황만 보고, 자신이 팀장인 현장의 ‘모집중’만 토글
     (현장 추가·수정·삭제는 관리자 전용이며, 다른 현장의 ‘모집중’은 잠김)
   ========================================================================= */

import * as data from "../lib/data.js";
import * as calc from "../lib/calc.js";
import * as geo from "../lib/geo.js";
import * as ui from "../lib/ui.js";
import { canToggleRecruiting, isAdminUser } from "../lib/permissions.js";
import { openSiteExpensesModal } from "./site-expenses.js";

const { el, esc, icons, toast } = ui;

export async function renderSites(root, ctx) {
  const token = root.dataset.token;
  const alive = () => root.dataset.token === token && document.body.contains(root);

  root.replaceChildren(ui.loadingBlock("현장 목록을 불러오는 중…"));
  try {
    await Promise.all([ctx.reloadSites(), ctx.members.length ? Promise.resolve() : ctx.reloadMembers()]);
  } catch (error) {
    if (!alive()) return;
    root.replaceChildren(el("div", { class: "inline-error" }, data.errorMessage(error)));
    return;
  }
  if (!alive()) return;

  /* ctx는 호출 시점의 state를 담고 있어서, 다시 불러온 뒤에는 state에서 최신 값을 읽습니다.
     (예전에는 새로 등록한 현장이 탭을 옮겨야 보였습니다.) */
  const sites = ctx.state?.sites || ctx.sites;
  const members = ctx.state?.members || ctx.members;
  const admin = isAdminUser(ctx);
  const today = calc.dayKey(new Date());

  /* 계정 문서의 leaderSiteIds(현장 팀장의 출퇴근 기록 목록 조회 규칙용)를 현장의 팀장과 맞춥니다. (관리자만 가능) */
  if (admin) data.repairLeaderSiteIds(sites).catch(() => {});

  const header = el(
    "div",
    { class: "section-head" },
    el(
      "div",
      {},
      el("h2", { class: "screen-title" }, admin ? "현장 관리" : "현장 현황"),
      el(
        "p",
        { class: "screen-sub" },
        admin
          ? `${sites.filter((s) => s.active).length}개 진행 현장`
          : `${ctx.profile?.name || ""} 팀원 · 진행 현장 ${sites.filter((s) => s.active).length}곳`
      )
    ),
    admin
      ? el(
          "button",
          { class: "btn btn--primary btn--sm btn--inline", type: "button", onclick: () => openSiteForm(null) },
          el("span", { class: "btn__icon", html: icons.plus }),
          "현장 추가"
        )
      : null
  );

  const list = el("div", { class: "stack" });
  if (!sites.length) {
    list.append(ui.emptyBlock(icons.pin, "등록된 현장이 없습니다", "‘현장 추가’로 주소와 좌표를 등록하면 팀원이 출근할 수 있습니다."));
  }

  for (const site of sites) {
    const status = siteStatus(site, today);
    const assignedNames = site.memberUids
      .map((uid) => members.find((m) => m.uid === uid)?.name)
      .filter(Boolean);
    const crewText = admin
      ? assignedNames.length
        ? `근무자: ${assignedNames.join(", ")}`
        : "근무자: 전체 (배정 없음)"
      : site.memberUids.length
        ? `근무자: ${site.memberUids.length}명 배정`
        : "근무자: 전체 (배정 없음)";
    const card = el(
      "article",
      { class: "card site-card" },
      el(
        "div",
        { class: "site-card__head" },
        el(
          "div",
          {},
          el("h3", { class: "site-card__title" }, site.name),
          el("p", { class: "site-card__address" }, site.address || "주소 미등록")
        ),
        el("span", { class: `pill pill--${status.kind}` }, status.label)
      ),
      el(
        "div",
        { class: "site-card__meta" },
        el("span", {}, `반경 ${site.radius}m`),
        el("span", {}, site.lat != null ? `좌표 ${site.lat.toFixed(5)}, ${site.lng.toFixed(5)}` : "좌표 없음"),
        el("span", {}, sitePeriod(site))
      ),
      site.notes ? el("p", { class: "site-card__notes" }, site.notes) : null,
      el(
        "div",
        { class: "site-card__people" },
        el(
          "p",
          { class: "site-card__leader" },
          el("span", { class: "site-card__leader-label" }, "팀장"),
          el(
            "span",
            { class: site.leaderName ? "site-card__leader-name" : "site-card__leader-name site-card__leader-name--none" },
            site.leaderName || "미지정"
          )
        ),
        el("p", { class: "site-card__crew" }, crewText)
      ),
      el(
        "div",
        { class: "site-card__actions" },
        el(
          "div",
          { class: "site-card__action-group" },
          site.lat != null
            ? el(
                "a",
                { class: "link-pill", href: calc.kakaoMapLink(site.lat, site.lng, site.name), target: "_blank", rel: "noopener" },
                "지도 보기"
              )
            : null,
          recruitingButton(site, ctx),
          /* ‘지출 내역’ 버튼은 관리자(현장 관리) 카드에서는 뺐습니다.
             관리자는 ‘정산 → 현장 상세’의 지출 내역 카드에서 등록·승인합니다.
             팀원·현장 팀장은 ‘현장 현황’에서 본인 지출 등록·승인을 계속 씁니다. */
          admin
            ? null
            : el(
                "button",
                { class: "link-pill link-pill--expense expense-open-btn", type: "button", onclick: () => openSiteExpensesModal(ctx, site) },
                "지출 내역"
              )
        ),
        admin
          ? el("button", { class: "text-btn", type: "button", onclick: () => openSiteForm(site) }, "수정")
          : null,
        admin
          ? el(
              "button",
              { class: "text-btn text-btn--danger", type: "button", onclick: () => removeSite(site) },
              "삭제"
            )
          : null
      )
    );
    list.append(card);
  }

  root.replaceChildren(
    header,
    list,
    el(
      "p",
      { class: "footnote" },
      admin
        ? "현장을 삭제해도 지난 출퇴근 기록은 현장명과 함께 그대로 남습니다. 지출 내역은 ‘정산 → 현장 상세’에서 확인하며, 승인·수정은 그 현장의 팀장만 할 수 있습니다."
        : "현장 추가·수정·삭제는 관리자만 할 수 있습니다. ‘모집중’은 관리자와 그 현장의 팀장만, ‘지출 내역’은 그 현장 근무자가 추가·본인 승인 대기 건 수정, 팀장은 승인·거절을 할 수 있습니다."
    )
  );

  /* ---------------- 현장 등록/수정 ---------------- */

  function openSiteForm(site) {
    if (!admin) {
      toast("현장 추가·수정은 관리자만 할 수 있습니다.", "error");
      return;
    }
    const isEdit = Boolean(site);

    /* 팀장 후보: 글 올리는 사람(현재 로그인 사용자) + 승인된 팀원 (+ 예전 현장의 팀장) */
    const leaderCandidates = [];
    const addLeaderCandidate = (person) => {
      if (!person?.uid) return;
      if (leaderCandidates.some((item) => item.uid === person.uid)) return;
      leaderCandidates.push({ uid: person.uid, name: person.name || person.email || "이름 없음" });
    };
    addLeaderCandidate(ctx.profile);
    members.forEach(addLeaderCandidate);
    if (site?.leaderUid && !leaderCandidates.some((item) => item.uid === site.leaderUid)) {
      leaderCandidates.push({ uid: site.leaderUid, name: site.leaderName || "(팀장)" });
    }
    const leaderValue = isEdit ? site?.leaderUid || "" : ctx.profile?.uid || "";

    const body = el("div", {});
    body.innerHTML = `
      <div class="field-grid">
        <label class="field field--full">
          <span class="field__label">현장명 *</span>
          <input class="field__input" name="name" type="text" value="${esc(site?.name || "")}" placeholder="예: 삼청동 30-2 현장" required />
        </label>
        <label class="field field--full">
          <span class="field__label">주소</span>
          <input class="field__input" name="address" type="text" value="${esc(site?.address || "")}" placeholder="예: 서울 종로구 삼청동 30-2" />
          <div class="geo-actions">
            <button class="btn btn--primary btn--sm" type="button" id="geocode-btn">주소로 좌표 찾기</button>
            <button class="btn btn--soft btn--sm" type="button" id="postcode-btn">도로명으로 찾기</button>
          </div>
        </label>
        <div class="field field--full postcode-wrap" id="postcode-wrap" hidden>
          <div class="postcode-wrap__head">
            <span class="field__label">도로명·지번 주소 검색</span>
            <button class="text-btn" type="button" id="postcode-close">닫기</button>
          </div>
          <div class="postcode-embed" id="postcode-embed"></div>
        </div>
        <div class="field field--full">
          <div class="input-with-btn">
            <span class="muted small" id="geo-status">현장에 계시면 ‘현재 위치로 좌표 넣기’를 눌러 GPS 좌표를 바로 채울 수 있습니다.</span>
            <button class="btn btn--soft btn--sm" type="button" id="geo-btn">📍 현재 위치로 좌표 넣기</button>
          </div>
        </div>
        <div class="field field--full" id="geocode-results"></div>
        <label class="field">
          <span class="field__label">위도 (lat)</span>
          <input class="field__input" name="lat" type="number" step="any" value="${site?.lat ?? ""}" placeholder="37.5880" />
        </label>
        <label class="field">
          <span class="field__label">경도 (lng)</span>
          <input class="field__input" name="lng" type="number" step="any" value="${site?.lng ?? ""}" placeholder="126.9810" />
        </label>
        <label class="field">
          <span class="field__label">허용 반경 (m)</span>
          <input class="field__input" name="radius" type="number" min="20" step="10" value="${site?.radius ?? 200}" />
        </label>
        <label class="field">
          <span class="field__label">공사 시작일</span>
          <input class="field__input" name="startDate" type="date" value="${site?.startDate || ""}" />
        </label>
        <label class="field">
          <span class="field__label">종료 예정일</span>
          <input class="field__input" name="endDate" type="date" value="${site?.endDate || ""}" />
        </label>
        <label class="field field--full">
          <span class="field__label">현장 특이사항</span>
          <textarea class="field__input field__input--area" name="notes" rows="3" placeholder="예: 주차 불가, 자재 하차는 후문">${esc(site?.notes || "")}</textarea>
        </label>
        <label class="field field--full">
          <span class="field__label">팀장</span>
          <select class="field__input" name="leaderUid">
            <option value="">미지정</option>
            ${leaderCandidates.map((person) => `<option value="${esc(person.uid)}" data-name="${esc(person.name)}" ${person.uid === leaderValue ? "selected" : ""}>${esc(person.name)}</option>`).join("")}
          </select>
          <p class="muted small">${isEdit ? "이 현장의 팀장입니다. 바꾸면 현장 카드에 바로 반영됩니다." : "현장을 올린 사람이 자동으로 팀장이 됩니다. 필요하면 다른 팀원으로 바꿀 수 있습니다."}</p>
        </label>
      </div>
      <div class="field field--full site-form__crew">
        <span class="field__label">근무자 배정</span>
        <div class="check-grid">
          ${members.length ? members.map((m) => `
            <label class="check">
              <input type="checkbox" name="memberUids" value="${esc(m.uid)}" data-multi="true" ${site?.memberUids?.includes(m.uid) ? "checked" : ""} />
              <span>${esc(m.name)}</span>
            </label>`).join("") : `<p class="muted small">등록된 팀원이 없습니다. ‘팀원’ 탭에서 먼저 추가하세요.</p>`}
        </div>
        <p class="muted small">아무도 선택하지 않으면 전체 팀원이 출근할 수 있는 현장이 됩니다.</p>
      </div>
      <label class="switch">
        <input type="checkbox" name="active" ${site?.active !== false ? "checked" : ""} />
        <span>진행 중인 현장 (팀원 현장 목록에 표시)</span>
      </label>
      <label class="switch">
        <input type="checkbox" name="recruiting" ${site?.recruiting === true ? "checked" : ""} />
        <span>모집중 (현장 카드에 빨간불 표시)</span>
      </label>
      <div class="geo-links" id="site-map-links"></div>
    `;

    const updateMapLinks = () => {
      const lat = Number(body.querySelector('[name="lat"]').value);
      const lng = Number(body.querySelector('[name="lng"]').value);
      const box = body.querySelector("#site-map-links");
      if (!Number.isFinite(lat) || !Number.isFinite(lng) || !lat || !lng) {
        box.replaceChildren();
        return;
      }
      box.replaceChildren(
        el("a", { class: "link-pill", href: calc.kakaoMapLink(lat, lng, body.querySelector('[name="name"]').value || "현장"), target: "_blank", rel: "noopener" }, "카카오맵에서 확인"),
        el("a", { class: "link-pill", href: `https://map.naver.com/p?c=${lng},${lat},16,0,0,0,dh`, target: "_blank", rel: "noopener" }, "네이버지도에서 확인")
      );
    };

    /* 현장에 서서 버튼 한 번으로 좌표 채우기 */
    body.querySelector("#geo-btn").addEventListener("click", async (event) => {
      const button = event.currentTarget;
      const label = button.textContent;
      const status = body.querySelector("#geo-status");
      button.disabled = true;
      button.textContent = "현재 위치 확인 중…";
      if (status) status.textContent = "GPS 위치를 확인하고 있습니다. 실내라면 잠시 걸어 보세요.";
      try {
        const position = await geo.getPosition({ timeout: 15000, highAccuracy: true });
        body.querySelector('[name="lat"]').value = Number(position.lat).toFixed(6);
        body.querySelector('[name="lng"]').value = Number(position.lng).toFixed(6);
        updateMapLinks();
        if (status) {
          status.textContent = `현재 위치를 넣었습니다. (오차 약 ${position.accuracy}m) 저장 전에 ‘지도에서 확인’으로 위치를 확인해 주세요.`;
        }
        toast(`현재 위치로 좌표를 넣었습니다. (오차 약 ${position.accuracy}m)`);
      } catch (error) {
        if (status) status.textContent = error?.message || "위치를 가져오지 못했습니다. 다시 시도해 주세요.";
        toast(error?.message || "위치를 가져오지 못했습니다. 다시 시도해 주세요.", "error");
      } finally {
        button.disabled = false;
        button.textContent = label;
      }
    });

    /* ---------- 주소 → 좌표 : 정밀 검색(ArcGIS) + 도로명 검색(다음 우편번호) ---------- */
    const addressInput = body.querySelector('[name="address"]');
    const resultsBox = body.querySelector("#geocode-results");
    const geocodeBtn = body.querySelector("#geocode-btn");
    const postcodeBtn = body.querySelector("#postcode-btn");
    const postcodeWrap = body.querySelector("#postcode-wrap");

    const applyResult = (item) => {
      body.querySelector('[name="lat"]').value = Number(item.lat).toFixed(6);
      body.querySelector('[name="lng"]').value = Number(item.lon).toFixed(6);
      if (!addressInput.value.trim() && item.name) addressInput.value = item.name;
      updateMapLinks();
    };

    const renderGeoResults = (results) => {
      const hasPrecise = results.some((item) => item.accuracy?.kind === "precise");
      resultsBox.replaceChildren(
        el("p", { class: "field__label" }, "검색 결과 — 선택하면 좌표가 들어갑니다"),
        el(
          "p",
          { class: `geo-hint ${hasPrecise ? "" : "geo-hint--warn"}` },
          hasPrecise
            ? "‘정확’은 건물·번지 단위 좌표입니다. 현장 건물과 같은 항목을 고르세요."
            : "건물·번지 결과가 없습니다. 아래는 도로·동 단위 위치라 ‘지도에서 확인’으로 꼭 봐 주세요."
        ),
        el(
          "div",
          { class: "geocode-list" },
          results.map((item) =>
            el(
              "button",
              {
                class: "geocode-item",
                type: "button",
                onclick: () => {
                  applyResult(item);
                  const kind = item.accuracy?.kind;
                  if (kind === "precise") {
                    toast("정확한 좌표를 입력했습니다.");
                  } else if (kind === "check") {
                    toast("좌표를 입력했습니다. ‘지도에서 확인’으로 건물 위치를 확인해 주세요.", "error");
                  } else {
                    toast("대략 위치로 좌표를 넣었습니다. ‘지도에서 확인’으로 위치를 꼭 확인해 주세요.", "error");
                  }
                },
              },
              el("strong", {}, item.name || "주소"),
              item.subtitle ? el("span", { class: "muted small" }, item.subtitle) : null,
              el(
                "span",
                { class: "geocode-item__tags" },
                item.accuracy ? el("span", { class: `badge badge--${item.accuracy.kind}` }, item.accuracy.label) : null,
                el("span", { class: "badge badge--coord" }, `${Number(item.lat).toFixed(5)}, ${Number(item.lon).toFixed(5)}`)
              )
            )
          )
        )
      );
    };

    const runGeocode = async (queryText, { autoPick = false } = {}) => {
      const query = String(queryText || addressInput.value.trim() || body.querySelector('[name="name"]').value.trim()).trim();
      if (!query) {
        toast("주소를 먼저 입력해 주세요.", "error");
        return;
      }
      const label = geocodeBtn.textContent;
      geocodeBtn.disabled = true;
      geocodeBtn.textContent = "검색 중…";
      resultsBox.replaceChildren(el("p", { class: "muted small" }, "건물·번지 단위의 정밀 좌표를 찾는 중…"));
      try {
        const results = await geocode(query);
        if (!results.length) {
          resultsBox.replaceChildren(
            el(
              "div",
              { class: "inline-warn" },
              el("p", {}, "이 주소로는 좌표를 찾지 못했습니다."),
              el("p", {}, "‘도로명으로 찾기’로 정확한 도로명 주소를 골라 보세요."),
              el("p", {}, "현장에 계시면 위의 ‘현재 위치로 좌표 넣기’가 가장 정확합니다.")
            )
          );
          return;
        }
        renderGeoResults(results);
        const top = results[0];
        if (autoPick && top?.accuracy?.kind === "precise" && Number(top.score) >= 90) {
          applyResult(top);
          toast("공식 도로명 주소로 정밀 좌표를 입력했습니다.");
        }
      } catch (error) {
        resultsBox.replaceChildren(
          el("div", { class: "inline-warn" }, el("p", {}, "주소 검색에 실패했습니다. 네트워크를 확인하거나 좌표를 직접 입력해 주세요."))
        );
        toast("주소 검색에 실패했습니다. 네트워크를 확인하거나 좌표를 직접 입력해 주세요.", "error");
      } finally {
        geocodeBtn.disabled = false;
        geocodeBtn.textContent = label || "주소로 좌표 찾기";
      }
    };

    geocodeBtn.addEventListener("click", () => runGeocode());
    body.querySelector("#postcode-close").addEventListener("click", () => {
      postcodeWrap.hidden = true;
    });

    /* 다음 우편번호(도로명 주소) 검색 — 팝업을 쓰지 않고 모달 안에 그대로 삽입 */
    postcodeBtn.addEventListener("click", async () => {
      const label = postcodeBtn.textContent;
      postcodeBtn.disabled = true;
      postcodeBtn.textContent = "불러오는 중…";
      try {
        const Postcode = await loadDaumPostcode();
        const host = body.querySelector("#postcode-embed");
        host.replaceChildren();
        postcodeWrap.hidden = false;
        new Postcode({
          oncomplete: (selected) => {
            const roadAddress = selected.roadAddress || "";
            const jibunAddress = selected.jibunAddress || "";
            const base = roadAddress || jibunAddress || selected.address || "";
            if (!base) return;
            addressInput.value = selected.buildingName ? `${base} (${selected.buildingName})` : base;
            // 우편번호 창은 숨기기만 합니다(내부 iframe 정리는 다음에 열 때/스크립트가 직접 처리).
            postcodeWrap.hidden = true;
            runGeocode(base, { autoPick: true });
          },
        }).embed(host);
        fitPostcodeLayer(host);
        postcodeWrap.scrollIntoView({ block: "nearest", behavior: "smooth" });
      } catch (error) {
        postcodeWrap.hidden = true;
        toast("도로명 검색을 불러오지 못했습니다. ‘주소로 좌표 찾기’를 이용해 주세요.", "error");
      } finally {
        postcodeBtn.disabled = false;
        postcodeBtn.textContent = label || "도로명으로 찾기";
      }
    });

    body.querySelectorAll('[name="lat"], [name="lng"]').forEach((input) => input.addEventListener("change", updateMapLinks));
    updateMapLinks();

    ui.openModal({
      title: isEdit ? "현장 수정" : "현장 추가",
      subtitle: "주소 검색 · 현재 위치 · 직접 입력 중 편한 방법으로 좌표를 넣으세요.",
      size: "wide",
      body,
      actions: [
        { label: "취소", kind: "ghost" },
        {
          label: isEdit ? "저장" : "등록",
          kind: "primary",
          onClick: async (api) => {
            const values = ui.formValues(api.body);
            const leaderSelect = api.body.querySelector('[name="leaderUid"]');
            const leaderOption = leaderSelect?.selectedOptions?.[0] || null;
            let leaderUid = values.leaderUid || "";
            let leaderName = leaderUid ? leaderOption?.dataset?.name || leaderOption?.textContent?.trim() || "" : "";
            /* 새 현장은 팀장을 따로 고르지 않아도 글 올린 사람이 팀장이 됩니다. */
            if (!leaderUid && !isEdit && ctx.profile?.uid) {
              leaderUid = ctx.profile.uid;
              leaderName = ctx.profile.name || ctx.profile.email || "관리자";
            }
            const payload = {
              ...values,
              lat: values.lat === "" ? null : Number(values.lat),
              lng: values.lng === "" ? null : Number(values.lng),
              radius: Number(values.radius) || 200,
              active: values.active !== false,
              recruiting: values.recruiting === true,
              memberUids: values.memberUids || [],
              leaderUid,
              leaderName,
            };
            if (!payload.name) {
              toast("현장명을 입력해 주세요.", "error");
              return false;
            }
            if (payload.lat == null || payload.lng == null) {
              const ok = await ui.confirmDialog({
                title: "좌표 없이 저장할까요?",
                message: "좌표가 없으면 GPS 출퇴근 인증을 할 수 없습니다. 저장은 가능하지만 팀원이 출근할 수 없습니다.",
                confirmLabel: "그래도 저장",
              });
              if (!ok) return false;
            }
            try {
              await data.saveSite(payload, site?.id);
              toast(isEdit ? "현장을 수정했습니다." : "현장을 등록했습니다.");
              const fresh = await ctx.reloadSites().catch(() => null);
              await data.repairLeaderSiteIds(fresh || sites).catch(() => {});
              ctx.refresh();
            } catch (error) {
              toast(data.errorMessage(error), "error");
              return false;
            }
          },
        },
      ],
    });
  }

  async function removeSite(site) {
    if (!admin) {
      toast("현장 삭제는 관리자만 할 수 있습니다.", "error");
      return;
    }
    const ok = await ui.confirmDialog({
      title: "현장 삭제",
      message: `‘${site.name}’ 현장을 삭제할까요? 지난 출퇴근 기록은 그대로 남습니다.`,
      confirmLabel: "삭제",
      danger: true,
    });
    if (!ok) return;
    try {
      await data.deleteSite(site.id);
      toast("현장을 삭제했습니다.");
      const fresh = await ctx.reloadSites().catch(() => null);
      await data.repairLeaderSiteIds(fresh || sites).catch(() => {});
      ctx.refresh();
    } catch (error) {
      toast(data.errorMessage(error), "error");
    }
  }
}

/* ---------------- 주소 → 좌표 ----------------
   ① ArcGIS World Geocoder(한국 건물·번지 도로명 주소 DB 포함)를 먼저 써서
      건물·번지 단위의 정밀 좌표를 찾고,
   ② ArcGIS가 아무 결과도 주지 못할 때만 OpenStreetMap Nominatim·Photon으로
      도로·동 단위의 대략 좌표를 찾습니다.
   결과마다 ‘정확(건물/번지)’ 또는 ‘대략(동/읍 중심)’ 배지를 붙여
   사용자가 어떤 좌표를 고르는지 알 수 있게 합니다. */

const ARCGIS_URL = "https://geocode.arcgis.com/arcgis/rest/services/World/GeocodeServer/findAddressCandidates";
const POSTCODE_SRC = "https://t1.kakaocdn.net/mapjsapi/bundle/postcode/prod/postcode.v2.js";
/* 예전 주소(t1.daumcdn.net)는 2026-12-20 종료 예정 → 새 주소 우선, 실패 시 예전 주소 */
const POSTCODE_SRC_FALLBACK = "https://t1.daumcdn.net/mapjsapi/bundle/postcode/prod/postcode.v2.js";

/* 건물·번지 단위로 볼 수 있는 ArcGIS 주소 유형 */
const PRECISE_TYPES = new Set(["PointAddress", "StreetAddress", "StreetInt", "POI"]);
const ADDR_TYPE_LABEL = {
  PointAddress: "건물·번지 지점",
  StreetAddress: "도로상 위치(건물 중심)",
  StreetInt: "도로 교차점",
  POI: "지명·시설물 위치",
  Postal: "우편번호 구역 중심",
  Locality: "동·읍면 중심",
  Subregion: "시·군 중심",
  Region: "시·도 중심",
};

/* 주소 유형 + 매칭 점수로 정확도 등급을 매깁니다.
   점수가 낮은 POI·지명은 건물 위치가 아닐 수 있어 ‘확인 필요’로 내립니다. */
function accuracyOf(addrType, score) {
  const value = Number(score) || 0;
  if (PRECISE_TYPES.has(addrType)) {
    if (value >= 90) return { kind: "precise", label: "정확 · 건물/번지" };
    return { kind: "check", label: "확인 필요 · 지도 확인" };
  }
  return { kind: "rough", label: "대략 · 동/읍 중심" };
}

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/* 다음 우편번호 스크립트는 버튼을 눌렀을 때만 받아 옵니다(초기 로딩 부담 없음). */
const POSTCODE_SOURCES = [POSTCODE_SRC, POSTCODE_SRC_FALLBACK];

function loadScriptOnce(src, timeoutMs = 8000) {
  return new Promise((resolve, reject) => {
    const script = document.createElement("script");
    script.src = src;
    script.async = true;
    let settled = false;
    const finish = (fn, value) => {
      if (settled) return;
      settled = true;
      script.onload = null;
      script.onerror = null;
      fn(value);
    };
    script.onload = () => finish(resolve);
    script.onerror = () => {
      script.remove();
      finish(reject, new Error(`스크립트를 불러오지 못했습니다: ${src}`));
    };
    setTimeout(() => {
      if (settled) return;
      script.remove();
      finish(reject, new Error(`스크립트 로딩 시간 초과: ${src}`));
    }, timeoutMs);
    document.head.appendChild(script);
  });
}

let postcodeLoader = null;
function loadDaumPostcode() {
  if (window.daum?.Postcode) return Promise.resolve(window.daum.Postcode);
  if (postcodeLoader) return postcodeLoader;
  postcodeLoader = (async () => {
    for (const src of POSTCODE_SOURCES) {
      try {
        await loadScriptOnce(src);
        if (window.daum?.Postcode) return window.daum.Postcode;
      } catch (error) {
        /* 다른 CDN 주소로 다시 시도 */
      }
    }
    postcodeLoader = null;
    throw new Error("도로명 검색을 불러오지 못했습니다.");
  })();
  return postcodeLoader;
}

/* 다음 우편번호는 500×500 고정 레이어로 들어오기 때문에,
   모달 폭(휴대폰 360px 등)에 맞게 100%로 늘려 잘리지 않게 합니다. */
function fitPostcodeLayer(host) {
  if (!host) return;
  const layer = host.querySelector(":scope > div") || host.firstElementChild;
  if (!layer) return;
  layer.style.width = "100%";
  layer.style.height = "100%";
  layer.style.minWidth = "0";
}

/* 검색어 정리: 괄호·층·호수와 ‘현장’ 같은 군더더기를 빼고도 검색합니다. */
function buildSearchQueries(raw) {
  const full = String(raw || "")
    .replace(/\([^)]*\)/g, " ")
    .replace(/[,，]/g, " ")
    .replace(/\s+/g, " ")
    .trim();

  const list = [];
  const push = (query, note) => {
    const value = String(query || "").replace(/\s+/g, " ").trim();
    if (!value) return;
    if (list.some((item) => item.query === value)) return;
    list.push({ query: value, note: note || "" });
  };

  // 주소가 아닌 군더더기 단어(현장·공사·근처 등) 제거
  const cleaned = full
    .replace(/(^|\s)(현장명|공사현장|현장|공사|근처|부근|맞은편|건너편|옆|앞|뒤편)(?=\s|$)/g, " ")
    .replace(/\s+/g, " ")
    .trim();

  push(cleaned || full, "");

  // 층·호수 같은 상세 정보 제거
  const noUnit = (cleaned || full)
    .replace(/지하\s*\d+\s*층?/g, " ")
    .replace(/\d+\s*층/g, " ")
    .replace(/\d+\s*호/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  push(noUnit, "층·호수 제외");

  // 마지막 번지(32, 30-2) 제거 → 도로명까지만
  const noHouse = noUnit.replace(/\s+\d+(-\d+)?$/, "");
  push(noHouse, "번지 뺀 검색 · 지도에서 확인");

  // ‘서울특별시 / 경기도’ 같은 시·도 접두 제거
  const noProvince = noHouse.replace(
    /^(서울|부산|대구|인천|광주|대전|울산|세종|경기|강원|충북|충남|전북|전남|경북|경남|제주)(특별시|광역시|특별자치시|특별자치도|도)?\s+/,
    ""
  );
  push(noProvince, "번지 뺀 검색 · 지도에서 확인");

  // 그래도 없으면 뒤에서 한 단어씩 줄여 동·읍·시 단위까지 (대략 위치)
  const words = noProvince.split(" ");
  while (words.length > 2) {
    words.pop();
    push(words.join(" "), "동·시 단위 대략 위치 · 지도에서 꼭 확인");
  }

  return list;
}

/* ① ArcGIS World Geocoder — 한국 건물·번지 단위 정밀 좌표 */
async function searchArcGIS(query, note = "") {
  try {
    const url =
      `${ARCGIS_URL}?f=json&countryCode=KOR&maxLocations=6&outFields=Match_addr,Addr_type` +
      `&outSR=4326&forStorage=false&langCode=ko&SingleLine=${encodeURIComponent(query)}`;
    const response = await fetch(url, { headers: { Accept: "application/json" } });
    if (!response.ok) return [];
    const payload = (await response.json()) || {};
    const candidates = Array.isArray(payload.candidates) ? payload.candidates : [];
    return candidates
      .filter((item) => Number.isFinite(item?.location?.x) && Number.isFinite(item?.location?.y))
      .map((item) => {
        const attrs = item.attributes || {};
        const addrType = String(attrs.Addr_type || "");
        const score = Number(item.score) || 0;
        const matchAddress = String(attrs.Match_addr || item.address || query).trim();
        const fullAddress = String(item.address || "").trim();
        const typeLabel = ADDR_TYPE_LABEL[addrType] || addrType || "주소";
        return {
          source: "arcgis",
          name: matchAddress,
          subtitle: [fullAddress && fullAddress !== matchAddress ? fullAddress : "", typeLabel, note]
            .filter(Boolean)
            .join(" · "),
          lat: Number(item.location.y),
          lon: Number(item.location.x),
          score,
          addrType,
          accuracy: accuracyOf(addrType, score),
        };
      })
      // 점수 낮은 지명(POI)은 다른 동네일 때가 많아 건물 주소로 쓰지 않습니다.
      .filter((item) => (item.addrType === "POI" ? Number(item.score) >= 95 : true));
  } catch (error) {
    return [];
  }
}

async function searchNominatim(query, note = "") {
  try {
    const url = `https://nominatim.openstreetmap.org/search?format=jsonv2&addressdetails=1&countrycodes=kr&limit=5&accept-language=ko&q=${encodeURIComponent(query)}`;
    const response = await fetch(url, { headers: { Accept: "application/json" } });
    if (!response.ok) return [];
    const list = (await response.json()) || [];
    return list.map((item) => ({
      source: "osm",
      name: item.name || (item.display_name || query).split(",")[0],
      subtitle: [item.display_name || query, note].filter(Boolean).join(" · "),
      lat: Number(item.lat),
      lon: Number(item.lon),
      score: 0,
      accuracy: { kind: "rough", label: "대략 · 도로/지번 추정" },
    }));
  } catch (error) {
    return [];
  }
}

async function searchPhoton(query, note = "") {
  try {
    const url = `https://photon.komoot.io/api/?q=${encodeURIComponent(query)}&limit=5`;
    const response = await fetch(url);
    if (!response.ok) return [];
    const payload = (await response.json()) || {};
    return (payload.features || [])
      .filter((feature) => {
        const code = feature?.properties?.countrycode;
        return !code || String(code).toUpperCase() === "KR";
      })
      .map((feature) => {
        const props = feature.properties || {};
        const coords = feature.geometry?.coordinates || [];
        const road = props.street ? `${props.street}${props.housenumber ? ` ${props.housenumber}` : ""}` : "";
        const parts = [props.name, road, props.district, props.city, props.state].filter(Boolean);
        return {
          source: "osm",
          name: props.name || road || props.city || query,
          subtitle: [Array.from(new Set(parts)).join(", ") || query, note].filter(Boolean).join(" · "),
          lat: Number(coords[1]),
          lon: Number(coords[0]),
          score: 0,
          accuracy: { kind: "rough", label: "대략 · 도로/지번 추정" },
        };
      });
  } catch (error) {
    return [];
  }
}

export async function geocode(rawQuery) {
  const queries = buildSearchQueries(rawQuery);
  if (!queries.length) return [];

  const seen = new Set();
  const results = [];
  const addAll = (items) => {
    let added = 0;
    for (const item of items || []) {
      if (!Number.isFinite(item.lat) || !Number.isFinite(item.lon)) continue;
      const key = `${item.lat.toFixed(4)},${item.lon.toFixed(4)}`;
      if (seen.has(key)) continue;
      seen.add(key);
      results.push(item);
      added += 1;
    }
    return added;
  };

  const hasPrecise = () => results.some((item) => item.accuracy?.kind === "precise");
  const isNoise = (item) => Number(item.score) > 0 && Number(item.score) < 70;

  // ① ArcGIS — 입력한 주소 그대로
  addAll(await searchArcGIS(queries[0].query, queries[0].note));

  // ② 정밀 결과가 없으면 층·호수 제거 / 번지 제거 검색어로 한 번 더
  if (!hasPrecise()) {
    for (const stage of queries.slice(1, 3)) {
      await sleep(120);
      addAll(await searchArcGIS(stage.query, stage.note));
      if (hasPrecise()) break;
    }
  }

  // ③ 정밀 결과가 없을 때 OpenStreetMap 보조 검색 (도로·동 단위 위치)
  if (!hasPrecise()) {
    // 입력한 도로명(예: 덕소로·삼청길)이 결과에 없으면 다른 곳일 수 있어 걸러냅니다.
    const roadTokens = Array.from(
      new Set((queries[0].query.match(/[가-힣A-Za-z0-9]+(?:로|길)\d*/g) || []).map((token) => token.replace(/\d+$/, "")))
    );
    const looksRelated = (item) =>
      item.source !== "osm" ||
      !roadTokens.length ||
      roadTokens.some((token) => `${item.name} ${item.subtitle}`.includes(token));

    addAll((await searchNominatim(queries[0].query, queries[0].note)).filter(looksRelated));
    if (!results.some((item) => item.source === "osm")) {
      for (const stage of queries.slice(0, 2)) {
        addAll((await searchPhoton(stage.query, stage.note)).filter(looksRelated));
        if (results.some((item) => item.source === "osm")) break;
      }
    }
    // 도로명까지만 남긴 검색어로 한 번 더 (공용 서버 예절: 요청 사이 간격)
    if (!results.some((item) => item.source === "osm")) {
      for (const stage of queries.slice(1)) {
        if (results.some((item) => item.source === "osm")) break;
        await sleep(450);
        addAll((await searchNominatim(stage.query, stage.note)).filter(looksRelated));
      }
    }
  }

  // ④ 정밀 결과가 충분히 높은 점수로 있으면 점수 낮은 동·시 단위 잡음은 정리
  const bestPreciseScore = results
    .filter((item) => item.accuracy?.kind === "precise")
    .reduce((max, item) => Math.max(max, Number(item.score) || 0), 0);

  let final = results;
  if (bestPreciseScore >= 90) {
    final = results.filter((item) =>
      item.accuracy?.kind === "precise" ? Number(item.score) >= 70 : Number(item.score) >= 90
    );
  }
  final = final.filter((item) => !isNoise(item));

  // 정확한 결과 → 확인 필요 → 대략 순으로 정렬 (같은 등급끼리는 원래 순서 유지)
  const rank = { precise: 0, check: 1, rough: 2 };
  final = final
    .map((item, index) => ({ item, index }))
    .sort((a, b) => {
      const diff = (rank[a.item.accuracy?.kind] ?? 2) - (rank[b.item.accuracy?.kind] ?? 2);
      return diff !== 0 ? diff : a.index - b.index;
    })
    .map((entry) => entry.item);

  return final.slice(0, 6);
}

/* 현장 카드의 ‘모집중’ 램프 토글 — 누르면 바로 Firestore(sites.recruiting)에 저장합니다.
   권한: 관리자와 그 현장의 팀장(leaderUid === 내 uid, 일반 팀원 포함)만.
   권한이 없으면 잠금 표시(aria-disabled)로 두고, 눌러도 저장하지 않고 안내 토스트만 보여 줍니다. */
const LOCK_ICON = `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="5" y="10.5" width="14" height="9.5" rx="2"/><path d="M8 10.5V7.5a4 4 0 0 1 8 0v3"/></svg>`;

function recruitingLockedMessage(site) {
  return `${site.leaderName ? `${site.leaderName} 팀장` : "이 현장의 팀장"}과 관리자만 ‘${site.name}’ 현장의 모집중을 바꿀 수 있습니다.`;
}

function recruitingButton(site, ctx) {
  const on = site.recruiting === true;
  const allowed = canToggleRecruiting(ctx, site);
  const button = el(
    "button",
    {
      class: `lamp-toggle ${on ? "is-on" : ""} ${allowed ? "" : "is-locked"}`.trim(),
      type: "button",
      role: "switch",
      "aria-checked": on ? "true" : "false",
      "aria-disabled": allowed ? null : "true",
      "aria-label": `${site.name} 모집중 ${on ? "켜짐" : "꺼짐"}${allowed ? "" : " (잠김)"}`,
      "data-site-id": site.id,
      title: allowed
        ? on
          ? "모집중 — 누르면 모집 완료로 끕니다"
          : "모집 완료 — 누르면 모집중으로 켭니다"
        : "이 현장의 팀장과 관리자만 모집중 상태를 바꿀 수 있습니다",
    },
    allowed ? null : el("span", { class: "lamp-toggle__lock", html: LOCK_ICON, "aria-hidden": "true" }),
    el("span", { class: "lamp-toggle__lamp", "aria-hidden": "true" }),
    "모집중"
  );
  button.addEventListener("click", () => {
    if (!canToggleRecruiting(ctx, site)) {
      toast(recruitingLockedMessage(site), "error");
      return;
    }
    toggleRecruiting(site, button, ctx);
  });
  return button;
}

function applyRecruitingButton(button, site, ctx) {
  const on = site.recruiting === true;
  const allowed = canToggleRecruiting(ctx, site);
  button.classList.toggle("is-on", on);
  button.setAttribute("aria-checked", on ? "true" : "false");
  button.setAttribute("aria-label", `${site.name} 모집중 ${on ? "켜짐" : "꺼짐"}${allowed ? "" : " (잠김)"}`);
  button.title = allowed
    ? on
      ? "모집중 — 누르면 모집 완료로 끕니다"
      : "모집 완료 — 누르면 모집중으로 켭니다"
    : "이 현장의 팀장과 관리자만 모집중 상태를 바꿀 수 있습니다";
}

async function toggleRecruiting(site, button, ctx) {
  if (button.dataset.busy === "true") return;
  if (!canToggleRecruiting(ctx, site)) {
    toast(recruitingLockedMessage(site), "error");
    return;
  }
  const before = site.recruiting === true;
  const next = !before;
  /* 화면에 먼저 반영하고, 저장이 실패하면 되돌립니다. */
  site.recruiting = next;
  applyRecruitingButton(button, site, ctx);
  button.dataset.busy = "true";
  try {
    await data.setSiteRecruiting(site.id, next);
    toast(next ? `‘${site.name}’ 현장을 모집중으로 켰습니다.` : `‘${site.name}’ 현장 모집을 마쳤습니다.`);
    /* 현장 탭에서 바꾼 것은 확인한 것으로 처리하고, 다른 탭 배지 숫자도 바로 맞춥니다. */
    ctx.refreshBadges?.();
  } catch (error) {
    site.recruiting = before;
    applyRecruitingButton(button, site, ctx);
    toast(data.errorMessage(error), "error");
  } finally {
    delete button.dataset.busy;
  }
}

function siteStatus(site, today) {
  if (!site.active) return { kind: "off", label: "종료" };
  if (site.startDate && site.startDate > today) return { kind: "soon", label: "예정" };
  if (site.endDate && site.endDate < today) return { kind: "off", label: "기간 만료" };
  return { kind: "on", label: "진행 중" };
}

function sitePeriod(site) {
  if (!site.startDate && !site.endDate) return "기간 미정";
  return `${site.startDate || "?"} ~ ${site.endDate || "?"}`;
}
