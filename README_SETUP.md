# BiteBoss 1.0.16

## 1.0.17 적용 순서

1. Supabase SQL Editor에서 `sql/biteboss-1.0.9-store-promo.sql` 실행 (매장 홍보 카드·배너)
2. Vercel 환경 변수에 `DATA_GO_KR_KEY` 추가 (공공데이터포털 상가(상권)정보 API 인증키). 없으면 새 매장 자동 등록만 멈춥니다.
3. 파일 배포

SQL을 실행하기 전에도 앱은 동작하며, 홍보 편집 화면만 잠깁니다.

새 SQL 없음. 관리자 > 설정 > 브랜드·회사 정보에서 앱 아이콘, 공유 이미지, 회사 정보를 관리합니다(`biteboss_app_config`의 `brand_settings`).

## 공통 어드민
- `admin-layout.js`, `admin-layout.css`, `admin-brand.js`: 모든 앱이 같은 파일을 씁니다.
- `admin-app.config.js`: 앱마다 다릅니다. `common`에서 공통 메뉴를 끄고 켜며, `modules`에 그 앱만의 메뉴를 추가합니다.
- 메뉴 순서는 현황, 회원, 콘텐츠, 앱 전용, 설정으로 모든 앱이 같습니다.
- 각 메뉴의 id는 `admin.html`의 `<section id="admin-아이디">`와 연결됩니다.

---

# BiteBoss 1.0.7

- 위치를 허용하지 않으면 매장 거리를 표시하지 않습니다(이전에는 모두 0m).
- `api/migrate-images.js`: 공용 프로젝트의 이미지를 전용 프로젝트로 한 번 복사하는 임시 기능입니다. 복사와 주소 변경이 끝나면 삭제하세요.

---

# BiteBoss 1.0.6 전용 Supabase 프로젝트로 전환

접속 주소와 공개 키를 전용 프로젝트(`gxwdnnrrtjvrphxpeiuq`)로 바꿉니다. DB 정리, 이미지 이전, Vercel 환경변수 변경이 끝난 뒤에 배포하세요.

- Vercel 환경변수: `SUPABASE_URL`, `SUPABASE_ANON_KEY`(publishable), `SUPABASE_SERVICE_ROLE_KEY`(secret)
- 새 형식 키(`sb_`)는 `apikey` 헤더로만 보냅니다.
- 이전 프로젝트의 로그인 정보와 섞이지 않도록 브라우저 저장 이름을 v2로 바꿨습니다. 모든 이용자는 다시 로그인합니다.

---

# BiteBoss 1.0.5 웹 업데이트

새 SQL 없음. `sql/biteboss-1.0.4-contract-automation.sql`이 운영 DB에 적용된 상태를 전제로 합니다(관리자 계약 저장이 v104 함수를 호출).

1. 변경 ZIP을 1.0.3 소스 위에 덮어씁니다. 숨김 파일 `.gitignore`도 포함되어 있습니다.
2. 남아 있는 옛 파일을 삭제합니다: `git rm api/store-page.js ui-helpers.js capacitor.config.ts`
3. `npm ci && npm run verify`가 통과하면 배포합니다.

변경 내용
- 세션 확인이 네트워크 오류·429·5xx로 실패하면 기존 로그인을 유지합니다. 세션이 실제로 무효일 때만 새 익명 계정을 만듭니다.
- 로그인 전에 매장 QR 링크로 들어오면 로그인·가입 후 점령을 이어서 진행합니다(10분 이내, 위치 확인은 서버가 그대로 수행).
- iOS 앱의 링크 수신부가 매장 점령 링크도 처리합니다. 휴대폰 카메라에서 앱이 바로 열리려면 Universal Links(Associated Domains) 설정이 별도로 필요합니다.
- 빌드 표기를 1.0.5로 통일했습니다.

