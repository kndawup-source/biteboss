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
3. Vercel 환경 변수: 기존 `KAKAO_REST_API_KEY`, `SUPABASE_URL`, `SUPABASE_ANON_KEY`, `SUPABASE_SERVICE_ROLE_KEY`
   선택: `BITEBOSS_ALLOWED_ORIGINS`(프리뷰 도메인 등 추가 Origin, 쉼표 구분), `BITEBOSS_RATE_LIMIT_SALT`, `BITEBOSS_IMPORT_LIMIT_GLOBAL_PER_HOUR`(기본 1500).
4. 웹 배포 후 `/store/<slug>` 페이지 소스에서 canonical·og:url·JSON-LD가 매장별로 바뀌는지 확인합니다.
5. 네이티브 빌드: `npm ci` → `npm run build:native` → `npm run prepare:ios`.

1번(SQL)을 적용하기 전에 웹을 배포하면 자동 매장 수집은 안전하게 중단되고(`IMPORT_GUARD_UNAVAILABLE`),
매장 관리자 사진/메뉴 저장과 사이트맵은 이전 방식으로 동작합니다.

---

# BiteBoss 2.0 — 통합 Supabase 적용 순서

## 1. 통합 Supabase 설정

BiteBoss는 Dasaft 공용 Supabase 프로젝트(`imumpyumchvctrpmfngr`)를 사용합니다. `app-config.js`도 이 공용 프로젝트 URL/anon key 기준입니다.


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

