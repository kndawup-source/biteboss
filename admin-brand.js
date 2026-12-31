/* 모든 앱이 함께 쓰는 "브랜드·회사 정보" 화면.
 * 앱에서는 mount({ root, load, save, upload })만 연결하면 됩니다. */
(() => {
  "use strict";
  const FIELDS = [
    ["operator", "운영사 이름(상호)", 60, "예: 다사프트"],
    ["representative", "대표자", 40, ""],
    ["business_number", "사업자등록번호", 20, "000-00-00000"],
    ["mail_order_number", "통신판매업 신고번호", 40, "해당하는 경우에만"],
    ["email", "문의 메일", 80, "help@example.com"],
    ["phone", "문의 전화", 30, "선택"],
    ["address", "사업장 주소", 120, "", true],
    ["privacy_officer", "개인정보 보호책임자", 40, "강찬희 (DASAFT 운영 총괄)"],
    ["location_officer", "위치정보 관리책임자", 40, "강찬희 (DASAFT 운영 총괄)"],
    ["data_region", "개인정보 보관 국가", 80, "예: 싱가포르(Supabase), 미국(Vercel, Apple)", true]
  ];
  const ICONS = [["icon_512", 512, 1], ["icon_192", 192, 1], ["icon_180", 180, 1], ["icon_maskable", 512, .78]];

  function validateCompany(values){
    if(values.email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(values.email)) return "문의 메일 주소를 확인하세요.";
    if(values.business_number && !/^\d{3}-?\d{2}-?\d{5}$/.test(values.business_number)) return "사업자등록번호는 숫자 10자리입니다.";
    return "";
  }

  async function decode(file){
    const url = URL.createObjectURL(file);
    try{
      const image = new Image();
      await new Promise((resolve, reject) => { image.onload = resolve; image.onerror = () => reject(new Error("이미지를 읽지 못했습니다. PNG나 JPG 파일인지 확인하세요.")); image.src = url; });
      return image;
    }finally{ URL.revokeObjectURL(url); }
  }

  function draw(image, width, height, scale, type, quality){
    const canvas = document.createElement("canvas");
    canvas.width = width; canvas.height = height;
    const ctx = canvas.getContext("2d");
    // Icons must be opaque. Reuse the picture's own corner colour as background.
    ctx.drawImage(image, 0, 0, 1, 1, 0, 0, 1, 1);
    const [r, g, b, a] = ctx.getImageData(0, 0, 1, 1).data;
    ctx.fillStyle = a > 200 ? `rgb(${r},${g},${b})` : "#ffffff";
    ctx.fillRect(0, 0, width, height);
    const ratio = Math.max(width / image.naturalWidth, height / image.naturalHeight) * scale;
    const w = image.naturalWidth * ratio, h = image.naturalHeight * ratio;
    ctx.imageSmoothingQuality = "high";
    ctx.drawImage(image, (width - w) / 2, (height - h) / 2, w, h);
    return new Promise((resolve, reject) => canvas.toBlob(blob => blob ? resolve(blob) : reject(new Error("이미지를 만들지 못했습니다.")), type, quality));
  }

  function mount({ root, load, save, upload }){
    const field = ([name, label, max, placeholder, wide]) => `<label class="${wide ? "is-wide" : ""}">${label}<input class="input" name="${name}" maxlength="${max}" placeholder="${placeholder}" autocomplete="off"/></label>`;
    root.innerHTML = `<div class="brand-grid">
      <form class="brand-card" data-brand="icon"><h3>앱 아이콘</h3><p>홈 화면, 브라우저 탭, 설치한 앱에 표시됩니다. 1024×1024 이상의 정사각형 이미지를 올리세요. 모서리는 기기가 알아서 둥글게 자릅니다.</p>
        <div class="brand-preview is-icon">기본 아이콘</div><input class="brand-file" type="file" accept="image/png,image/jpeg,image/webp" aria-label="앱 아이콘 파일" required/><button class="primary-btn" type="submit">아이콘 저장</button><p class="brand-status" role="status"></p></form>
      <form class="brand-card" data-brand="share"><h3>공유 대표 이미지</h3><p>카카오톡이나 SNS에 링크를 보낼 때 표시됩니다. 1200×630 이미지를 권장하며, 비율이 다르면 가운데를 기준으로 자릅니다.</p>
        <div class="brand-preview is-share">기본 이미지</div><input class="brand-file" type="file" accept="image/png,image/jpeg,image/webp" aria-label="공유 대표 이미지 파일" required/><button class="primary-btn" type="submit">공유 이미지 저장</button><p class="brand-status" role="status"></p></form>
      <form class="brand-card is-wide" data-brand="company"><h3>회사 정보</h3><p>고객지원, 약관, 개인정보 처리방침, 제휴 안내 페이지에 표시됩니다. 비워 둔 항목은 표시하지 않습니다. 요금 문구는 매장 > 제휴 안내에서 바꿉니다.</p>
        <div class="brand-form">${FIELDS.map(field).join("")}<button class="primary-btn is-wide" type="submit">회사 정보 저장</button></div><p class="brand-status" role="status"></p></form>
    </div>`;
    const forms = Object.fromEntries([...root.querySelectorAll("form")].map(form => [form.dataset.brand, form]));
    let current = {};

    function paint(){
      const show = (form, url, fallback) => {
        const box = form.querySelector(".brand-preview");
        box.textContent = url ? "" : fallback;
        if(url){ const image = new Image(); image.alt = "현재 이미지"; image.src = url; box.appendChild(image); }
      };
      show(forms.icon, current.icon_512, "기본 아이콘");
      show(forms.share, current.share, "기본 이미지");
      FIELDS.forEach(([name]) => { forms.company.elements[name].value = current.company?.[name] || ""; });
    }
    async function refresh(){ current = { ...(await load() || {}) }; paint(); }

    function bind(form, work){
      form.addEventListener("submit", async event => {
        event.preventDefault();
        const button = form.querySelector("button[type=submit]"), status = form.querySelector(".brand-status");
        if(button.disabled) return;
        button.disabled = true; status.textContent = "저장하는 중…";
        try{
          const next = await work(form);
          await save(next);
          current = next; paint();
          form.querySelector("input[type=file]")?.closest("form").reset();
          if(form === forms.company) paint();
          status.textContent = "저장했습니다. 사이트에는 5분 안에 반영됩니다.";
        }catch(error){
          console.warn("Admin brand:", error);
          const text = String(error?.message || "");
          status.textContent = /[가-힣]/.test(text) ? text : `저장하지 못했습니다. (${text.slice(0, 100) || "알 수 없는 오류"})`;
        }finally{ button.disabled = false; }
      });
    }

    bind(forms.icon, async form => {
      const image = await decode(form.querySelector("input[type=file]").files[0]);
      if(Math.min(image.naturalWidth, image.naturalHeight) < 512) throw new Error("이미지가 작습니다. 가로세로 512px 이상을 올리세요.");
      const version = Date.now(), urls = {};
      for(const [key, size, scale] of ICONS) urls[key] = await upload(`brand/${key.replace("_", "-")}-${version}.png`, await draw(image, size, size, scale, "image/png"), "image/png");
      return { ...current, ...urls };
    });
    bind(forms.share, async form => {
      const image = await decode(form.querySelector("input[type=file]").files[0]);
      if(image.naturalWidth < 600) throw new Error("이미지가 작습니다. 가로 600px 이상을 올리세요.");
      return { ...current, share:await upload(`brand/share-${Date.now()}.jpg`, await draw(image, 1200, 630, 1, "image/jpeg", .9), "image/jpeg") };
    });
    bind(forms.company, async form => {
      const company = Object.fromEntries(FIELDS.map(([name]) => [name, form.elements[name].value.trim()]).filter(([, value]) => value));
      const problem = validateCompany(company);
      if(problem) throw new Error(problem);
      // 예전에 적은 요금 문구는 제휴 안내로 옮길 때까지 남겨 둔다.
      for(const key of ["price_partner", "price_pro"]) if(current.company?.[key]) company[key] = current.company[key];
      return { ...current, company };
    });
    return Object.freeze({ refresh });
  }

  window.AdminBrand = Object.freeze({ mount, validateCompany });
})();
