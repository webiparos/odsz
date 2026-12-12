// Európa állapottérkép – önálló Cloudflare Worker (oldal + szerver-rész egy helyen).
//   /odsz/       kezdőoldal csempékkel
//   /odsz/eas/   az Európa állapottérkép, szerver-része: /odsz/eas/api/terkep (Upstash Redis + Pusher)
// Egy domain gyökerén (előtag nélkül) is ugyanígy működik: az oldal relatív címeken hívja az API-t.
//
// Változók (Cloudflare: Settings -> Variables and secrets, "Secret" típussal):
//   KV_REST_API_URL + KV_REST_API_TOKEN   Upstash Redis (kötelező)
//   PUSHER_APP_ID, PUSHER_KEY, PUSHER_SECRET, PUSHER_CLUSTER   azonnali értesítés (nem kötelező)
//   TERKEP_KOD   ha be van állítva, módosítani csak ezzel lehet (nem kötelező)

interface Env {
  ASSETS: { fetch(request: Request): Promise<Response> };
  KV_REST_API_URL?: string;
  KV_REST_API_TOKEN?: string;
  UPSTASH_REDIS_REST_URL?: string;
  UPSTASH_REDIS_REST_TOKEN?: string;
  TERKEP_KOD?: string;
  HAVI_KERET?: string;
  PUSHER_APP_ID?: string;
  PUSHER_KEY?: string;
  PUSHER_SECRET?: string;
  PUSHER_CLUSTER?: string;
}

const KULCS = 'terkep:allapot';
const VERZIO = 'terkep:v';
// Havi Redis-parancsszámláló (becslés): minden hívás annyit ad hozzá, ahány parancsot a szervernek küldtünk.
// Az Upstash ingyenes csomagja havi 500 000 parancsot enged; HAVI_KERET változóval átállítható.
const ALAP_HAVI_KERET = 500000;
const hasznalatKulcs = () => 'terkep:hasznalat:' + new Date().toISOString().slice(0, 7);
function hasznalatAdat(db: unknown, env: Env) {
  return { parancs: Number(db) || 0, keret: Number(env.HAVI_KERET) || ALAP_HAVI_KERET };
}
const CSATORNA = 'terkep';
const ESEMENY = 'valtozas';
const ALLAPOTOK = ['warning', 'alarm', 'blackout', 'restoration'];
// Országkód, vagy országon belüli zóna (pl. DE-AMP: Amprion szabályozási zóna).
const ORSZAG = /^[A-Z]{2}(-[A-Z0-9]{2,4})?$/;
// Ezek nem állíthatók (a térképen szürkék vagy nincsenek rajta); a szerver sem fogadja el őket.
const NEM_ALLITHATO = ['BY', 'AD', 'LI', 'MC', 'SM', 'VA', 'MT'];

type Tarolo = { url: string; token: string };

function valasz(adat: unknown, status = 200) {
  return new Response(JSON.stringify(adat), {
    status,
    headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' },
  });
}

function tarolo(env: Env): Tarolo | null {
  const url = env.KV_REST_API_URL || env.UPSTASH_REDIS_REST_URL;
  const token = env.KV_REST_API_TOKEN || env.UPSTASH_REDIS_REST_TOKEN;
  return url && token ? { url: url.replace(/\/$/, ''), token } : null;
}

