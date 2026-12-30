/* BiteBoss public runtime configuration */
window.BITEBOSS_CONFIG = Object.freeze({
  supabaseUrl: "https://gxwdnnrrtjvrphxpeiuq.supabase.co",
  // Kakao Maps JavaScript key (public by design; limited to the domains registered at Kakao).
  kakaoMapKey: "dc1925e7d9ad6251b79067a283d8dc1a",
  supabaseAnonKey: "sb_publishable_w6YS7vp8wgeEjk-BNkwD5g_J-tPz9Cq",
  privacyUrl: "./privacy-policy.html",
  supportUrl: "./support.html",
  // Public HTTPS URL used for Crew invite links in native builds.
  // Example: "https://biteboss.example.com/"
  publicAppUrl: "https://biteboss.dasaft.com/",
  // Optional HTTPS origin for /api/* calls in the native build.
  // If empty, native-only auto-import is skipped safely.
  apiBaseUrl: "https://biteboss.dasaft.com/",
  // Xcode Debug = "sandbox", TestFlight/App Store = "production".
  pushEnvironment: "production",
  appStoreBuild: true,
  appNamespace: "biteboss",
  nearbyRadiusM: 3000,
  nearbyLimit: 5,
  defaultSplashImageUrl: ""
});
