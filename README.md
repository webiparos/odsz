# odsz – Európa állapottérkép

Egyetlen Cloudflare Worker: a térkép oldala (`public/`) és a közös állapot szerver-része (`/api/terkep`, `src/worker.ts`).
Az állapotot Upstash Redis tárolja, az azonnali frissítést Pusher Channels hozza.

Elérhető egy domain gyökerén és az `/odsz/` útvonal alatt is (az előtagot a `src/worker.ts` elején lévő `ELOTAG` állítja).
Az oldal relatív címeken hívja az API-t, ezért domainváltáskor a kódhoz nem kell nyúlni.

## Telepítés
Cloudflare → Workers & Pages → Create → Import a repository → ez a repó, a projekt neve `odsz` (egyezzen a `wrangler.jsonc`-ban lévő névvel),
telepítés parancs: `npx wrangler deploy`.

## Változók (Settings → Variables and secrets, "Secret" típussal)
| Név | Mire |
|---|---|
| `KV_REST_API_URL`, `KV_REST_API_TOKEN` | Upstash Redis (kötelező) |
| `PUSHER_APP_ID`, `PUSHER_KEY`, `PUSHER_SECRET`, `PUSHER_CLUSTER` | azonnali értesítés (nem kötelező) |
| `TERKEP_KOD` | ha be van állítva, módosítani csak ezzel a kóddal lehet (nem kötelező) |

Ellenőrzés: `<cím>/api/terkep` → `"ok":true`.
