/* 매장 제휴 안내: 화면 내용과 그리는 방법. 안내 페이지와 어드민 편집 화면이 함께 쓴다. */
(() => {
  "use strict";
  const ICONS = {
    qr:["QR", '<rect x="4" y="4" width="6.5" height="6.5" rx="1.5"/><rect x="13.5" y="4" width="6.5" height="6.5" rx="1.5"/><rect x="4" y="13.5" width="6.5" height="6.5" rx="1.5"/><path d="M14 14v6M20 14v6"/>'],
    crown:["왕관", '<path fill="currentColor" stroke="none" d="M4 16.1 2.9 8.2a.6.6 0 0 1 1-.5l4.3 3.2 3.2-5.3a.7.7 0 0 1 1.2 0l3.2 5.3 4.3-3.2a.6.6 0 0 1 1 .5L20 16.1zM4.6 17.9h14.8a.6.6 0 0 1 .6.6v.6a.6.6 0 0 1-.6.6H4.6a.6.6 0 0 1-.6-.6v-.6a.6.6 0 0 1 .6-.6z"/>'],
    swords:["도전", '<path d="M14.500 17.500 3.500 6.500v-3h3l11 11M13 19l6-6M16 16l4.500 4.500M14.300 6.700l3.200-3.200h3v3l-3.200 3.200M5 13l6 6M8 16l-4.500 4.500"/>'],
    back:["다시 방문", '<path d="M19.5 12a7.5 7.5 0 1 1-2.3-5.4"/><path d="M19.5 3.5V8H15"/>'],
    store:["매장", '<path d="M4.5 10v9.5h15V10M3.5 9.5 5.5 4.5h13l2 5a2.8 2.8 0 0 1-5.6 0 2.8 2.8 0 0 1-5.8 0 2.8 2.8 0 0 1-5.6 0z"/><path d="M10 19.5V15h4v4.5"/>'],
    gift:["혜택", '<path d="M4 9h16v4H4zM5.5 13v7h13v-7M12 9v11"/><path d="M12 9S7 9 7 6.3C7 4 10.5 3.8 12 9zM12 9s5 0 5-2.7C17 4 13.5 3.8 12 9z"/>'],
    chart:["통계", '<path d="M5 20v-7M12 20V5M19 20v-10M3.5 20h17"/>'],
    pin:["위치", '<path d="M12 21s-6.5-6-6.5-11a6.5 6.5 0 0 1 13 0c0 5-6.5 11-6.5 11z"/><circle cx="12" cy="10" r="2.4"/>'],
    chat:["한마디", '<path d="M4 5h16v11h-8.5L7 19.5V16H4z"/>']
  };
  const DEFAULTS = {
    title:"방문해야\n이기는 게임",
    text:"매장에 온 손님만 보스가 됩니다.",
    cta:"제휴 문의",
    show:{ demo:true, steps:true, gains:true, plans:true, faq:true },
    steps_title:"이용 방법",
    steps:[
      { icon:"qr", title:"QR 비치", text:"테이블에 두기" },
      { icon:"swords", title:"손님 도전", text:"매장에서 QR 찍기" },
      { icon:"back", title:"다시 방문", text:"보스 자리 지키기" }
    ],
    gains_title:"제휴 매장 혜택",
    gains:[
      { icon:"store", title:"매장 홍보", text:"사진·메뉴·영업시간을 담은 전용 페이지" },
      { icon:"gift", title:"손님 혜택", text:"보스와 크루에게 줄 혜택을 직접 설정" },
      { icon:"chart", title:"방문 통계", text:"매장 페이지 조회와 월별 보고서" }
    ],
    plans_title:"요금제",
    price_partner:"상담 후 안내",
    price_pro:"상담 후 안내",
    rows:[
      { label:"매장 전용 페이지", partner:true, pro:true },
      { label:"매장 전용 QR", partner:true, pro:true },
      { label:"보스·크루 혜택", partner:true, pro:true },
      { label:"홍보 카드·배너", partner:true, pro:true },
      { label:"한마디 관리", partner:true, pro:true },
      { label:"월별 보고서", partner:true, pro:true },
      { label:"앱 추천 배너", partner:false, pro:true },
      { label:"재방문 통계", partner:false, pro:true },
      { label:"혜택 사용 통계", partner:false, pro:true }
    ],
    note:"통계는 게임 이용 기록 기준이며, 실제 매출이나 전체 방문객 수를 뜻하지 않습니다.\nPRO를 이용해도 게임 승패나 순위에는 영향이 없습니다.",
    faq_title:"자주 묻는 질문",
    faq:[
      { q:"이미 앱에 우리 매장이 보여요", a:"지도 정보를 바탕으로 주변 매장을 표시합니다. 제휴를 맺으면 매장 정보, 사진과 혜택을 직접 관리할 수 있습니다. 매장 표시를 원하지 않으면 문의해 주세요." },
      { q:"혜택은 꼭 제공해야 하나요?", a:"아닙니다. 혜택의 종류와 기간은 매장이 직접 정하고, 언제든지 바꾸거나 멈출 수 있습니다." },
      { q:"직원이 따로 할 일이 있나요?", a:"혜택을 쓰는 손님이 있을 때 매장 관리자 화면에서 손님의 QR을 스캔하면 됩니다. 점령은 자동으로 처리됩니다." },
      { q:"비용은 어떻게 내나요?", a:"계약 조건을 정한 뒤 매월 청구합니다. 앱에서 자동으로 결제되지 않습니다." }
    ],
    form_title:"제휴 문의",
    form_text:"매장 이름과 연락처를 남기면 답변해 드립니다."
  };
  const LIMITS = { title:40, text:80, cta:12, steps_title:20, gains_title:20, plans_title:20, price_partner:30, price_pro:30, note:300, faq_title:20, form_title:20, form_text:80 };
  const MAX_ROWS = 14, MAX_FAQ = 10;
  const MULTILINE = new Set(["title", "text", "note", "form_text"]);

  const clean = (value, max, lines = false) => String(value ?? "").replace(/\r/g, "").replace(lines ? /[^\S\n]+/g : /\s+/g, " ").trim().slice(0, max);

  // 저장된 값에서 비어 있는 칸은 기본 문구로 채운다. 모르는 값은 버린다.
  function normalize(raw){
    const from = raw && typeof raw === "object" && !Array.isArray(raw) ? raw : {};
    const out = {};
    for(const [key, max] of Object.entries(LIMITS)){
      const value = clean(from[key], max, MULTILINE.has(key));
      // 안내 문구와 설명은 일부러 비울 수 있다.
      out[key] = value || (["note", "text", "form_text"].includes(key) && typeof from[key] === "string" ? "" : DEFAULTS[key]);
    }
    out.show = Object.fromEntries(Object.keys(DEFAULTS.show).map(key => [key, from.show?.[key] !== false]));
    for(const key of ["steps", "gains"]) out[key] = DEFAULTS[key].map((base, index) => {
      const item = from[key]?.[index] || {};
      return { icon:Object.hasOwn(ICONS, item.icon) ? item.icon : base.icon, title:clean(item.title, 14) || base.title, text:typeof item.text === "string" ? clean(item.text, 50) : base.text };
    });
    const rows = Array.isArray(from.rows) ? from.rows : DEFAULTS.rows;
    out.rows = rows.map(row => ({ label:clean(row?.label, 24), partner:row?.partner === true, pro:row?.pro === true })).filter(row => row.label).slice(0, MAX_ROWS);
    const faq = Array.isArray(from.faq) ? from.faq : DEFAULTS.faq;
    out.faq = faq.map(item => ({ q:clean(item?.q, 60), a:clean(item?.a, 400, true) })).filter(item => item.q && item.a).slice(0, MAX_FAQ);
    return out;
  }

  const esc = value => String(value).replace(/[&<>"']/g, mark => ({ "&":"&amp;", "<":"&lt;", ">":"&gt;", '"':"&quot;", "'":"&#39;" })[mark]);
  const lines = value => esc(value).replace(/\n/g, "<br>");
  const icon = name => `<svg viewBox="0 0 24 24" aria-hidden="true">${ICONS[name][1]}</svg>`;
  const mark = on => on ? '<svg class="is-yes" viewBox="0 0 24 24" role="img" aria-label="제공"><path d="m5.5 12.5 4.2 4.2 8.8-9.2"/></svg>' : '<span class="is-no" role="img" aria-label="제공 안 함">–</span>';

  // 매장 상세에서 온 사장님에게는 자기 매장의 숫자를 먼저 보여 준다.
  const clock = hour => `${hour < 12 ? "오전" : "오후"} ${hour % 12 || 12}시`;
  function pitchHero(content, pitch){
    const hours = pitch.hours.map(count => Math.max(0, Number(count) || 0)), top = Math.max(...hours, 1), peak = hours.indexOf(Math.max(...hours)), total = Number(pitch.total) || 0;
    return `<section class="partner-hero is-store"><p class="partner-store">${esc(pitch.name)}</p><h1>${total ? total.toLocaleString("ko-KR") : clock(peak)}</h1><p>${total ? "최근 7일 매장 앞을 지나간 횟수" : "매장 주변이 가장 혼잡한 시간"}</p><div class="partner-bars" role="img" aria-label="시간대별 그래프, ${clock(peak)}에 가장 많음">${hours.map((count, hour) => `<i${hour === peak ? ' class="is-peak"' : ""} style="--level:${Math.round(count / top * 100)}"></i>`).join("")}</div><div class="partner-hours" aria-hidden="true"><span>0시</span><span>6시</span><span>12시</span><span>18시</span><span>24시</span></div><a class="partner-cta" href="#inquiry">${esc(content.cta)}</a></section>`;
  }

  function html(content, pitch = null){
    const { show } = content, parts = [], store = pitch?.name || "우리 매장";
    if(pitch?.hours) parts.push(pitchHero(content, pitch));
    else parts.push(`<section class="partner-hero"><h1>${lines(content.title)}</h1>${content.text ? `<p>${lines(content.text)}</p>` : ""}${show.demo ? `<div class="partner-demo" role="img" aria-label="앱 화면 예시: ${esc(store)}, 보스 단골손님, 점령 3일"><span class="partner-demo-face">${icon("crown")}</span><span class="partner-demo-copy"><strong>${esc(store)}</strong><small>보스 단골손님 · 점령 3일</small></span><span class="partner-demo-go">${icon("swords")}</span></div>` : ""}<a class="partner-cta" href="#inquiry">${esc(content.cta)}</a></section>`);
    if(show.steps) parts.push(`<section class="partner-steps"><h2>${esc(content.steps_title)}</h2><ol>${content.steps.map(item => `<li><span class="partner-icon">${icon(item.icon)}</span><strong>${esc(item.title)}</strong>${item.text ? `<small>${esc(item.text)}</small>` : ""}</li>`).join("")}</ol></section>`);
    if(show.gains) parts.push(`<section class="partner-gains"><h2>${esc(content.gains_title)}</h2><ul>${content.gains.map(item => `<li><span class="partner-icon">${icon(item.icon)}</span><div><strong>${esc(item.title)}</strong>${item.text ? `<small>${esc(item.text)}</small>` : ""}</div></li>`).join("")}</ul></section>`);
    if(show.plans && content.rows.length) parts.push(`<section class="partner-plans"><h2>${esc(content.plans_title)}</h2><table><thead><tr><td></td><th scope="col">PARTNER<small>${esc(content.price_partner)}</small></th><th scope="col">PRO<small>${esc(content.price_pro)}</small></th></tr></thead><tbody>${content.rows.map(row => `<tr><th scope="row">${esc(row.label)}</th><td>${mark(row.partner)}</td><td>${mark(row.pro)}</td></tr>`).join("")}</tbody></table>${content.note ? `<p class="partner-note">${lines(content.note)}</p>` : ""}</section>`);
    if(show.faq && content.faq.length) parts.push(`<section><h2>${esc(content.faq_title)}</h2><div class="support-faq">${content.faq.map(item => `<details class="support-faq-item"><summary><strong>${esc(item.q)}</strong><i>+</i></summary><p>${lines(item.a)}</p></details>`).join("")}</div></section>`);
    return parts.join("\n");
  }

  const PREVIEW_KEY = "biteboss-partner-preview", CACHE_KEY = "biteboss-partner-page-v1";
  window.BiteBossPartnerPage = Object.freeze({ ICONS, DEFAULTS, LIMITS, MAX_ROWS, MAX_FAQ, PREVIEW_KEY, normalize, html });

  const box = typeof document === "undefined" ? null : document.getElementById("partnerContent");
  if(!box) return;
  const read = key => { try{ return JSON.parse(localStorage.getItem(key) || "null"); }catch{ return null; } };
  let drawn = "", pitch = null;
  function paint(raw){
    const content = normalize(raw), next = html(content, pitch);
    if(next !== drawn){ box.innerHTML = next; drawn = next; }
    // 문의 양식은 이 파일 다음에 나오므로 화면이 다 읽힌 뒤에 채운다.
    const fill = () => document.querySelectorAll("[data-partner-text]").forEach(node => { node.textContent = content[node.dataset.partnerText]; node.hidden = !node.textContent; });
    fill();
    if(document.readyState === "loading") document.addEventListener("DOMContentLoaded", fill, { once:true });
  }

  if(new URLSearchParams(location.search).has("preview")){
    document.body.classList.add("is-preview");
    paint(read(PREVIEW_KEY));
    window.addEventListener("storage", event => { if(event.key === PREVIEW_KEY) paint(read(PREVIEW_KEY)); });
    return;
  }

  // 지난번 내용을 먼저 그리고, 처음 온 사람에게는 기본 문구가 스쳐 보이지 않게 잠깐 기다린다.
  const cached = read(CACHE_KEY);
  if(cached) paint(cached.page);
  else box.classList.add("is-waiting");
  const ready = () => box.classList.remove("is-waiting");
  const storeId = new URLSearchParams(location.search).get("store") || "", forStore = /^[0-9a-f-]{36}$/i.test(storeId);
  const timer = setTimeout(ready, forStore ? 2500 : 1200);
  if(forStore) box.classList.add("is-waiting");
  const config = window.BITEBOSS_CONFIG || {};
  const ask = path => fetch(`${config.supabaseUrl}/rest/v1/rpc/${path}`, { headers:{ apikey:config.supabaseAnonKey } }).then(response => response.ok ? response.json() : null).catch(() => null);
  Promise.all([ask("biteboss_partner_page_v1055"), forStore ? ask(`biteboss_store_pitch_v1061?p_store_id=${storeId}`) : null]).then(([result, found]) => {
    if(found?.ok && found.name){
      pitch = { name:String(found.name), total:found.total, hours:Array.isArray(found.hours) && found.hours.length === 24 ? found.hours : null };
      const field = document.querySelector('#inquiryForm [name="store"]');
      if(field && !field.value) field.value = [found.name, found.area].filter(Boolean).join(" · ").slice(0, field.maxLength > 0 ? field.maxLength : 80);
    }
    if(result?.ok){
      try{ localStorage.setItem(CACHE_KEY, JSON.stringify({ page:result.page || null })); }catch{}
    }
    if(result?.ok || pitch) paint(result?.ok ? result.page : cached?.page);
  }).catch(() => {}).finally(() => { clearTimeout(timer); ready(); });
})();