// Több parancs egyetlen tranzakcióban (Upstash REST /multi-exec).
async function redis(t: Tarolo, parancsok: string[][]) {
  const v = await fetch(`${t.url}/multi-exec`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${t.token}`, 'Content-Type': 'application/json' },
    body: JSON.stringify(parancsok),
    signal: AbortSignal.timeout(8000),
  });
  const adat = (await v.json()) as { result?: unknown; error?: string }[] | { error?: string };
  if (!v.ok || !Array.isArray(adat)) {
    throw new Error((!Array.isArray(adat) && adat.error) || `Redis ${v.status}`);
  }
  const hibas = adat.find((e) => e.error);
  if (hibas) throw new Error(hibas.error);
  return adat.map((e) => e.result);
}

function allapotbol(lista: unknown) {
  const allapot: Record<string, string> = {};
  const mezok = Array.isArray(lista) ? (lista as string[]) : [];
  for (let i = 0; i + 1 < mezok.length; i += 2) {
    if (ORSZAG.test(mezok[i]) && !NEM_ALLITHATO.includes(mezok[i]) && ALLAPOTOK.includes(mezok[i + 1])) allapot[mezok[i]] = mezok[i + 1];
  }
  return allapot;
}

// ---- Pusher: aláírt POST az /apps/{id}/events végpontra ----
// A Workers-ben nincs Node-os crypto: az aláírás Web Crypto (HMAC-SHA256), a törzs MD5-je pedig
// saját (kicsi, ellenőrzött) megvalósítás, mert a Pusher ezt kéri.

function md5hex(szoveg: string): string {
  const bajtok = new TextEncoder().encode(szoveg);
  const n = bajtok.length;
  const hossz = Math.ceil((n + 9) / 64) * 64;
  const puffer = new Uint8Array(hossz);
  puffer.set(bajtok);
  puffer[n] = 0x80;
  const dv = new DataView(puffer.buffer);
  dv.setUint32(hossz - 8, (n * 8) >>> 0, true);
  dv.setUint32(hossz - 4, Math.floor((n * 8) / 2 ** 32), true);

  const K = new Uint32Array(64);
  for (let i = 0; i < 64; i++) K[i] = Math.floor(Math.abs(Math.sin(i + 1)) * 2 ** 32) >>> 0;
  const S = [7, 12, 17, 22, 5, 9, 14, 20, 4, 11, 16, 23, 6, 10, 15, 21];
  let a0 = 0x67452301, b0 = 0xefcdab89, c0 = 0x98badcfe, d0 = 0x10325476;
  const M = new Uint32Array(16);
  for (let off = 0; off < hossz; off += 64) {
    for (let j = 0; j < 16; j++) M[j] = dv.getUint32(off + j * 4, true);
    let A = a0, B = b0, C = c0, D = d0;
    for (let i = 0; i < 64; i++) {
      let F: number, g: number;
      if (i < 16) { F = (B & C) | (~B & D); g = i; }
      else if (i < 32) { F = (D & B) | (~D & C); g = (5 * i + 1) % 16; }
      else if (i < 48) { F = B ^ C ^ D; g = (3 * i + 5) % 16; }
      else { F = C ^ (B | ~D); g = (7 * i) % 16; }
      F = (F + A + K[i] + M[g]) >>> 0;
      A = D; D = C; C = B;
      const s = S[(i >> 4) * 4 + (i % 4)];
      B = (B + ((F << s) | (F >>> (32 - s)))) >>> 0;
    }
    a0 = (a0 + A) >>> 0; b0 = (b0 + B) >>> 0; c0 = (c0 + C) >>> 0; d0 = (d0 + D) >>> 0;
  }
  const ki = new DataView(new ArrayBuffer(16));
  ki.setUint32(0, a0, true); ki.setUint32(4, b0, true); ki.setUint32(8, c0, true); ki.setUint32(12, d0, true);
  return [...new Uint8Array(ki.buffer)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

async function hmacHex(titok: string, uzenet: string): Promise<string> {
  const kod = new TextEncoder();
  const kulcs = await crypto.subtle.importKey('raw', kod.encode(titok), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  const alairas = await crypto.subtle.sign('HMAC', kulcs, kod.encode(uzenet));
  return [...new Uint8Array(alairas)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

function pusherBeallitas(env: Env) {
  const { PUSHER_APP_ID: appId, PUSHER_KEY: key, PUSHER_SECRET: secret, PUSHER_CLUSTER: cluster } = env;
  return appId && key && secret && cluster ? { appId, key, secret, cluster } : null;
}

async function ertesit(env: Env, v: number, allapot: Record<string, string>) {
  const p = pusherBeallitas(env);
  if (!p) return;
  const torzs = JSON.stringify({ name: ESEMENY, channel: CSATORNA, data: JSON.stringify({ v, allapot }) });
  const ut = `/apps/${p.appId}/events`;
  const parameterek = [
    `auth_key=${p.key}`,
    `auth_timestamp=${Math.floor(Date.now() / 1000)}`,
    'auth_version=1.0',
    `body_md5=${md5hex(torzs)}`,
  ].join('&');
  const alairas = await hmacHex(p.secret, `POST\n${ut}\n${parameterek}`);
  const v2 = await fetch(`https://api-${p.cluster}.pusher.com${ut}?${parameterek}&auth_signature=${alairas}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: torzs,
    signal: AbortSignal.timeout(4000), // a lassú Pusher ne tartsa fel a mentés válaszát
  });
  if (!v2.ok) throw new Error(`Pusher ${v2.status}: ${(await v2.text()).slice(0, 200)}`);
}

function egyezik(a: string, b: string) {
  if (a.length !== b.length) return false;
  let elteres = 0;
  for (let i = 0; i < a.length; i++) elteres |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return elteres === 0;
}

