/* =========================================================================
   밀리미터 출석부 — Firebase 설정 파일
   -------------------------------------------------------------------------
   아래 값만 본인 Firebase 프로젝트 값으로 바꿔 넣으면 앱이 바로 동작합니다.
   값을 넣지 않으면(플레이스홀더 그대로) 앱은 실행되지만 화면 상단에
   "Firebase 설정 필요" 안내가 표시되고 로그인은 비활성화됩니다.

   값 확인 위치:
     Firebase 콘솔 > 프로젝트 설정(톱니) > 일반 > 내 앱 > 웹 앱 >
     "SDK 설정 및 구성" > 구성(config) 객체

   프로젝트 정보(이미 만들어 둔 프로젝트):
     - 프로젝트 ID : millimeter-attendance
     - Firestore 리전 : asia-northeast3 (서울)
     - 인증 방식 : 이메일/비밀번호
   ========================================================================= */

export const firebaseConfig = {
  apiKey: "AIzaSyAFP1EncPqOgXYABWgYO5zUqHF1EZ1RHzs",
  authDomain: "millimeter-attendance.firebaseapp.com",
  projectId: "millimeter-attendance",
  storageBucket: "millimeter-attendance.firebasestorage.app",
  messagingSenderId: "823031023995",
  appId: "1:823031023995:web:09c4a20042f8b46f03d5de",
  measurementId: "G-Z47QCRPJTR",
};

/* 실제 값이 채워졌는지 판별합니다. (플레이스홀더가 하나라도 남아 있으면 false) */
export const FIREBASE_CONFIGURED = (() => {
  const required = ["apiKey", "authDomain", "projectId", "appId"];
  return required.every((key) => {
    const value = String(firebaseConfig[key] ?? "").trim();
    return value !== "" && !value.startsWith("PASTE_");
  });
})();

/* 관리자 화면 > 팀원 일괄 등록에 붙여넣을 수 있는 초기 명단 예시입니다.
   (앱은 명단을 코드에 고정하지 않습니다. Firestore users 컬렉션에서 읽어옵니다.) */
export const SEED_MEMBERS_CSV = `이름,이메일,권한,일당,연락처,생년월일,지역,은행명,예금주,계좌번호,특이사항
이성연,,admin,300000,,,,,,,
이호영,,member,300000,,,,,,,
한태연,,member,300000,,,,,,,
유정렬,,member,300000,,,,,,,`;
