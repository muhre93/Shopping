# Shopping

Husstandens fælles indkøbsliste og kvitteringsarkiv. Android først, helt gratis (Firebase Spark + Cloudflare Workers, intet betalingskort).

## Det kan den
- Skriv eller indtal: "2 l sødmælk og rugbrød til Netto, og kylling og bleer i Rema 1000". Varerne bliver delt op på butikker og varegrupper.
- Liste pr. butik + "Hvilken som helst butik", sorteret i farvede varegrupper (rækkefølgen kan sættes pr. butik).
- Store tjekbokse, hvem-tog-den, fortryd, dubletter lægges sammen, faste varer som hurtigknapper.
- "Alt købt i Meny" – knap eller tekst/tale. Varerne gemmes som en indkøbstur, kan fortrydes, og appen spørger om bonen.
- Kvitteringer: billede (komprimeret) eller PDF (op til 10 MB) gemt i Firestore i stykker. Søgning, kategorier, garanti/reklamationsret med "udløber snart".
- Finder nærmeste butik via GPS + OpenStreetMap, når appen åbnes. Cirkel og ventetid kan indstilles.
- Virker offline i butikken (Firestore-cache + service worker).

## Opsætning
1. **Firebase** (gratis Spark-plan): opret projekt → slå Google-login til → opret Firestore → tilføj Web-app → kopiér `firebaseConfig` ind i `js/config.js`.
2. Under *Authentication → Settings → Authorized domains* tilføjes `muhre93.github.io`.
3. Kopiér `firestore.rules` ind under *Firestore → Regler* og udgiv.
4. **AI (valgfrit):** Workeren `markedsdag-ai` kører på Cloudflare. Læg en gratis Gemini-nøgle ind som hemmelighed `GEMINI_API_KEY` og sæt `workerUrl: 'https://markedsdag-ai.muhre93.workers.dev'` i `js/config.js`.
5. GitHub Pages: Settings → Pages → Deploy from branch `main` / root.

Uden Firebase-opsætning kører appen i lokal demo-tilstand på telefonen.

## Datamodel (Firestore)
```
households/{hid}                 name, owner, memberEmails[]
  items/{id}                     name, qty, unit, store, category, checked, checkedBy(Name), addedBy(Name), addedAt, note
  trips/{id}                     store, date, by(Name), items[{name, qty, unit, category, from}]
  receipts/{id}                  title, store, date, amount, category, warrantyMonths, serial, note, thumb, file{type,name,chunks,size}, tripId
    chunks/{i}                   d (del af filen som data-URL, max 700.000 tegn)
  settings/main                  categoryOrder{butik:[grupper]}, hiddenQuick[], receiptCats[]
```
Telefonens egne indstillinger (cirkel, ventetid, pauser) ligger i `localStorage`.

## Android-app og ur
GitHub Actions bygger to APK'er ved hvert push og lægger dem under **Releases → latest**:
- `Shopping.apk` – telefonen. Native Google-login, talegenkendelse, geofences (op til 90 butikker + en 8 km zone der henter nye butikker), notifikation ved ankomst (efter ventetiden) og "Fik du det hele?" ved afgang.
- `Shopping-ur.apk` – Wear OS (Galaxy Watch). Tryk, tal, og varerne lander på listen via Cloudflare Workeren (`/watch/add`). Uret får husstand + nøgle fra telefonen via Wear Data Layer (Indstillinger → Ur → Forbind ur).

Signering: `native/shopping.jks` (SHA-1 `43:E8:16:80:F2:F5:65:5A:55:8E:06:EA:E7:C2:4F:33:95:F2:9E:3E`, registreret i Firebase).
Native kode: `native/android` (plugin `ShoppingNative`) og `native/wear`. `scripts/patch-android.mjs` lægger dem ind i det genererede Capacitor-projekt.

### Installér på uret (sideload)
1. Ur: Indstillinger → Om uret → Software → tryk 7 gange på *Softwareversion* (udviklerindstillinger).
2. Ur: Udviklerindstillinger → slå *ADB-fejlfinding* og *Trådløs fejlfinding* til.
3. Telefon: installér fx *Bugjaeger* eller *Wear Installer 2* fra Play Butik, par med koden fra uret og installér `Shopping-ur.apk`.
