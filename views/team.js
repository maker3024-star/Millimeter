/* =========================================================================
   화면: 팀원 관리 (관리자)
   - 명단은 Firestore users 컬렉션에서 읽습니다. (코드에 이름을 고정하지 않음)
   - 신규 팀원: 로그인 계정(이메일+초기 비밀번호)까지 함께 생성
   - 일괄 등록: CSV/텍스트 붙여넣기
   ========================================================================= */

import * as data from "../lib/data.js";
import * as calc from "../lib/calc.js";
import * as ui from "../lib/ui.js";
import { SEED_MEMBERS_CSV } from "../firebase-config.js";

const { el, esc, icons, toast } = ui;

const IMPORT_HEADER = ["이름", "이메일", "권한", "일당", "연락처", "비상연락처", "은행명", "예금주", "계좌번호", "특이사항"];

export async function renderTeam(root, ctx) {
  const token = root.dataset.token;
  const alive = () => root.dataset.token === token && document.body.contains(root);

  root.replaceChildren(ui.loadingBlock("팀원 목록을 불러오는 중…"));
  try {
    await ctx.reloadMembers();
  } catch (error) {
    if (!alive()) return;
    root.replaceChildren(el("div", { class: "inline-error" }, data.errorMessage(error)));
    return;
  }
  if (!alive()) return;

  const members = ctx.members;
  const admins = members.filter((m) => m.role === "admin").length;

  const header = el(
    "div",
    { class: "section-head" },
    el(
      "div",
      {},
      el("h2", { class: "screen-title" }, "팀원 관리"),
      el("p", { class: "screen-sub" }, `총 ${members.length}명 · 관리자 ${admins}명`)
    ),
    el(
      "button",
      { class: "btn btn--primary btn--sm btn--inline", type: "button", onclick: () => openMemberForm(null) },
      el("span", { class: "btn__icon", html: icons.plus }),
      "팀원 추가"
    )
  );

  const tools = el(
    "div",
    { class: "tool-row" },
    el("button", { class: "btn btn--soft btn--sm", type: "button", onclick: openBulkImport }, "일괄 등록 (붙여넣기)"),
    el("button", { class: "btn btn--ghost btn--sm", type: "button", onclick: exportMembers }, "CSV 내려받기")
  );

  const list = el("div", { class: "stack" });
  if (!members.length) {
    list.append(ui.emptyBlock(icons.users, "등록된 팀원이 없습니다", "‘팀원 추가’ 또는 ‘일괄 등록’으로 명단을 채워 주세요."));
  }

  for (const member of members) {
    const isMe = member.uid === ctx.profile.uid;
    const card = el(
      "article",
      { class: "card member-card" },
      el(
        "div",
        { class: "member-card__head" },
        el("span", { class: "avatar", "aria-hidden": "true" }, member.name.slice(0, 1)),
        el(
          "div",
          { class: "member-card__id" },
          el("strong", {}, member.name, isMe ? el("span", { class: "muted small" }, " (나)") : null),
          el("span", { class: "muted small" }, member.email || "이메일 없음")
        ),
        el("span", { class: `pill ${member.role === "admin" ? "pill--admin" : "pill--member"}` }, member.role === "admin" ? "관리자" : "팀원")
      ),
      el(
        "div",
        { class: "member-meta" },
        el("span", { class: "member-meta__wage" }, `일당 ${calc.fmtWon(member.dailyWage)}`),
        member.phone ? el("span", {}, member.phone) : null,
        member.emergencyContact ? el("span", {}, `비상 ${member.emergencyContact}`) : null,
        member.bankName || member.accountNumber
          ? el(
              "span",
              { class: "member-meta__account" },
              `${member.bankName} ${member.accountNumber}${member.accountHolder ? ` (${member.accountHolder})` : ""}`
            )
          : null
      ),
      member.notes ? el("p", { class: "site-card__notes" }, member.notes) : null,
      el(
        "div",
        { class: "member-card__actions" },
        el("button", { class: "text-btn", type: "button", onclick: () => openMemberForm(member) }, "수정"),
        el("button", { class: "text-btn", type: "button", onclick: () => sendReset(member) }, "비밀번호 재설정"),
        !isMe
          ? el("button", { class: "text-btn text-btn--danger", type: "button", onclick: () => removeMember(member) }, "삭제")
          : null
      )
    );
    list.append(card);
  }

  root.replaceChildren(
    header,
    tools,
    list,
    el(
      "p",
      { class: "footnote" },
      "팀원이 로그인하려면 이메일 계정(비밀번호)이 함께 있어야 합니다. 일괄 등록 시 ‘로그인 계정도 함께 만들기’를 켜면 초기 비밀번호로 계정이 생성됩니다."
    )
  );

  /* ---------------- 추가/수정 폼 ---------------- */

  function openMemberForm(member) {
    const isEdit = Boolean(member);
    const body = el("div", { class: "field-grid" });
    body.innerHTML = `
      <label class="field field--full">
        <span class="field__label">이름 *</span>
        <input class="field__input" name="name" type="text" value="${esc(member?.name || "")}" placeholder="예: 이호영" />
      </label>
      <label class="field field--full">
        <span class="field__label">이메일 (로그인 ID)</span>
        <input class="field__input" name="email" type="email" inputmode="email" value="${esc(member?.email || "")}" placeholder="name@example.com" ${isEdit ? "" : ""} />
      </label>
      ${
        isEdit
          ? ""
          : `<label class="field field--full">
              <span class="field__label">초기 비밀번호 (6자 이상)</span>
              <input class="field__input" name="password" type="text" value="" placeholder="팀원에게 알려줄 임시 비밀번호" />
             </label>
             <label class="switch field--full">
               <input type="checkbox" name="makeAccount" checked />
               <span>로그인 계정도 함께 만들기 (이메일 + 비밀번호 필요)</span>
             </label>`
      }
      <label class="field">
        <span class="field__label">권한</span>
        <select class="field__input" name="role">
          <option value="member" ${member?.role !== "admin" ? "selected" : ""}>일반 팀원</option>
          <option value="admin" ${member?.role === "admin" ? "selected" : ""}>관리자</option>
        </select>
      </label>
      <label class="field">
        <span class="field__label">일당 (원)</span>
        <input class="field__input" name="dailyWage" type="number" step="10000" min="0" value="${member?.dailyWage ?? 300000}" />
      </label>
      <label class="field">
        <span class="field__label">연락처</span>
        <input class="field__input" name="phone" type="tel" inputmode="tel" value="${esc(member?.phone || "")}" placeholder="010-0000-0000" />
      </label>
      <label class="field">
        <span class="field__label">비상연락처</span>
        <input class="field__input" name="emergencyContact" type="tel" inputmode="tel" value="${esc(member?.emergencyContact || "")}" placeholder="가족 연락처" />
      </label>
      <label class="field">
        <span class="field__label">은행명</span>
        <input class="field__input" name="bankName" type="text" value="${esc(member?.bankName || "")}" placeholder="예: 국민은행" />
      </label>
      <label class="field">
        <span class="field__label">예금주</span>
        <input class="field__input" name="accountHolder" type="text" value="${esc(member?.accountHolder || "")}" placeholder="예금주 이름" />
      </label>
      <label class="field field--full">
        <span class="field__label">계좌번호</span>
        <input class="field__input" name="accountNumber" type="text" inputmode="numeric" value="${esc(member?.accountNumber || "")}" placeholder="000-0000-0000" />
      </label>
      <label class="field field--full">
        <span class="field__label">개인별 특이사항</span>
        <textarea class="field__input field__input--area" name="notes" rows="3" placeholder="예: 장비 운전 가능, 오전 7시 출근 선호">${esc(member?.notes || "")}</textarea>
      </label>
      ${
        isEdit
          ? `<label class="switch field--full">
               <input type="checkbox" name="active" ${member.active !== false ? "checked" : ""} />
               <span>사용 중 (끄면 목록에서 숨김 — 기록은 유지)</span>
             </label>`
          : ""
      }
    `;

    ui.openModal({
      title: isEdit ? "팀원 수정" : "팀원 추가",
      subtitle: isEdit ? "일당·개인정보·권한을 수정합니다." : "로그인 계정을 함께 만들 수 있습니다.",
      size: "wide",
      body,
      actions: [
        { label: "취소", kind: "ghost" },
        {
          label: isEdit ? "저장" : "추가",
          kind: "primary",
          onClick: async (api) => {
            const values = ui.formValues(api.body);
            if (!values.name) {
              toast("이름을 입력해 주세요.", "error");
              return false;
            }
            if (!isEdit && values.makeAccount) {
              if (!values.email) {
                toast("로그인 계정을 만들려면 이메일이 필요합니다.", "error");
                return false;
              }
              if (!values.password || values.password.length < 6) {
                toast("초기 비밀번호는 6자 이상이어야 합니다.", "error");
                return false;
              }
            }
            try {
              if (isEdit) {
                await data.saveMember(values, member.uid);
                toast("팀원 정보를 수정했습니다.");
              } else if (values.makeAccount) {
                await data.createMemberAccount({
                  email: values.email,
                  password: values.password,
                  profile: values,
                });
                toast(`${values.name} 팀원의 로그인 계정을 만들었습니다.`);
              } else {
                const ok = await ui.confirmDialog({
                  title: "로그인 계정 없이 추가",
                  message: "명단에는 추가되지만 로그인 계정(이메일+비밀번호)이 없어 실제로 앱을 쓸 수는 없습니다. 계속할까요?",
                  confirmLabel: "추가",
                });
                if (!ok) return false;
                await data.createMemberDoc(values);
                toast("명단에 추가했습니다. 로그인 계정은 나중에 만들 수 없으니 ‘수정’에서 확인하세요.");
              }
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

  /* ---------------- 일괄 등록 ---------------- */

  function openBulkImport() {
    const body = el("div", {});
    body.innerHTML = `
      <p class="modal__text">엑셀/스프레드시트에서 복사해 붙여넣거나 CSV 파일을 선택하세요. 첫 줄은 머리글이어도 되고 아니어도 됩니다.</p>
      <p class="muted small">열 순서: ${IMPORT_HEADER.join(", ")}</p>
      <label class="field field--full">
        <span class="field__label">CSV 파일 선택 (선택 사항)</span>
        <input class="field__input" type="file" id="bulk-file" accept=".csv,text/csv,text/plain" />
      </label>
      <label class="field field--full">
        <span class="field__label">명단 붙여넣기</span>
        <textarea class="field__input field__input--area field__input--mono" name="bulk" rows="8" placeholder="이름,이메일,권한,일당,연락처,비상연락처,은행명,예금주,계좌번호,특이사항">${esc(SEED_MEMBERS_CSV)}</textarea>
      </label>
      <label class="field">
        <span class="field__label">공통 초기 비밀번호 (6자 이상)</span>
        <input class="field__input" name="password" type="text" placeholder="예: mm123456" />
      </label>
      <label class="switch">
        <input type="checkbox" name="makeAccounts" checked />
        <span>이메일이 있는 팀원은 로그인 계정도 함께 만들기</span>
      </label>
      <div id="bulk-preview" class="bulk-preview"></div>
    `;

    const textarea = body.querySelector('[name="bulk"]');
    const preview = body.querySelector("#bulk-preview");

    const refreshPreview = () => {
      const rows = parseBulk(textarea.value);
      if (!rows.length) {
        preview.replaceChildren(el("p", { class: "muted small" }, "붙여넣으면 미리보기가 표시됩니다."));
        return;
      }
      preview.replaceChildren(
        el("p", { class: "field__label" }, `미리보기 ${rows.length}명`),
        el(
          "div",
          { class: "bulk-table" },
          rows.slice(0, 12).map((row) =>
            el(
              "div",
              { class: "bulk-table__row" },
              el("strong", {}, row.name || "(이름 없음)"),
              el("span", { class: "muted small" }, row.email || "이메일 없음"),
              el("span", { class: "badge" }, row.role === "admin" ? "관리자" : "팀원"),
              el("span", { class: "muted small" }, calc.fmtWon(row.dailyWage))
            )
          ),
          rows.length > 12 ? el("p", { class: "muted small" }, `외 ${rows.length - 12}명`) : null
        )
      );
    };
    textarea.addEventListener("input", refreshPreview);
    refreshPreview();

    body.querySelector("#bulk-file").addEventListener("change", async (event) => {
      const file = event.target.files?.[0];
      if (!file) return;
      try {
        const text = await file.text();
        textarea.value = text.replace(/^\ufeff/, "");
        refreshPreview();
        toast(`${file.name} 파일을 불러왔습니다.`);
      } catch (error) {
        toast("파일을 읽지 못했습니다. 파일을 직접 열어 내용을 붙여넣어 주세요.", "error");
      }
    });

    ui.openModal({
      title: "팀원 일괄 등록",
      subtitle: "여러 명을 한 번에 추가합니다.",
      size: "wide",
      body,
      actions: [
        { label: "취소", kind: "ghost" },
        {
          label: "등록",
          kind: "primary",
          keepOpen: true,
          onClick: async (api) => {
            const rows = parseBulk(api.body.querySelector('[name="bulk"]').value);
            const password = api.body.querySelector('[name="password"]').value.trim();
            const makeAccounts = api.body.querySelector('[name="makeAccounts"]').checked;
            if (!rows.length) {
              toast("등록할 명단이 없습니다.", "error");
              return false;
            }
            if (makeAccounts && rows.some((r) => r.email) && password.length < 6) {
              toast("계정을 함께 만들려면 공통 초기 비밀번호(6자 이상)를 입력해 주세요.", "error");
              return false;
            }
            const existing = new Set(members.map((m) => (m.email || "").toLowerCase()).filter(Boolean));
            const duplicates = rows.filter((r) => r.email && existing.has(r.email.toLowerCase())).map((r) => r.name);
            if (duplicates.length) {
              const ok = await ui.confirmDialog({
                title: "이미 등록된 이메일",
                message: `${duplicates.join(", ")} 의 이메일이 이미 팀원 목록에 있습니다. 그래도 진행하면 새 계정 생성은 실패로 표시됩니다. 계속할까요?`,
                confirmLabel: "계속",
              });
              if (!ok) return false;
            }

            const progress = el("div", { class: "bulk-progress" });
            api.body.querySelector("#bulk-preview").replaceChildren(progress);
            const results = [];
            for (let i = 0; i < rows.length; i += 1) {
              const row = rows[i];
              progress.replaceChildren(
                el("p", { class: "muted small" }, `${i + 1} / ${rows.length} — ${row.name} 처리 중…`),
                el("div", { class: "progress" }, el("span", { style: `width:${Math.round((i / rows.length) * 100)}%` }))
              );
              try {
                if (makeAccounts && row.email) {
                  await data.createMemberAccount({ email: row.email, password, profile: row });
                  results.push({ name: row.name, ok: true, note: "계정 생성" });
                } else {
                  await data.createMemberDoc(row);
                  results.push({ name: row.name, ok: true, note: row.email ? "명단만" : "이메일 없음" });
                }
              } catch (error) {
                results.push({ name: row.name, ok: false, note: data.errorMessage(error) });
              }
            }
            progress.replaceChildren(
              el("p", { class: "field__label" }, "결과"),
              el(
                "ul",
                { class: "simple-list" },
                results.map((r) =>
                  el(
                    "li",
                    {},
                    el("span", { class: `pill ${r.ok ? "pill--on" : "pill--off"}` }, r.ok ? "완료" : "실패"),
                    el("span", { class: "simple-list__main" }, r.name),
                    el("span", { class: "muted small" }, r.note)
                  )
                )
              ),
              el("p", { class: "muted small" }, "팀원에게 이메일과 초기 비밀번호를 알려 주세요. 첫 로그인 후 ‘비밀번호 재설정’으로 바꾸게 하면 됩니다.")
            );
            ctx.refresh();
            return true;
          },
        },
      ],
    });
  }

  /* ---------------- 삭제 / 재설정 ---------------- */

  async function removeMember(member) {
    const ok = await ui.confirmDialog({
      title: "팀원 삭제",
      message: `‘${member.name}’ 님을 팀원 목록에서 삭제할까요? 출퇴근 기록은 남습니다. 로그인 계정은 Firebase 콘솔 > Authentication 에서 직접 삭제해야 합니다.`,
      confirmLabel: "삭제",
      danger: true,
    });
    if (!ok) return;
    try {
      await data.deleteMember(member.uid);
      toast("팀원을 삭제했습니다.");
      ctx.refresh();
    } catch (error) {
      toast(data.errorMessage(error), "error");
    }
  }

  async function sendReset(member) {
    if (!member.email) {
      toast("이메일이 등록되어 있지 않습니다.", "error");
      return;
    }
    const ok = await ui.confirmDialog({
      title: "비밀번호 재설정 메일",
      message: `${member.name} (${member.email}) 님에게 비밀번호 재설정 메일을 보낼까요?`,
      confirmLabel: "보내기",
    });
    if (!ok) return;
    try {
      await data.requestPasswordReset(member.email);
      toast("재설정 메일을 보냈습니다.");
    } catch (error) {
      toast(data.errorMessage(error), "error");
    }
  }

  function exportMembers() {
    const rows = [IMPORT_HEADER, ...members.map((m) => [m.name, m.email, m.role, m.dailyWage, m.phone, m.emergencyContact, m.bankName, m.accountHolder, m.accountNumber, m.notes])];
    ui.downloadText("팀원명단.csv", ui.toCsv(rows));
    toast("CSV 파일을 내려받았습니다.");
  }
}

/* ---------------- 명단 파싱 ---------------- */

function parseBulk(text) {
  const table = ui.parseDelimited(text);
  if (!table.length) return [];
  const header = table[0].map((cell) => cell.replace(/\s/g, ""));
  const hasHeader = header.some((cell) => ["이름", "성명", "name"].includes(cell));
  const rows = hasHeader ? table.slice(1) : table;
  return rows
    .map((cells) => {
      const [name, email, role, dailyWage, phone, emergencyContact, bankName, accountHolder, accountNumber, notes] = cells;
      return {
        name: (name || "").trim(),
        email: (email || "").trim(),
        role: /admin|관리자/i.test(role || "") ? "admin" : "member",
        dailyWage: Number(String(dailyWage || "").replace(/[,\s원]/g, "")) || 300000,
        phone: (phone || "").trim(),
        emergencyContact: (emergencyContact || "").trim(),
        bankName: (bankName || "").trim(),
        accountHolder: (accountHolder || "").trim(),
        accountNumber: (accountNumber || "").trim(),
        notes: (notes || "").trim(),
      };
    })
    .filter((row) => row.name);
}

function kv(label, value) {
  return el("div", { class: "kv__row" }, el("dt", {}, label), el("dd", {}, value));
}