async function terkepKezel(request: Request, env: Env): Promise<Response> {
  if (request.method !== 'GET' && request.method !== 'POST') {
    return valasz({ ok: false, kod: 'metodus' }, 405);
  }

  const t = tarolo(env);
  if (!t) return valasz({ ok: false, kod: 'nincs-tarolo' }, 503);
  const kod = env.TERKEP_KOD || '';
  const p = pusherBeallitas(env);
  // Hibakereséshez: mely Pusher-változók hiányoznak (csak a nevek, érték soha).
  const hianyzik = ['PUSHER_APP_ID', 'PUSHER_KEY', 'PUSHER_SECRET', 'PUSHER_CLUSTER'].filter(
    (n) => !env[n as keyof Env],
  );
  const kozos = {
    vedett: Boolean(kod),
    pusher: p ? { key: p.key, cluster: p.cluster, csatorna: CSATORNA, esemeny: ESEMENY } : null,
    ...(p ? {} : { pusherHianyzik: hianyzik }),
  };

  try {
    if (request.method === 'GET') {
      const [v, lista, db] = await redis(t, [['GET', VERZIO], ['HGETALL', KULCS], ['INCRBY', hasznalatKulcs(), '3']]);
      return valasz({ ok: true, v: Number(v) || 0, allapot: allapotbol(lista), hasznalat: hasznalatAdat(db, env), ...kozos });
    }

    let torzs: { orszag?: unknown; allapot?: unknown; mindNormal?: unknown; kod?: unknown };
    try {
      torzs = JSON.parse((await request.text()) || '{}');
    } catch {
      return valasz({ ok: false, kod: 'hibas' }, 400);
    }
    if (!torzs || typeof torzs !== 'object') return valasz({ ok: false, kod: 'hibas' }, 400);
    if (kod && !(typeof torzs.kod === 'string' && egyezik(torzs.kod, kod))) {
      return valasz({ ok: false, kod: 'kod' }, 401);
    }
    const { orszag, allapot: uj } = torzs;
    let iras: string[];
    if (torzs.mindNormal === true) {
      iras = ['DEL', KULCS]; // „Mind zöldre": minden ország vissza normálra
    } else {
      if (typeof orszag !== 'string' || !ORSZAG.test(orszag) || NEM_ALLITHATO.includes(orszag)) {
        return valasz({ ok: false, kod: 'hibas' }, 400);
      }
      if (uj === null) iras = ['HDEL', KULCS, orszag];
      else if (typeof uj === 'string' && ALLAPOTOK.includes(uj)) iras = ['HSET', KULCS, orszag, uj];
      else return valasz({ ok: false, kod: 'hibas' }, 400);
    }

    // Az írás, a sorszám növelése és a visszaolvasás egy tranzakció: a sorszám
    // így pontosan ahhoz az állapothoz tartozik, amit a válasz és az értesítés visz.
    const t0 = Date.now();
    const [, v, lista, db] = await redis(t, [iras, ['INCR', VERZIO], ['HGETALL', KULCS], ['INCRBY', hasznalatKulcs(), '4']]);
    const tarolasMs = Date.now() - t0;
    const allapot = allapotbol(lista);

    // A mentés ekkor már megtörtént; az értesítés hibáját a válaszban visszaadjuk, hogy az oldal ki tudja írni.
    let ertesites: { ok: boolean; hiba?: string } | undefined;
    const t1 = Date.now();
    if (p) {
      try {
        await ertesit(env, Number(v), allapot);
        ertesites = { ok: true };
      } catch (err) {
        console.error('Térkép: Pusher-értesítés nem ment el', err);
        ertesites = { ok: false, hiba: err instanceof Error ? err.message.slice(0, 160) : 'ismeretlen hiba' };
      }
    }
    const idok = { tarolo: tarolasMs, ertesites: Date.now() - t1 };
    return valasz({ ok: true, v: Number(v), allapot, ertesites, idok, hasznalat: hasznalatAdat(db, env), ...kozos });
  } catch (err) {
    console.error('Térkép: tárolóhiba', err);
    return valasz(
      { ok: false, kod: 'tarolo', reszlet: err instanceof Error ? err.message.slice(0, 160) : 'ismeretlen hiba' },
      502,
    );
  }
}

// Az oldal elérhető egy útvonal-előtag alatt (webiparos.hu/odsz/…) és egy domain gyökerén is
// (pl. egy saját cím vagy a workers.dev). Az előtagot a kérés elején levágjuk, a többi kód nem tud róla.
//
// Felépítés (az előtag nélkül):
//   /             kezdőoldal, csempékkel az alkalmazásokhoz
//   /eas/         Európa állapottérkép
//   /eas/api/terkep   az EAS közös állapota
// Új alkalmazás: új mappa a public/ alatt (pl. public/uj/), a MAPPAK listába felvéve, a kezdőoldalon egy új csempe.
const ELOTAG = '/odsz';
const MAPPAK = ['/eas']; // a záró perjel nélküli címet átirányítjuk a perjelesre (a relatív hivatkozások miatt)

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    const url = new URL(request.url);
    const eredetiUt = url.pathname;
    if (eredetiUt.startsWith(ELOTAG + '/')) {
      url.pathname = eredetiUt.slice(ELOTAG.length);
      request = new Request(url.toString(), request);
    }
    const ut = url.pathname;

    if (eredetiUt === ELOTAG || MAPPAK.includes(ut)) {
      const cel = new URL(request.url);
      cel.pathname = eredetiUt + '/';
      return Response.redirect(cel.toString(), 301);
    }
    // /api/terkep: a korábbi címet is kiszolgáljuk, hogy a régi, nyitva maradt lapok ne törjenek el.
    if (ut === '/eas/api/terkep' || ut === '/api/terkep') return terkepKezel(request, env);
    return env.ASSETS.fetch(request);
  },
};
