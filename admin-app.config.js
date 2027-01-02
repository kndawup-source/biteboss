/* 앱별 어드민 설정. 새 앱에서는 이 파일만 바꿉니다.
 *
 * common  : 모든 앱이 똑같이 쓰는 메뉴. false로 바꾸면 이 앱에서 숨깁니다.
 * modules : 이 앱에만 있는 메뉴 묶음. 공통 메뉴와 설정 사이에 표시됩니다.
 * settings: 이 앱에만 있는 설정 화면. 설정 묶음 안에 들어갑니다.
 * 각 id는 admin.html의 <section id="admin-아이디">와 연결됩니다. */
window.ADMIN_APP = Object.freeze({
  id:"biteboss",
  name:"Bite Boss",
  common:{ dashboard:true, issues:true, users:true, news:true, comments:true, brand:true, assets:true, maintenance:true },
  modules:[
    { id:"stores", label:"매장", pages:[
      { id:"stores", label:"매장 관리" },
      { id:"partner-requests", label:"제휴 신청" },
      { id:"qr", label:"QR" }
    ]},
    { id:"game", label:"게임", pages:[
      { id:"gameops", label:"게임 운영" },
      { id:"waitgame", label:"대기 게임" },
      { id:"rules", label:"게임 규칙" },
      { id:"sheriff", label:"가드" },
      { id:"hunter", label:"헌터" }
    ]},
    { id:"ads", label:"광고", pages:[
      { id:"banners", label:"메인 배너" },
      { id:"ads", label:"광고 캠페인" },
      { id:"ad-performance", label:"광고 성과" }
    ]}
  ],
  settings:[{ id:"partner-page", label:"제휴 안내 페이지" }],
  links:[
    { label:"사용자 앱", href:"./index.html" },
    { label:"매장 관리자", href:"./store-admin.html", superAdminOnly:true }
  ]
});
