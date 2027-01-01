/* 매장 관리자: 월별 보고서. 숫자를 보여 주는 데서 그치지 않고, 다음에 할 일을 매장의 기록에서 골라 준다. */
(() => {
  "use strict";
  const DAYS = ["월", "화", "수", "목", "금", "토", "일"];
  const clock = hour => `${hour < 12 ? "오전" : "오후"} ${hour % 12 || 12}시`;
  const partOf = hour => hour >= 5 && hour < 11 ? "아침" : hour >= 11 && hour < 14 ? "점심" : hour >= 14 && hour < 17 ? "오후" : hour >= 17 && hour < 21 ? "저녁" : "밤";
  const count = value => value === null || value === undefined || !Number.isFinite(Number(value)) ? null : Math.max(0, Number(value));
  const text = value => count(value) === null ? "—" : count(value).toLocaleString("ko-KR");
  const weekdayOf = day => (new Date(`${day}T00:00:00Z`).getUTCDay() + 6) % 7;
  const make = (tag, className, content) => {
    const node = document.createElement(tag);
    if(className) node.className = className;
    if(content !== undefined) node.textContent = content;
    return node;
  };

  // 조회는 회원과 게스트를 더한 값. 기록이 없으면 null.
  const viewsOf = row => count(row?.account_days) === null && count(row?.anonymous_account_days) === null ? null : (count(row?.account_days) || 0) + (count(row?.anonymous_account_days) || 0);

  // 요일마다 지난 날 수가 달라서 하루 평균으로 견준다.
  function weekdays(daily){
    const sum = DAYS.map(() => ({ visits:0, days:0 }));
    daily.forEach(row => { const at = sum[weekdayOf(row.day)]; at.visits += count(row.visits) || 0; at.days += 1; });
    return sum.map(item => ({ ...item, average:item.days ? item.visits / item.days : 0 }));
  }

  // 기록이 적을 때는 우연을 사실처럼 말하지 않도록 기준을 둔다.
  function advise({ report, views, setup }){
    const tips = [], visits = count(report.current?.visits) || 0, week = weekdays(report.daily || []), hours = (report.hours || []).map(Number);
    if(setup.offers === 0) tips.push({ title:"진행 중인 혜택 없음", action:"혜택 등록", page:"offers" });
    if(visits >= 14 && week.every(item => item.days >= 2)){
      const low = week.reduce((best, item, at) => item.average < week[best].average ? at : best, 0), high = Math.max(...week.map(item => item.average));
      if(high >= week[low].average * 2) tips.push({ title:`${DAYS[low]}요일 방문 최저`, action:`${DAYS[low]}요일 혜택`, page:"offers" });
    }
    if(visits >= 10 && Array.isArray(report.around_hours) && hours.length === 24){
      const near = report.around_hours.map(Number), nearPeak = near.indexOf(Math.max(...near)), peak = hours.indexOf(Math.max(...hours)), gap = Math.abs(nearPeak - peak);
      if(Math.min(gap, 24 - gap) >= 3) tips.push({ title:`근처는 ${clock(nearPeak)}, 방문은 ${clock(peak)} 최다`, action:`${partOf(nearPeak)} 혜택`, page:"offers" });
    }
    if(setup.hours === false) tips.push({ title:"영업시간 없음", action:"영업시간 등록", page:"store", item:"hours" });
    if(setup.menu === 0) tips.push({ title:"메뉴 없음", action:"메뉴 등록", page:"store", item:"menu" });
    if(setup.photos !== null && setup.photos < 3) tips.push({ title:setup.photos ? `사진 ${setup.photos}장` : "사진 없음", action:"사진 추가", page:"store", item:"photos" });
    const seen = viewsOf(views);
    if(seen >= 20 && visits < seen * 0.2) tips.push({ title:`조회 ${text(seen)}, 방문 ${text(visits)}`, action:"매장 소식 올리기", page:"promo" });
    return tips.slice(0, 3);
  }

  function card(title, ...children){
    const node = make("section", "rp-card");
    if(title) node.append(make("h3", "", title));
    node.append(...children.filter(Boolean));
    return node;
  }
  function figures(items){
    const box = make("div", "rp-figures");
    items.filter(Boolean).forEach(([value, label, note]) => { const item = make("div"); item.append(make("strong", "", value), make("span", "", label)); if(note) item.append(make("small", "", note)); box.append(item); });
    return box;
  }
  function bars(values, { peak = values.indexOf(Math.max(...values)), labels, name }){
    const box = make("div", "rp-chart"), row = make("div", "rp-bars"), axis = make("div", labels.length === values.length ? "rp-axis is-each" : "rp-axis"), top = Math.max(...values, 1);
    box.setAttribute("role", "img"); box.setAttribute("aria-label", name);
    row.style.setProperty("--count", values.length); axis.style.setProperty("--count", values.length);
    values.forEach((value, at) => { const bar = make("i", at === peak && value > 0 ? "is-peak" : ""); bar.style.setProperty("--level", Math.round(value / top * 100)); row.append(bar); });
    labels.forEach(label => axis.append(make("span", "", label)));
    box.append(row, axis);
    return box;
  }

  function render(root, { store, month, report, views, setup, boss, onGo }){
    const now = report.current || {}, before = report.previous || {}, pro = report.pro === true, daily = Array.isArray(report.daily) ? report.daily : [], visits = count(now.visits) || 0;
    const out = [];
    const head = make("header", "rp-head");
    head.append(make("p", "", "Bite Boss 월별 보고서"), make("h2", "", store.name || "내 매장"), make("span", "", `${month.slice(0, 4)}년 ${Number(month.slice(5))}월${report.complete === true ? "" : " · 진행 중"}`));
    out.push(head);

    const base = report.complete === true ? count(before.visits) : count(report.previous_same), change = base === null ? null : visits - base;
    const hero = make("section", "rp-hero");
    hero.append(make("span", "", "방문"), make("strong", "", text(visits)), make("p", "", change === null || !base && !visits ? "" : `${report.complete === true ? "지난달" : "지난달 같은 기간"}${change ? `보다 ${change > 0 ? "+" : "−"}${Math.abs(change).toLocaleString("ko-KR")}` : "과 같음"}`));
    out.push(hero);

    const steps = [report.around ? ["근처", report.around] : null, ["조회", viewsOf(views)], ["방문", visits]].filter(Boolean);
    const funnel = make("div", "rp-steps");
    steps.forEach(([label, value]) => { const item = make("div"); item.append(make("strong", "", text(value)), make("span", "", label)); funnel.append(item); });
    out.push(card("손님 흐름", funnel));

    const tips = advise({ report, views, setup });
    if(tips.length){
      const list = make("div", "rp-tips");
      tips.forEach(tip => { const row = make("div"), go = make("button", "", tip.action); go.type = "button"; go.addEventListener("click", () => onGo(tip.page, tip.item)); row.append(make("strong", "", tip.title), go); list.append(row); });
      out.push(card("지금 할 일", list));
    }

    if(visits){
      const week = weekdays(daily), averages = week.map(item => item.average), best = averages.indexOf(Math.max(...averages));
      out.push(card("요일별 방문", make("p", "rp-lead", `${DAYS[best]}요일 최다`), bars(averages, { labels:DAYS, name:`요일별 하루 평균 방문, ${DAYS[best]}요일이 가장 많음` })));
      const hours = (report.hours || []).map(Number);
      if(hours.length === 24){
        const peak = hours.indexOf(Math.max(...hours));
        out.push(card("시간대별 방문", make("p", "rp-lead", `${clock(peak)} 최다`), bars(hours, { labels:["0시", "6시", "12시", "18시", "24시"], name:`시간대별 방문, ${clock(peak)}가 가장 많음` })));
      }
    }
    if(Array.isArray(report.around_hours)){
      const near = report.around_hours.map(Number), peak = near.indexOf(Math.max(...near));
      out.push(card("시간대별 근처 사람", make("p", "rp-lead", `${clock(peak)} 최다`), bars(near, { labels:["0시", "6시", "12시", "18시", "24시"], name:`시간대별 근처 사람, ${clock(peak)}가 가장 많음` })));
    }

    const visitors = count(now.visitors), returning = count(now.returning);
    out.push(card("손님", figures([
      [pro ? text(visitors) : "—", "방문 회원", pro ? "" : "PRO"],
      [pro ? text(returning) : "—", "다시 온 회원", pro ? (visitors ? `${Math.round(returning / visitors * 100)}%` : "") : "PRO"],
      [views?.benefits_allowed === true ? text(views.recorded_redemptions) : "—", "혜택 사용", views?.benefits_allowed === true ? "" : "PRO"]
    ])));
    out.push(card("매장 조회", figures([[text(views?.account_days), "회원"], [text(views?.anonymous_account_days), "게스트"]])));
    out.push(card("게임", figures([[text(now.challenges), "도전"], [text(report.bosses), "새 보스"]]), boss ? make("p", "rp-boss", `지금 보스 ${boss}`) : null));

    if(daily.length){
      const values = daily.map(row => count(row.visits) || 0), seen = new Map((views?.daily || []).map(row => [String(row.day), row]));
      const details = make("details", "rp-days"), table = make("table"), body = make("tbody"), top = make("tr");
      ["날짜", "방문", "회원 조회", "게스트 조회"].forEach(label => { const cell = make("th", "", label); cell.scope = "col"; top.append(cell); });
      daily.forEach(row => { const line = make("tr"), at = String(row.day); line.append(make("td", "", `${Number(at.slice(8))}일 ${DAYS[weekdayOf(at)]}`), make("td", "", text(row.visits)), make("td", "", text(seen.get(at)?.account_days)), make("td", "", text(seen.get(at)?.anonymous_account_days))); body.append(line); });
      const thead = make("thead"); thead.append(top); table.append(thead, body);
      details.append(make("summary", "", "날짜별 숫자"), table);
      out.push(card("날짜별 방문", visits ? bars(values, { labels:["1일", `${daily.length}일`], name:"날짜별 방문" }) : make("p", "rp-lead", "방문 기록 없음"), details));
    }

    const notes = make("details", "rp-notes");
    notes.append(make("summary", "", "집계 기준"), make("p", "", "방문과 도전은 회원이 앱에서 남긴 기록입니다. 조회는 매장 화면을 본 횟수로, 같은 사람은 하루에 한 번만 셉니다. 게스트는 로그인하지 않고 본 횟수이며 방문객·고유 인원으로 집계하지 않습니다. 원본 조회 기록은 180일 보관 후 집계만 남습니다. 근처는 앱을 켠 사람이 매장 100m 안을 지나간 횟수입니다. 요일별 숫자는 하루 평균입니다. 앱을 쓰지 않은 손님, 매출, 가드는 포함하지 않습니다."));
    out.push(notes);
    root.replaceChildren(...out);
  }

  window.BiteBossStoreReport = Object.freeze({ render, advise, weekdays });
})();