SQL 1.0.4: 계약 기반 PRO 권한과 월 청구 자동 생성(매일 00:10 KST). 해당 월 전체가 계약 기간일 때만 청구하며, 월 중간에 시작하거나 끝나는 달은 관리자에서 직접 등록합니다.

---

# BiteBoss 1.0.3 출시 전 보안 패치 (검증 후보)

전제: 1.0.2 웹 및 SQL 적용 완료. 기존 SQL 재실행 불필요. 이 패치는 다른 앱과 공유하는 Supabase 프로젝트 전체의 권한을 일괄 변경하지 않습니다.

1. `sql/biteboss-1.0.3-preflight.sql` 실행 후 결과 검토. 읽기 전용입니다. 내부 RPC 호출자, 관리자 실패 횟수 컬럼, 이벤트 종류 및 공용 Auth FK/프로필 컬럼을 확인합니다.
2. 푸시 발송 작업이 서버의 `service_role` 또는 함수 소유자 권한으로 실행되는지 확인한 뒤 `sql/biteboss-1.0.3-emergency-push.sql`로 공개 큐 처리 권한을 차단할 수 있습니다. 브라우저에 서비스 키를 넣지 마세요. 발송 작업이 일반 앱 역할을 사용하는 경우 먼저 서버 전용 권한으로 이전해야 합니다.
3. 운영 DB 백업 및 호출 관계 검토 후 `sql/biteboss-1.0.3-security.sql`을 통째로 적용합니다. 정확한 기존 함수 본문 앵커, 필수 컬럼 및 호출자 권한이 맞지 않으면 전체 트랜잭션이 중단됩니다. 중간 부분만 실행하지 마세요. 기존 데이터 삭제 없음. 푸시 긴급 패치가 먼저 적용됐어도 동일 권한 정책을 유지합니다.
4. `sql/biteboss-1.0.3-verification.sql` 실행. 내부 큐/점령/방문/XP/전투 결과 RPC에 대해 anon=false, authenticated=false가 기대값입니다. public entrypoint의 기존 권한은 유지됩니다. body_patch_present는 본문 패치 여부일 뿐 동작 테스트 결과가 아닙니다.
5. `sql/biteboss-1.0.3-remaining-review.sql`로 GPS 체류/점령 세션, 관리자 인증, 푸시 발송, 광고 로그 생성 등의 미확보 함수 정의를 확인합니다. 공유 전 비밀키·인증정보를 가립니다. 계정 탈퇴가 공용 auth.users와 다른 앱 데이터에 미치는 영향은 별도 확인이 필요합니다.
6. 1.0.3 변경 ZIP을 1.0.2 소스 위에 덮어쓰기. 이미 1.0.2에 삭제한 api/store-page.js, ui-helpers.js, capacitor.config.ts를 다시 만들지 마세요. vendor/leaflet.js는 원본의 마지막 소스맵 주석만 제거한 별도 무결성 핀을 사용합니다. CDN 폴백은 원본 해시를 유지합니다.
7. Mac에서 `npm ci`, `npm run verify`, 로컬/격리 PostgreSQL에서 `npm run test:db`. 현재 환경에서는 신규 SQL 실행, 운영 E2E 및 iOS 기동을 검증하지 못했습니다. 실제 기능·권한 회귀 테스트에 통과한 경우에만 프리뷰/운영 배포합니다.
8. iOS: Mac에서 `npm run prepare:ios`, `npm run open:ios`. Xcode에서 서명 팀/Bundle ID/버전·빌드 번호 및 카메라·위치 권한 설명을 확인합니다. `patch-ios.mjs`의 실제 XML 줄바꿈 오류를 수정했습니다. 실기기 테스트는 별도입니다.

주의: 이 패치에는 공개 내부 RPC를 다시 여는 자동 롤백 SQL이 없습니다. 오류 시 SQL 트랜잭션의 롤백 여부를 확인하고, 커밋 이후 장애라면 유지보수 상태에서 백업과 실제 함수 정의를 검토해 안전한 복구 절차를 결정합니다. 웹만 되돌려야 하는 경우 1.0.2 커밋으로 복귀할 수 있으나 DB 보안 제한과 호환성을 확인해야 합니다.

