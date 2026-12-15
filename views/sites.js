/* =========================================================================
   화면: 현장 관리 (관리자)
   ========================================================================= */

import * as data from "../lib/data.js";
import * as calc from "../lib/calc.js";
import * as geo from "../lib/geo.js";
import * as ui from "../lib/ui.js";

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

  const sites = ctx.sites;
  const members = ctx.members;
  const today = calc.dayKey(new Date());

  const header = el(
    "div",
    { class: "section-head" },
    el("div", {}, el("h2", { class: "screen-title" }, "현장 관리"), el("p", { class: "screen-sub" }, `${sites.filter((s) => s.active).length}개 진행 현장`)),
    el(
      "button",
      { class: "btn btn--primary btn--sm btn--inline", type: "button", onclick: () => openSiteForm(null) },
      el("span", { class: "btn__icon", html: icons.plus }),
      "현장 추가"
    )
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
      el("p", { class: "site-card__crew" }, assignedNames.length ? `근무자: ${assignedNames.join(", ")}` : "근무자: 전체 (배정 없음)"),
      el(
        "div",
        { class: "site-card__actions" },
        site.lat != null
          ? el(
              "a",
              { class: "link-pill", href: calc.kakaoMapLink(site.lat, site.lng, site.name), target: "_blank", rel: "noopener" },
              "지도 보기"
            )
          : null,
        el("button", { class: "text-btn", type: "button", onclick: () => openSiteForm(site) }, "수정"),
        el(
          "button",
          { class: "text-btn text-btn--danger", type: "button", onclick: () => removeSite(site) },
          "삭제"
        )
      )
    );
    list.append(card);
  }

  root.replaceChildren(header, list, el("p", { class: "footnote" }, "현장을 삭제해도 지난 출퇴근 기록은 현장명과 함께 그대로 남습니다."));

  /* ---------------- 현장 등록/수정 ---------------- */

  function openSiteForm(site) {
    const isEdit = Boolean(site);
    const body = el("div", {});
    body.innerHTML = `
      <div class="field-grid">
        <label class="field field--full">
          <span class="field__label">현장명 *</span>
          <input class="field__input" name="name" type="text" value="${esc(site?.name || "")}" placeholder="예: 삼청동 30-2 현장" required />
        </label>
        <label class="field field--full">
          <span class="field__label">주소</span>
          <div class="input-with-btn">
            <input class="field__input" name="address" type="text" value="${esc(site?.address || "")}" placeholder="예: 서울 종로구 삼청동 30-2" />
            <button class="btn btn--soft btn--sm" type="button" id="geocode-btn">주소로 좌표 찾기</button>
          </div>
        </label>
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
      </div>
      <div class="field field--full">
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

    body.querySelector("#geocode-btn").addEventListener("click", async (event) => {
      const button = event.currentTarget;
      const address = body.querySelector('[name="address"]').value.trim();
      const name = body.querySelector('[name="name"]').value.trim();
      const queryText = address || name;
      if (!queryText) {
        toast("주소를 먼저 입력해 주세요.", "error");
        return;
      }
      button.disabled = true;
      button.textContent = "검색 중…";
      try {
        const results = await geocode(queryText);
        const box = body.querySelector("#geocode-results");
        if (!results.length) {
          box.replaceChildren(
            el(
              "div",
              { class: "inline-warn" },
              el("p", {}, "주소를 찾지 못했습니다."),
              el("p", {}, "예: 성북구 월계로 32 처럼 구·동 이름이나 도로명까지만 넣어 보세요."),
              el("p", {}, "현장에 계시면 위의 ‘현재 위치로 좌표 넣기’가 가장 정확합니다.")
            )
          );
        } else {
          box.replaceChildren(
            el("p", { class: "field__label" }, "검색 결과 — 선택하면 좌표가 들어갑니다"),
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
                      body.querySelector('[name="lat"]').value = Number(item.lat).toFixed(6);
                      body.querySelector('[name="lng"]').value = Number(item.lon).toFixed(6);
                      if (!body.querySelector('[name="address"]').value.trim()) {
                        body.querySelector('[name="address"]').value = item.display_name;
                      }
                      updateMapLinks();
                      toast("좌표를 입력했습니다.");
                    },
                  },
                  el("strong", {}, item.name || item.display_name.split(",")[0]),
                  el("span", { class: "muted small" }, item.display_name),
                  item.note ? el("span", { class: "muted small" }, `· ${item.note}`) : null,
                  el("span", { class: "badge" }, `${Number(item.lat).toFixed(5)}, ${Number(item.lon).toFixed(5)}`)
                )
              )
            )
          );
        }
      } catch (error) {
        toast("주소 검색에 실패했습니다. 네트워크를 확인하거나 좌표를 직접 입력해 주세요.", "error");
      } finally {
        button.disabled = false;
        button.textContent = "주소로 좌표 찾기";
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
            const payload = {
              ...values,
              lat: values.lat === "" ? null : Number(values.lat),
              lng: values.lng === "" ? null : Number(values.lng),
              radius: Number(values.radius) || 200,
              active: values.active !== false,
              memberUids: values.memberUids || [],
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
      ctx.refresh();
    } catch (error) {
      toast(data.errorMessage(error), "error");
    }
  }
}

/* ---------------- 주소 → 좌표 (OpenStreetMap Nominatim + Photon) ----------------
   무료 지도 데이터는 한국의 상세 번지·건물·층 정보가 거의 없습니다.
   그래서 ① 입력한 주소 그대로 → ② Photon(다른 검색 엔진) → ③ 번지·층·호수를 뺀
   도로명/동 단위 순서로 자동 재검색해서, 하나라도 좌표를 찾아 줍니다. */

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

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

  push(full, "");

  // 층·호수 같은 상세 정보 제거
  const noUnit = full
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

async function searchNominatim(query, note = "") {
  try {
    const url = `https://nominatim.openstreetmap.org/search?format=jsonv2&addressdetails=1&countrycodes=kr&limit=5&accept-language=ko&q=${encodeURIComponent(query)}`;
    const response = await fetch(url, { headers: { Accept: "application/json" } });
    if (!response.ok) return [];
    const list = (await response.json()) || [];
    return list.map((item) => ({
      name: item.name || (item.display_name || query).split(",")[0],
      display_name: item.display_name || query,
      lat: Number(item.lat),
      lon: Number(item.lon),
      note,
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
          name: props.name || road || props.city || query,
          display_name: Array.from(new Set(parts)).join(", ") || query,
          lat: Number(coords[1]),
          lon: Number(coords[0]),
          note,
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

  // ① 입력한 주소 그대로 — Nominatim
  addAll(await searchNominatim(queries[0].query, queries[0].note));

  // ② 그래도 없으면 Photon (지명·POI·도로를 잘 찾음)
  if (!results.length) {
    for (const stage of queries.slice(0, 2)) {
      addAll(await searchPhoton(stage.query, stage.note));
      if (results.length) break;
    }
  }

  // ③ 단계적으로 단순화한 검색어로 Nominatim 재시도 (공용 서버 예절: 요청 사이 간격)
  for (const stage of queries.slice(1)) {
    if (results.length >= 5) break;
    await sleep(450);
    addAll(await searchNominatim(stage.query, stage.note));
    if (results.length) break;
  }

  return results.slice(0, 6);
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
