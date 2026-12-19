/* =========================================================================
   UI 유틸 — DOM 헬퍼, 토스트, 모달, 확인창, CSV
   ========================================================================= */

export const $ = (sel, root = document) => root.querySelector(sel);
export const $$ = (sel, root = document) => Array.from(root.querySelectorAll(sel));

/** HTML 이스케이프 */
export function esc(value) {
  return String(value ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

export function el(tag, attrs = {}, ...children) {
  const node = document.createElement(tag);
  for (const [key, value] of Object.entries(attrs || {})) {
    if (value == null || value === false) continue;
    if (key === "class") node.className = value;
    else if (key === "dataset") Object.assign(node.dataset, value);
    else if (key === "html") node.innerHTML = value;
    else if (key.startsWith("on") && typeof value === "function") {
      node.addEventListener(key.slice(2).toLowerCase(), value);
    } else node.setAttribute(key, value === true ? "" : value);
  }
  for (const child of children.flat()) {
    if (child == null || child === false) continue;
    node.append(child instanceof Node ? child : document.createTextNode(String(child)));
  }
  return node;
}

/* ---------------- 토스트 ---------------- */

let toastTimer = null;
export function toast(message, kind = "ok") {
  let box = $("#toast");
  if (!box) {
    box = el("div", { id: "toast", class: "toast", role: "status", "aria-live": "polite" });
    document.body.appendChild(box);
  }
  box.className = `toast toast--${kind} is-show`;
  box.textContent = message;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => {
    box.classList.remove("is-show");
  }, kind === "error" ? 4200 : 2600);
}

/* ---------------- 모달 ---------------- */

let modalStack = [];

/**
 * openModal({ title, subtitle, body(HTMLElement|string), actions:[{label, kind, onClick(close), keepOpen}] , size })
 * @returns {{close:Function, root:HTMLElement, body:HTMLElement}}
 */
export function openModal({ title = "", subtitle = "", body = "", actions = [], size = "" } = {}) {
  const backdrop = el("div", { class: "modal-backdrop" });
  const sheet = el("div", { class: `modal ${size ? `modal--${size}` : ""}`, role: "dialog", "aria-modal": "true", tabindex: "-1" });
  const head = el(
    "div",
    { class: "modal__head" },
    el("div", {}, el("h2", { class: "modal__title" }, title), subtitle ? el("p", { class: "modal__sub" }, subtitle) : null),
    el("button", { class: "icon-btn", type: "button", "aria-label": "닫기", html: "✕" })
  );
  const bodyEl = el("div", { class: "modal__body" });
  if (typeof body === "string") bodyEl.innerHTML = body;
  else if (body) bodyEl.append(body);

  const foot = el("div", { class: "modal__foot" });
  const api = {
    root: sheet,
    body: bodyEl,
    close() {
      backdrop.remove();
      document.body.classList.remove("modal-open");
      modalStack = modalStack.filter((m) => m !== api);
    },
  };

  head.querySelector(".icon-btn").addEventListener("click", () => api.close());
  backdrop.addEventListener("click", (event) => {
    if (event.target === backdrop) api.close();
  });

  for (const action of actions) {
    const btn = el(
      "button",
      { type: "button", class: `btn ${action.kind === "primary" ? "btn--primary" : action.kind === "danger" ? "btn--danger" : "btn--ghost"}` },
      action.label
    );
    btn.addEventListener("click", async () => {
      if (!action.onClick) return api.close();
      btn.disabled = true;
      try {
        const result = await action.onClick(api);
        if (result !== false && !action.keepOpen) api.close();
      } catch (error) {
        toast(error?.message || "처리 중 문제가 발생했습니다.", "error");
      } finally {
        btn.disabled = false;
      }
    });
    foot.append(btn);
  }

  sheet.append(head, bodyEl);
  if (actions.length) sheet.append(foot);
  backdrop.append(sheet);
  document.body.appendChild(backdrop);
  document.body.classList.add("modal-open");
  modalStack.push(api);

  // 첫 입력 요소에 포커스. 입력이 없으면 닫기 버튼 대신 창 자체에 둡니다(닫기 버튼에 초점 테두리가 남지 않게).
  setTimeout(() => {
    const field = sheet.querySelector("input:not([type=hidden]), select, textarea");
    (field || sheet).focus({ preventScroll: true });
  }, 40);

  return api;
}

export function confirmDialog({ title, message, confirmLabel = "확인", cancelLabel = "취소", danger = false }) {
  return new Promise((resolve) => {
    const modal = openModal({
      title,
      body: el("p", { class: "modal__text" }, message),
      actions: [
        { label: cancelLabel, kind: "ghost", onClick: () => resolve(false) },
        {
          label: confirmLabel,
          kind: danger ? "danger" : "primary",
          onClick: (api) => {
            resolve(true);
            api.close();
          },
        },
      ],
    });
    modal.root.addEventListener("modal:forceclose", () => resolve(false));
    // 닫기(X, 배경 클릭) 시 false 처리
    const observer = new MutationObserver(() => {
      if (!document.body.contains(modal.root)) {
        observer.disconnect();
        resolve(false);
      }
    });
    observer.observe(document.body, { childList: true });
  });
}

export function loadingBlock(text = "불러오는 중…") {
  return el("div", { class: "loading" }, el("span", { class: "spinner" }), el("span", {}, text));
}

export function emptyBlock(icon, title, text = "") {
  return el(
    "div",
    { class: "empty" },
    el("div", { class: "empty__icon", html: icon }),
    el("p", { class: "empty__title" }, title),
    text ? el("p", { class: "empty__text" }, text) : null
  );
}

/* ---------------- 폼 헬퍼 ---------------- */

/** 폼 HTML에서 값 읽기: <input name="..."> */
export function formValues(root) {
  const data = {};
  for (const field of $$("input[name], select[name], textarea[name]", root)) {
    if (field.type === "checkbox") {
      if (field.dataset.multi === "true") {
        data[field.name] = data[field.name] || [];
        if (field.checked) data[field.name].push(field.value);
      } else {
        data[field.name] = field.checked;
      }
    } else {
      data[field.name] = field.value.trim();
    }
  }
  return data;
}

/** 숫자 입력값 안전 변환 */
export function num(value, fallback = 0) {
  const n = Number(String(value ?? "").replace(/[,\s원]/g, ""));
  return Number.isFinite(n) ? n : fallback;
}

/* ---------------- CSV ---------------- */

/** 간단한 CSV 파서 (따옴표, 쉼표, 탭 지원) */
export function parseDelimited(text) {
  const rows = [];
  let row = [];
  let cell = "";
  let quoted = false;
  const src = String(text ?? "").replace(/\r\n?/g, "\n");

  for (let i = 0; i < src.length; i += 1) {
    const ch = src[i];
    if (quoted) {
      if (ch === '"') {
        if (src[i + 1] === '"') {
          cell += '"';
          i += 1;
        } else quoted = false;
      } else cell += ch;
      continue;
    }
    if (ch === '"') {
      quoted = true;
    } else if (ch === "," || ch === "\t") {
      row.push(cell.trim());
      cell = "";
    } else if (ch === "\n") {
      row.push(cell.trim());
      if (row.some((c) => c !== "")) rows.push(row);
      row = [];
      cell = "";
    } else cell += ch;
  }
  row.push(cell.trim());
  if (row.some((c) => c !== "")) rows.push(row);
  return rows;
}

export function downloadText(filename, text, type = "text/csv;charset=utf-8") {
  const blob = new Blob(["\ufeff", text], { type });
  const url = URL.createObjectURL(blob);
  const a = el("a", { href: url, download: filename });
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1500);
}