GPS 값 범위 검증은 실제 위치 위조 방지의 완성을 의미하지 않습니다. 신규 광고 규칙은 실제 운영 core 함수의 boss_won/ became_crew 이벤트를 반영하며 기존 원장 및 이전 규칙을 삭제하거나 과거 성과를 재집계하지 않습니다.

---

# BiteBoss 1.0.2 적용 순서

전제: 운영 DB에 82.91, 84.0~90.0, 1.0.1 SQL이 적용되어 있음. 이전 SQL을 다시 실행할 필요는 없습니다.

1. `sql/biteboss-1.0.2-preflight.sql` (읽기 전용)
   - P2: 옮겨질 `store_plans` 내용. 만료일 없는 PRO는 그대로 PRO로 옮겨지고 사업 현황의 "확인 필요"에 표시됩니다.
   - P3: `biteboss_store_public_growth_v63`의 반환형·인자·권한. jsonb/json이 아니면 경고만 내고 건드리지 않습니다.
   - P4: 이미 여러 청구월에 쓰인 수납 확인번호(기존 기록은 그대로 둠).
2. `sql/biteboss-1.0.2-stabilization.sql` (반복 실행 가능)
   - `store_plans`를 `biteboss_store_plans_v102`로 옮기고 공개 설정에서 지웁니다. 원본 JSON은 `biteboss_store_plans_legacy_v102`에 보관됩니다.
   - pg_cron 작업은 `biteboss-retention-v101`(0 18 * * * UTC = 한국 03:00) 하나만 남깁니다.
3. `sql/biteboss-1.0.2-verification.sql` (읽기 전용, 주석의 기대값 확인)
4. 웹 배포(아래 GitHub 반영). SQL 없이 웹만 먼저 배포되면 플랜·대시보드는 이전 방식으로 동작합니다.
5. 문제가 있으면 `sql/biteboss-1.0.2-rollback.sql`. 1.0.2 이력 데이터는 지우지 않고 플랜은 현재 값으로 `store_plans`에 되돌립니다.

운영 스키마 확보: `sql/biteboss-1.0.2-schema-baseline.sql`(읽기 전용) 결과와 `supabase db dump --schema-only` 덤프를 검토 후 저장소에 추가하세요. 함수 본문에 키·이메일이 있으면 지운 뒤 커밋합니다. 데이터 덤프는 넣지 않습니다.

## GitHub 반영 (ZIP 덮어쓰기만으로는 파일이 삭제되지 않음)

ZIP을 압축 해제해 덮어쓰면 바뀐 파일만 교체되고, 삭제 대상 파일은 그대로 남습니다. 아래 삭제를 함께 해야 합니다.

```
git rm api/store-page.js ui-helpers.js capacitor.config.ts
npm ci && npm run verify          # 146개 이상 통과, release audit passed
git add -A && git commit -m "BiteBoss 1.0.2"
```

`vendor/`의 라이브러리 사본은 커밋 대상입니다(웹이 같은 도메인에서 불러옴). `npm run vendor`로 다시 만들 수 있고, 해시가 다르면 스크립트가 중단됩니다.

---

# BiteBoss 1.0.1 안정화 업데이트 적용 순서

운영 DB에 82.91, 84.0~90.0 SQL이 적용된 상태를 전제로 합니다. 기존 데이터는 변경·삭제하지 않는 추가 마이그레이션입니다.

1. `sql/biteboss-1.0.1-preflight.sql` 실행 (읽기 전용).
   - P1: 구버전 혜택 RPC(`biteboss_store_redeem_offer_pass`)를 직접 호출하는 SECURITY INVOKER 함수가 있으면 권한 회수를 보류하고 WARNING을 냅니다.
   - P2: `biteboss_event_logs`의 사용자 컬럼과 최근 이벤트 종류를 확인합니다. 방문·점령 광고 전환은 이 로그로만 인정됩니다.
