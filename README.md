# Markedsdag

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

## Fase 2 – Android-app med baggrunds-geofencing
Capacitor-indpakning bygget som APK via GitHub Actions (gratis): geofences for de ~90 nærmeste butikker (dwell = ventetid), stor zone der henter nye butikker når man flytter sig, notifikation med "Åbn listen", "Ikke nu i dag" og "Fik du det hele?", samt lokale påmindelser om garantier.
