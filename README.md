# odsz – Európa állapottérkép

Egyetlen Cloudflare Worker: a térkép oldala (`public/`) és a közös állapot szerver-része (`/api/terkep`, `src/worker.ts`).
Az állapotot Upstash Redis tárolja, az azonnali frissítést Pusher Channels hozza.

## Felépítés
| Cím | Mi ez |
|---|---|
| `/odsz/` | kezdőoldal csempékkel (`public/index.html`) |
| `/odsz/eas/` | Európa állapottérkép (`public/eas/`) |
| `/odsz/eas/api/terkep` | az EAS közös állapota (`src/worker.ts`) |

Egy domain gyökerén (előtag nélkül) is ugyanígy működik (`/`, `/eas/`, …): az oldalak relatív címeken hivatkoznak, az `/odsz` előtagot a `src/worker.ts` elején lévő `ELOTAG` állítja.
Az EAS előnézeti képe (`public/eas/elonezet.webp`) az `eas/europa.js` adataiból készült, néhány országot demó színekkel jelölve.

**Új alkalmazás hozzáadása:** új mappa a `public/` alatt (pl. `public/uj/index.html`), a mappa neve a `src/worker.ts`-ben a `MAPPAK` listába, a `wrangler.jsonc` `run_worker_first` listájába a `/uj` és `/odsz/uj` címek, és egy új csempe a `public/index.html`-ben.

## Telepítés
Cloudflare → Workers & Pages → Create → Import a repository → ez a repó, a projekt neve `odsz` (egyezzen a `wrangler.jsonc`-ban lévő névvel),
telepítés parancs: `npx wrangler deploy`.

## Változók (Settings → Variables and secrets, "Secret" típussal)
| Név | Mire |
|---|---|
| `KV_REST_API_URL`, `KV_REST_API_TOKEN` | Upstash Redis (kötelező) |
| `PUSHER_APP_ID`, `PUSHER_KEY`, `PUSHER_SECRET`, `PUSHER_CLUSTER` | azonnali értesítés (nem kötelező) |
| `TERKEP_KOD` | ha be van állítva, módosítani csak ezzel a kóddal lehet (nem kötelező) |

Ellenőrzés: `<cím>/eas/api/terkep` → `"ok":true`.