2. `sql/biteboss-1.0.1-stabilization.sql` 실행. 같은 파일을 다시 실행해도 결과가 같습니다.
   - pg_cron이 없으면 보관 기간 자동 정리가 예약되지 않는다는 WARNING이 나옵니다. 이 경우 `select public.biteboss_store_detail_retention_v101();`를 매일 실행하도록 별도 예약해야 합니다.
3. `sql/biteboss-1.0.1-verification.sql` 실행 (읽기 전용, V1~V9 기대값 주석 참고).
4. 웹 배포. SQL 적용 전에 배포해도 매장 관리자 혜택 확인은 v850으로, `/discover` 매장 링크는 `/store/<uuid>`(정식 주소로 308 이동)로 동작합니다.
5. 문제가 있으면 `sql/biteboss-1.0.1-rollback.sql`로 1.0.0 함수 정의를 복구합니다. 새 테이블과 취소·정정 이력은 보존됩니다.

삭제 파일: `api/store-page.js`, `ui-helpers.js`, `capacitor.config.ts` (`capacitor.config.json`이 같은 설정을 유지).

DB 테스트: `npm run test:db` (PostgreSQL 16, 모의 Supabase 스키마). 테스트 강도 확인: `bash test/db/mutation-checks-1.0.1.sh`.

---

# BiteBoss 0.82.89 안정화 업데이트 적용 순서

1. Supabase SQL Editor에서 `sql/biteboss-82.89-stabilization.sql` 실행 (기존 데이터 변경 없음, 추가만 함).
   - 실행 중 WARNING이 나오면 `sql/biteboss-82.89-verification.sql`의 V8(F1/F2)로 중복 데이터를 먼저 정리합니다.
2. 같은 파일 실행 후 `sql/biteboss-82.89-verification.sql`을 실행해 결과를 확인합니다 (읽기 전용).
3. Vercel 환경 변수: `DATA_GO_KR_KEY`(1.0.17부터 `KAKAO_REST_API_KEY` 대신 사용), `SUPABASE_URL`, `SUPABASE_ANON_KEY`, `SUPABASE_SERVICE_ROLE_KEY`
   선택: `BITEBOSS_ALLOWED_ORIGINS`(프리뷰 도메인 등 추가 Origin, 쉼표 구분), `BITEBOSS_RATE_LIMIT_SALT`, `BITEBOSS_IMPORT_LIMIT_GLOBAL_PER_HOUR`(기본 1500).
4. 웹 배포 후 `/store/<slug>` 페이지 소스에서 canonical·og:url·JSON-LD가 매장별로 바뀌는지 확인합니다.
5. 네이티브 빌드: `npm ci` → `npm run build:native` → `npm run prepare:ios`.

1번(SQL)을 적용하기 전에 웹을 배포하면 자동 매장 수집은 안전하게 중단되고(`IMPORT_GUARD_UNAVAILABLE`),
매장 관리자 사진/메뉴 저장과 사이트맵은 이전 방식으로 동작합니다.

---

# BiteBoss 2.0 — 통합 Supabase 적용 순서

## 1. 통합 Supabase 설정

(1.0.5까지의 내용. 1.0.6부터 전용 프로젝트 `gxwdnnrrtjvrphxpeiuq`를 사용합니다.) BiteBoss는 Dasaft 공용 Supabase 프로젝트를 사용합니다. `app-config.js`도 이 공용 프로젝트 URL/anon key 기준입니다.


