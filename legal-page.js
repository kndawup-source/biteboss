/* Shared behaviour for privacy-policy.html and support.html (kept external for CSP). */
(() => {
  const returnToProfile = event => {
    event.preventDefault();
    if(document.referrer){
      try{
        const ref = new URL(document.referrer);
        if(ref.origin === location.origin){
          history.back();
          return;
        }
      }catch{}
    }
    location.href = "./index.html#profile";
  };
  document.querySelectorAll("[data-return-profile]").forEach(link => link.addEventListener("click", returnToProfile));
})();
