// Udfyld firebaseConfig fra Firebase-konsollen (Projektindstillinger → Dine apps → Web-app).
// Så længe den er null, kører appen i lokal demo-tilstand på telefonen.
export const CONFIG = {
  firebase: null,
  // Cloudflare Worker der kalder Gemini (AI-parser). Tom = kun den lokale danske parser.
  workerUrl: '',
};