1. Supabase Dashboard > Authentication > Providers/Settings에서 **Anonymous Sign-ins**를 활성화합니다.
2. SQL Editor에서 `biteboss_schema.sql` 전체를 실행합니다.
3. BiteBoss 운영자용 이메일 계정을 Supabase Auth에 생성합니다.
4. `biteboss_schema.sql` 마지막의 SUPER ADMIN bootstrap SQL에서 이메일만 실제 운영자 이메일로 바꿔 한 번 실행합니다.

BiteBoss 데이터는 모두 `biteboss_` prefix를 사용하며 다른 앱의 일반 `profiles`, `stores`, `checkins`, `app_config` 등을 사용하지 않습니다.

## 2. GitHub 파일 교체

기존 BiteBoss의 아래 파일을 새 파일로 교체합니다.

- `index.html`
- `app.js`
- `admin.html`
- `admin.js`
- `store-admin.html`
- `store-admin.js`
- `styles.css`
- `app-config.js`
- `supabase.js`
- `service-worker.js`
- `manifest.webmanifest`
- `capacitor.config.json`
- `package.json`

추가 파일:

- `biteboss_schema.sql`
- `privacy-policy.html`
- `support.html`

## 3. 최초 매장 등록

1. `/admin.html`에서 SUPER ADMIN 계정으로 로그인합니다.
2. 매장명과 정확한 위도/경도를 등록합니다.
3. 매장 생성과 동시에 서버에서 난수 QR token이 생성됩니다.
4. `/store-admin.html?store=<STORE_ID>`에서 QR을 확인할 수 있습니다.

점령은 매장 좌표가 없으면 허용되지 않습니다.

## 4. 매장주 권한

Store Admin의 직원 메뉴에서 이메일을 초대합니다.

- Owner: 매장 운영 + 직원 초대/삭제
- Manager: 매장 운영 + Staff 초대
- Staff: 데이터 열람 중심

사용자가 자기 브라우저에서 role 값을 만들어 권한을 얻는 방식은 사용하지 않습니다.

## 5. Boss 점령 규칙

모든 실제 점령은 `biteboss_claim_store()` RPC 하나를 통과합니다.

서버에서 검증하는 항목:

- QR token 활성 여부 / 만료 여부
- 매장 활성 상태
- 매장 직원의 자기 매장 점령 차단
- 운영자 계정 점령 차단
- GPS 위치 존재 여부
- GPS 정확도
- 매장과 현재 위치의 거리
- 현재 Boss 보호시간
- 동일 사용자의 재점령 쿨다운
- 일일 매장별 점령 제한
- 동시 점령 경쟁 시 단일 승자 보장

일반 사용자는 Supabase Anonymous Auth 사용자 ID를 실제 서버 ID로 사용하므로 가입하지 않아도 다른 사용자에게 Boss 상태가 동일하게 보입니다.

## 6. App Store / iOS

Capacitor iOS 프로젝트의 `Info.plist`에 최소 다음 권한 설명이 필요합니다.

- `NSLocationWhenInUseUsageDescription`
- `NSCameraUsageDescription`

예시 문구:

- Location: `BiteBoss uses your location to verify that you are at the restaurant when claiming the Boss.`
- Camera: `BiteBoss uses the camera to scan the restaurant's Boss QR code.`

`npx cap sync` 후 Xcode에서 실제 iPhone으로 위치와 QR 카메라를 반드시 테스트합니다.

## 7. 출시 전 필수 테스트

- 같은 QR을 서로 다른 두 기기에서 거의 동시에 스캔했을 때 한 명만 성공
- GPS 반경 밖에서 점령 차단
- 보호시간 중 다른 사용자의 점령 차단
- 보호시간 종료 후 다음 사용자 점령 성공
- 재점령 쿨다운 적용
- QR 재발급 후 기존 QR 즉시 실패
- 매장 직원의 자기 매장 점령 실패
- Owner/Manager/Staff 권한 차이
- Boss 전용 Offer가 현재 Boss에게만 노출
- 익명 사용자의 앱 재실행 후 동일 기록 유지