export function toCsv(rows) {
  return rows
    .map((row) =>
      row
        .map((cell) => {
          const value = String(cell ?? "");
          return /[",\n]/.test(value) ? `"${value.replace(/"/g, '""')}"` : value;
        })
        .join(",")
    )
    .join("\n");
}

/* ---------------- 아이콘 (인라인 SVG) ---------------- */

export const icons = {
  clock: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"><circle cx="12" cy="12" r="9"/><path d="M12 7.5V12l3 2"/></svg>`,
  calendar: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"><rect x="3.5" y="5" width="17" height="16" rx="3"/><path d="M8 3v4M16 3v4M3.5 10h17"/></svg>`,
  pin: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"><path d="M12 21s7-6.1 7-11a7 7 0 1 0-14 0c0 4.9 7 11 7 11Z"/><circle cx="12" cy="10" r="2.6"/></svg>`,
  users: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"><circle cx="9" cy="8.5" r="3.5"/><path d="M2.8 20c.6-3.6 3.2-6 6.2-6s5.6 2.4 6.2 6"/><path d="M16.5 5.4a3.4 3.4 0 0 1 0 6.4M18 14.4c2 .7 3.4 2.6 3.8 5.3"/></svg>`,
  wallet: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"><rect x="3" y="6" width="18" height="13" rx="3.2"/><path d="M3 10h18"/><circle cx="16.5" cy="14.5" r="1.2" fill="currentColor" stroke="none"/></svg>`,
  user: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"><circle cx="12" cy="8" r="3.6"/><path d="M4.5 20c.7-3.8 3.8-6 7.5-6s6.8 2.2 7.5 6"/></svg>`,
  walk: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"><circle cx="13" cy="4.5" r="1.8"/><path d="M10 20l2-4.5-2-3 1-4 3 3 3 .8M12 15.5 9 20"/></svg>`,
  route: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"><circle cx="6" cy="6" r="2.6"/><circle cx="18" cy="18" r="2.6"/><path d="M8.6 6h4.4a3 3 0 0 1 0 6h-2a3 3 0 0 0 0 6h4.4"/></svg>`,
  plus: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M12 5v14M5 12h14"/></svg>`,
  logout: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"><path d="M15 4h3.5A2.5 2.5 0 0 1 21 6.5v11A2.5 2.5 0 0 1 18.5 20H15"/><path d="M10 8l-4 4 4 4M6 12h9"/></svg>`,
  warn: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"><path d="M12 3.8 21 19.5H3L12 3.8Z"/><path d="M12 9.5v4M12 16.5v.1"/></svg>`,
  check: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M4.5 12.5 9 17l10.5-10.5"/></svg>`,
  share: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><circle cx="17.5" cy="5.5" r="2.6"/><circle cx="6" cy="12" r="2.6"/><circle cx="17.5" cy="18.5" r="2.6"/><path d="M8.3 10.7l6.9-3.9M8.3 13.3l6.9 3.9"/></svg>`,
  copy: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><rect x="9" y="9" width="11" height="11" rx="2.4"/><path d="M15 5.4A2.4 2.4 0 0 0 12.6 4H6.4A2.4 2.4 0 0 0 4 6.4v6.2A2.4 2.4 0 0 0 5.4 15"/></svg>`,
  chevronLeft: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"><path d="M15 4.5 7.8 12 15 19.5"/></svg>`,
  chevronRight: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"><path d="M9 4.5 16.2 12 9 19.5"/></svg>`,
  notice: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M4 10v4h3l7 4V6l-7 4H4Z"/><path d="M7 14v4.5"/><path d="M17.5 9.2a4 4 0 0 1 0 5.6"/></svg>`,
  doc: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M7 3.5h7l4 4V19a1.5 1.5 0 0 1-1.5 1.5h-9.5A1.5 1.5 0 0 1 5.5 19V5A1.5 1.5 0 0 1 7 3.5Z"/><path d="M14 3.5V8h4"/><path d="M8.5 12h7M8.5 15.5h7"/></svg>`,
};
