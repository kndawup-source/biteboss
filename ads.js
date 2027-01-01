(() => {
  "use strict";

  // Domain module. Shared dependencies are injected by app.js through
  // live accessors; private state belongs to this module.
  function createAds(bridge){
    const storeListAdSelection = new Map();

    let storeListAdObserver = null;

    function adRegionKeyForStore(store){
      return [String(store?.city || "").trim(), String(store?.district || "").trim()].filter(Boolean).join(" ").trim();
    }

    function currentAdRegion(){
      const takeoverStore=bridge.takeoverUi?.storeId ? bridge.stores.find(store => String(store.id) === String(bridge.takeoverUi.storeId)) : null;
      if(takeoverStore) return adRegionKeyForStore(takeoverStore);
      if(!bridge.lastPosition?.coords) return "";
      const nearby=bridge.stores.filter(store => Number.isFinite(Number(store.latitude)) && Number.isFinite(Number(store.longitude)))
        .map(store => ({ store, distance:(0, bridge.localStoreDistance)(store) }))
        .filter(item => Number.isFinite(item.distance))
        .sort((a,b) => a.distance-b.distance)[0]?.store;
      return adRegionKeyForStore(nearby);
    }

    function campaignMatchesPlacement(campaign, placement){
      const value=String(campaign?.placement || "both");
      if(value === "all") return true;
      if(value === "store_list_bottom") return placement === "store_list" || placement === "takeover_bottom";
      if(value === "both") return placement === "home" || placement === "takeover";
      return value === placement;
    }

    function campaignMatchesRegion(campaign){
      if(String(campaign?.target_type || "all") !== "region") return true;
      const target=String(campaign?.target_region || "").replace(/\s+/g," ").trim();
      const current=currentAdRegion().replace(/\s+/g," ").trim();
      return Boolean(target && current && (current === target || current.includes(target) || target.includes(current)));
    }

    function campaignStoreProfile(campaign){
      if(!campaign) return { photoUrl:"", storeName:"" };
      const targetStoreId=String(campaign.target_store_id || "").trim();
      const targetStore=targetStoreId
        ? bridge.stores.find(store=>String(store.id)===targetStoreId) || null
        : null;
      return {
        photoUrl:String(
          targetStore?.photo_url
          || campaign.store_photo_url
          || campaign.profile_image_url
          || campaign.photo_url
          || ""
        ).trim(),
        storeName:String(
          targetStore?.name
          || campaign.store_name
          || campaign.advertiser_name
          || "광고"
        ).trim()
      };
    }

    function campaignImageForPlacement(campaign, placement){
      if(placement === "store_list" || placement === "takeover_bottom") return String(campaign?.store_list_image_url || "").trim();
      return String(campaign?.image_url || "").trim();
    }

    function activeCampaignFor(placement){
      const now=Date.now();
      const rows=Array.isArray(bridge.config.ad_public_campaigns) ? bridge.config.ad_public_campaigns : [];
      const eligible=rows.filter(item => {
        if(!item?.id || !campaignImageForPlacement(item,placement) || !item.is_active) return false;
        const start=item.starts_at ? new Date(item.starts_at).getTime() : 0;
        const end=item.ends_at ? new Date(item.ends_at).getTime() : Infinity;
        return start <= now && end > now && campaignMatchesPlacement(item,placement) && campaignMatchesRegion(item);
      });
      if(!eligible.length) return null;

      // Priority is authoritative. When several eligible campaigns share the
      // highest priority, choose one at random so inventory rotates fairly.
      const highestPriority=eligible.reduce((max,item) => Math.max(max,Number(item.sort_order || 0)), -Infinity);
      const topTier=eligible.filter(item => Number(item.sort_order || 0) === highestPriority);
      return topTier[Math.floor(Math.random()*topTier.length)] || null;
    }

    function storeListCampaignFor(page=1){
      const now=Date.now();
      const rows=Array.isArray(bridge.config.ad_public_campaigns) ? bridge.config.ad_public_campaigns : [];
      const eligible=rows.filter(item=>{
        if(!item?.id || !campaignImageForPlacement(item,"store_list") || !item.is_active) return false;
        const start=item.starts_at ? new Date(item.starts_at).getTime() : 0;
        const end=item.ends_at ? new Date(item.ends_at).getTime() : Infinity;
        return start <= now && end > now && campaignMatchesPlacement(item,"store_list") && campaignMatchesRegion(item);
      });
      if(!eligible.length) return null;

      const highestPriority=eligible.reduce((max,item)=>Math.max(max,Number(item.sort_order || 0)),-Infinity);
      const topTier=eligible.filter(item=>Number(item.sort_order || 0)===highestPriority);
      const signature=topTier.map(item=>String(item.creative_id || item.id)).sort().join(",");
      const key=`${Number(page)||1}:${signature}`;
      const cachedId=storeListAdSelection.get(key);
      const cached=topTier.find(item=>String(item.creative_id || item.id)===String(cachedId));
      if(cached) return cached;

      const selected=topTier[Math.floor(Math.random()*topTier.length)] || null;
      if(selected) storeListAdSelection.set(key,String(selected.creative_id || selected.id));
      return selected;
    }

    function storeListAdMarkup(campaign){
      const imageUrl=campaignImageForPlacement(campaign,"store_list");
      if(!campaign?.id || !imageUrl) return "";
      const clickUrl=/^https?:\/\//i.test(String(campaign.click_url || "")) ? String(campaign.click_url) : "";
      const tag=clickUrl ? "a" : "div";
      const href=clickUrl ? ` href="${(0, bridge.escapeAttr)(clickUrl)}" target="_blank" rel="noopener noreferrer"` : "";
      return `<${tag} class="store-list-ad" data-store-list-ad="${(0, bridge.escapeAttr)(campaign.id)}" data-store-list-ad-creative="${(0, bridge.escapeAttr)(campaign.creative_id || `primary:${campaign.id}`)}" data-store-list-ad-store="${(0, bridge.escapeAttr)(campaign.target_store_id || "")}"${href}><img src="${(0, bridge.escapeAttr)(imageUrl)}" alt="" loading="lazy" decoding="async" /></${tag}>`;
    }

    function bindStoreListAd(campaign){
      storeListAdObserver?.disconnect();
      storeListAdObserver=null;
      const node=(0, bridge.$)("#storeList [data-store-list-ad]");
      if(!node || !campaign?.id) return;

      node.addEventListener("click",event=>{
        const clickUrl=/^https?:\/\//i.test(String(campaign.click_url || "")) ? String(campaign.click_url) : "";
        if(!clickUrl){
          event.preventDefault();
          return;
        }
        trackAdEvent(campaign.id,"click",`${bridge.adSessionKey}:store-list:${bridge.storePage}`,{
          store_id:campaign.target_store_id || "",
          placement:"store_list", creative_id:campaign.creative_id || `primary:${campaign.id}`
        });
      });

      const trackVisible=()=>{
        if(node.dataset.impressionTracked==="1") return;
        node.dataset.impressionTracked="1";
        trackAdEvent(campaign.id,"impression",`${bridge.adSessionKey}:store-list:${bridge.storePage}`,{
          store_id:campaign.target_store_id || "",
          placement:"store_list", creative_id:campaign.creative_id || `primary:${campaign.id}`
        });
      };

      if("IntersectionObserver" in window){
        storeListAdObserver=new IntersectionObserver(entries=>{
          if(entries.some(entry=>entry.isIntersecting && entry.intersectionRatio>=0.5)){
            trackVisible();
            storeListAdObserver?.disconnect();
            storeListAdObserver=null;
          }
        },{threshold:[0.5]});
        storeListAdObserver.observe(node);
      }else{
        trackVisible();
      }
    }

    async function loadBanner(){
      const banner = (0, bridge.$)("#homeAdBanner");
      const image = (0, bridge.$)("#homeAdImage");
      if(!banner || !image || !window.sb) return;

      let homeCampaign=activeCampaignFor("home");
      let takeoverCampaign=activeCampaignFor("takeover");

      // Legacy fallback until an administrator opens the Ads page once and the
      // public campaign config is synchronized.
      if(!Array.isArray(bridge.config.ad_public_campaigns) || !bridge.config.ad_public_campaigns.length){
        const { data, error } = await sb.rpc("biteboss_active_banner");
        if(error) console.warn("BiteBoss banner:", error);
        else if(data?.id && data?.image_url){ homeCampaign=data; takeoverCampaign=data; }
      }

      bridge.activeBanner = homeCampaign;
      if(bridge.takeoverUi) renderTakeoverAd(takeoverCampaign);
      if(!homeCampaign){
        banner.classList.add("hidden");
        banner.removeAttribute("href");
        banner.onclick=null;
        image.removeAttribute("src");
        image.onerror=null;
        return;
      }

      const homeProfile=campaignStoreProfile(homeCampaign);
      const homeProfileImage=(0, bridge.$)("#homeAdProfileImage");
      const homeProfileFallback=(0, bridge.$)("#homeAdProfileFallback");
      if(homeProfileImage){
        if(homeProfile.photoUrl){
          homeProfileImage.src=homeProfile.photoUrl;
          homeProfileImage.alt=`${homeProfile.storeName} 매장 사진`;
          homeProfileImage.classList.remove("hidden");
          if(homeProfileFallback) homeProfileFallback.classList.add("hidden");
        }else{
          homeProfileImage.removeAttribute("src");
          homeProfileImage.classList.add("hidden");
          if(homeProfileFallback){
            homeProfileFallback.textContent=Array.from(homeProfile.storeName)[0] || "B";
            homeProfileFallback.classList.remove("hidden");
          }
        }
      }
      image.src = homeCampaign.image_url;
      image.alt = homeCampaign.advertiser_name ? `${homeCampaign.advertiser_name} sponsored banner` : "Sponsored banner";
      banner.href = /^https?:\/\//i.test(String(homeCampaign.click_url || "")) ? homeCampaign.click_url : "#";
      banner.classList.remove("hidden");
      banner.onclick = event => {
        if(!homeCampaign?.click_url){ event.preventDefault(); return; }
        trackAdEvent(homeCampaign.id, "click", bridge.adSessionKey, { store_id:homeCampaign.target_store_id || "", placement:"home", creative_id:homeCampaign.creative_id || `primary:${homeCampaign.id}` });
      };
      image.onerror = () => { banner.classList.add("hidden"); image.removeAttribute("src"); };
      trackAdEvent(homeCampaign.id, "impression", bridge.adSessionKey, { store_id:homeCampaign.target_store_id || "", placement:"home", creative_id:homeCampaign.creative_id || `primary:${homeCampaign.id}` });
    }

    // Store promotion: in a partner store the store's own promotion comes first;
    // paid campaigns fill the slot only when the store has none.
    const STORE_PROMO_TTL_MS=5*60*1000;
    const STORE_PROMO_TIMEOUT_MS=2500;
    const storePromoCache=new Map();

    async function loadStorePromo(storeId){
      const cached=storePromoCache.get(storeId);
      if(cached && Date.now()-cached.at<STORE_PROMO_TTL_MS) return cached.promo;
      let timer=0;
      try{
        const result=await Promise.race([
          sb.rpc("biteboss_store_promo_public_v109",{p_store_id:storeId}),
          new Promise((_,reject)=>{ timer=setTimeout(()=>reject(new Error("STORE_PROMO_TIMEOUT")),STORE_PROMO_TIMEOUT_MS); })
        ]);
        if(result.error) throw result.error;
        storePromoCache.set(storeId,{at:Date.now(),promo:result.data || null});
        return result.data || null;
      }catch(error){
        console.warn("BiteBoss store promo:",error);
        return null;
      }finally{ clearTimeout(timer); }
    }

    // Benefit screen: only the store's own promotion, never a paid campaign.
    let benefitPromoSeq=0;
    function hideBenefitPromo(){
      benefitPromoSeq+=1;
      (0, bridge.$)("#benefitPromoSlot")?.classList.add("hidden");
    }
    async function renderBenefitPromo(storeId){
      hideBenefitPromo();
      const seq=benefitPromoSeq, id=String(storeId || "").trim();
      if(!id || !window.sb) return;
      const promo=await loadStorePromo(id);
      if(seq!==benefitPromoSeq || !promo) return;
      const node=(0, bridge.$)("#benefitPromo");
      if(node && window.BiteBossStorePromo?.fill(node,promo)) (0, bridge.$)("#benefitPromoSlot")?.classList.remove("hidden");
    }

    async function renderTakeoverAd(campaign=activeCampaignFor("takeover")){
      const storeId=String(bridge.takeoverUi?.storeId || "");
      const store=bridge.stores.find(item=>String(item.id)===storeId);
      if(storeId && window.sb && String(store?.partnership_status || "partnered")==="partnered"){
        const promo=await loadStorePromo(storeId);
        if(String(bridge.takeoverUi?.storeId || "")!==storeId) return;
        const node=(0, bridge.$)("#takeoverPromo");
        if(promo && node && window.BiteBossStorePromo?.fill(node,promo)){
          hideTakeoverAd();
          (0, bridge.$)("#takeoverPromoSlot")?.classList.remove("hidden");
          return;
        }
      }
      (0, bridge.$)("#takeoverPromoSlot")?.classList.add("hidden");
      // One paid banner at a time: the higher priority wins, and a tie goes to the quieter place at the bottom.
      const foot=activeCampaignFor("takeover_bottom");
      const atFoot=Boolean(foot) && (!campaign?.id || Number(foot.sort_order || 0)>=Number(campaign.sort_order || 0));
      renderTakeoverCampaign(atFoot ? null : campaign);
      renderTakeoverFoot(atFoot ? foot : null);
    }

    // The same banner as in the store list, under the waiting game.
    let footShown="";
    function renderTakeoverFoot(campaign){
      const slot=(0, bridge.$)("#takeoverFootAd");
      if(!slot) return;
      const markup=campaign ? storeListAdMarkup(campaign) : "", shown=markup ? String(campaign.creative_id || campaign.id) : "";
      if(shown && shown===footShown) return;
      footShown=shown;
      slot.innerHTML=markup ? `${markup}<span class="takeover-ad-badge">광고</span>` : "";
      if(!markup){ slot.classList.add("hidden"); return; }
      slot.classList.remove("hidden");
      const storeId=String(bridge.takeoverUi?.storeId || ""), link=slot.querySelector("a");
      const track=type=>trackAdEvent(campaign.id,type,`${bridge.adSessionKey}:takeover-bottom:${storeId}`,{ store_id:campaign.target_store_id || storeId, placement:"takeover_bottom", creative_id:campaign.creative_id || `primary:${campaign.id}` });
      link?.addEventListener("click",()=>track("click"));
      const image=slot.querySelector("img");
      image.loading="eager";
      image.addEventListener("error",()=>renderTakeoverFoot(null));
      track("impression");
    }

    function hideTakeoverAd(){
      renderTakeoverFoot(null);
      (0, bridge.$)("#takeoverPromoSlot")?.classList.add("hidden");
      const slot=(0, bridge.$)("#takeoverAdSlot");
      const link=(0, bridge.$)("#takeoverAdLink");
      const image=(0, bridge.$)("#takeoverAdImage");
      if(slot) slot.classList.add("hidden");
      if(link){ link.removeAttribute("href"); link.onclick=null; }
      if(image){ image.removeAttribute("src"); image.onerror=null; }
    }

    function renderTakeoverCampaign(campaign){
      const slot=(0, bridge.$)("#takeoverAdSlot");
      const link=(0, bridge.$)("#takeoverAdLink");
      const image=(0, bridge.$)("#takeoverAdImage");
      const advertiser=(0, bridge.$)("#takeoverAdAdvertiser");
      const profileImage=(0, bridge.$)("#takeoverAdProfileImage");
      const profileFallback=(0, bridge.$)("#takeoverAdProfileFallback");
      if(!slot || !link || !image || !campaign?.id || !campaign?.image_url){
        hideTakeoverAd();
        return;
      }

      const storeId=String(bridge.takeoverUi?.storeId || "");
      const profile=campaignStoreProfile(campaign);
      if(profileImage){
        if(profile.photoUrl){
          profileImage.src=profile.photoUrl;
          profileImage.alt=`${profile.storeName} 매장 사진`;
          profileImage.classList.remove("hidden");
          if(profileFallback) profileFallback.classList.add("hidden");
        }else{
          profileImage.removeAttribute("src");
          profileImage.classList.add("hidden");
          if(profileFallback){
            profileFallback.textContent=Array.from(profile.storeName)[0] || "B";
            profileFallback.classList.remove("hidden");
          }
        }
      }
      image.src=String(campaign.image_url);
      image.alt=campaign.advertiser_name ? `${campaign.advertiser_name} 광고` : "Sponsored";
      if(advertiser) advertiser.textContent=String(campaign.advertiser_name || "광고");
      const clickUrl=/^https?:\/\//i.test(String(campaign.click_url || "")) ? String(campaign.click_url) : "";
      if(clickUrl) link.href=clickUrl; else link.removeAttribute("href");
      link.onclick=event=>{
        if(!clickUrl){ event.preventDefault(); return; }
        trackAdEvent(campaign.id,"click",`${bridge.adSessionKey}:takeover:${storeId}`,{ store_id:campaign.target_store_id || storeId, placement:"takeover", creative_id:campaign.creative_id || `primary:${campaign.id}` });
      };
      image.onerror=hideTakeoverAd;
      slot.classList.remove("hidden");
      trackAdEvent(campaign.id,"impression",`${bridge.adSessionKey}:takeover:${storeId}`,{ store_id:campaign.target_store_id || storeId, placement:"takeover", creative_id:campaign.creative_id || `primary:${campaign.id}` });
    }

    function rememberAdAttribution(campaign, eventType, storeId=""){
      if(!campaign?.id) return;
      const targetStoreId=String(campaign.target_store_id || storeId || "").trim();
      if(!targetStoreId) return;
      try{
        sessionStorage.setItem("biteboss-ad-attribution",JSON.stringify({
          campaign_id:String(campaign.campaign_id || campaign.id),
          creative_id:String(campaign.creative_id || `primary:${campaign.campaign_id || campaign.id}`),
          target_store_id:targetStoreId,
          event_type:String(eventType||"impression"),
          at:Date.now()
        }));
      }catch{}
    }

    async function trackAdEvent(campaignId, eventType, sessionKey=bridge.adSessionKey, context={}){
      if(!campaignId || !window.sb) return;
      const rows=Array.isArray(bridge.config.ad_public_campaigns)?bridge.config.ad_public_campaigns:[];
      const creativeId=String(context.creative_id || "").trim();
      const campaign=rows.find(row=>String(row.campaign_id || row.id)===String(campaignId) && (!creativeId || String(row.creative_id || `primary:${row.id}`)===creativeId))
        || rows.find(row=>String(row.campaign_id || row.id)===String(campaignId))
        || {id:campaignId,campaign_id:campaignId,creative_id:creativeId || `primary:${campaignId}`};
      const resolvedCreativeId=creativeId || String(campaign.creative_id || `primary:${campaignId}`);
      const storeId=String(context.store_id || campaign.target_store_id || "").trim();
      rememberAdAttribution(campaign,eventType,storeId);
      try{
        const legacy = await sb.rpc("biteboss_track_ad_event_v8179", {
          p_campaign_id:campaignId,
          p_event_type:eventType,
          p_session_key:sessionKey,
          p_store_id:storeId || null,
          p_placement:String(context.placement || "")
        });
        if(legacy.error) console.warn("BiteBoss ad tracking:", legacy.error);
        const creative = await sb.rpc("biteboss_track_ad_creative_event_v8211", {
          p_campaign_id:campaignId,
          p_creative_id:resolvedCreativeId,
          p_event_type:eventType,
          p_session_key:sessionKey,
          p_store_id:storeId || null,
          p_placement:String(context.placement || "")
        });
        if(creative.error && !String(creative.error.message||"").includes("Could not find the function")) console.warn("BiteBoss creative tracking:",creative.error);
      }catch(error){
        console.warn("BiteBoss ad tracking:", error);
      }
    }

    async function trackAdConversion(storeId, eventType){
      const id=String(storeId||""); if(!id || !window.sb) return;
      try{
        const raw=sessionStorage.getItem("biteboss-ad-attribution");
        const attribution=raw?JSON.parse(raw):null;
        if(!attribution?.campaign_id || String(attribution.target_store_id)!==id) return;
        // The 7-day window, the contact-before-event order and the once-per-window
        // rule are checked by the server with server time (1.0.2 SQL).
        await trackAdEvent(attribution.campaign_id,eventType,`${bridge.adSessionKey}:conversion:${id}`,{store_id:id,placement:"conversion",creative_id:attribution.creative_id || `primary:${attribution.campaign_id}`});
      }catch{}
    }

    return Object.freeze({ renderBenefitPromo, hideBenefitPromo, adRegionKeyForStore, currentAdRegion, campaignMatchesPlacement, campaignMatchesRegion, campaignStoreProfile, campaignImageForPlacement, activeCampaignFor, storeListCampaignFor, storeListAdMarkup, bindStoreListAd, loadBanner, hideTakeoverAd, renderTakeoverAd, rememberAdAttribution, trackAdEvent, trackAdConversion });
  }

  window.BiteBossAds = Object.freeze({ createAds });
})();
