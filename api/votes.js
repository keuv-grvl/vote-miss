// Vercel Serverless Function
//   GET  /api/votes                → tous les bulletins + époque courante
//   POST /api/votes                → enregistre le bulletin d'un pseudo
//   GET  /api/votes?reset=<TOKEN>  → ADMIN : efface tous les votes
// Stockage : Upstash Redis (REST). Variables injectées par l'intégration Vercel.
// Variable à ajouter à la main dans Vercel : ADMIN_TOKEN (une longue chaîne secrète).
const crypto = require('crypto');
const URL_ = process.env.KV_REST_API_URL || process.env.UPSTASH_REDIS_REST_URL;
const TOKEN = process.env.KV_REST_API_TOKEN || process.env.UPSTASH_REDIS_REST_TOKEN;
const ADMIN = process.env.ADMIN_TOKEN;
const HASH = 'mf27:ballots';
const EPOCH = 'mf27:epoch'; // change à chaque reset : les navigateurs purgent alors leurs votes locaux
const NB_MISS = 31;

async function redis(cmd) {
  const r = await fetch(URL_, {
    method: 'POST',
    headers: { Authorization: 'Bearer ' + TOKEN, 'Content-Type': 'application/json' },
    body: JSON.stringify(cmd),
  });
  const j = await r.json();
  if (j.error) throw new Error(j.error);
  return j.result;
}

const sha = (x) => crypto.createHash('sha256').update(String(x)).digest();
const sameToken = (a, b) => crypto.timingSafeEqual(sha(a), sha(b));
const getEpoch = async () => String((await redis(['GET', EPOCH])) || '0');

module.exports = async (req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  if (!URL_ || !TOKEN) return res.status(503).json({ error: 'Base de données non configurée' });
  try {
    // --- Admin : remise à zéro ---
    if (req.query && 'reset' in req.query) {
      if (!ADMIN) return res.status(503).json({ error: 'ADMIN_TOKEN non configuré' });
      if (!sameToken(req.query.reset, ADMIN)) return res.status(403).json({ error: 'Token invalide' });
      const epoch = String(Date.now());
      await redis(['SET', EPOCH, epoch]); // d'abord l'époque : bloque les envois d'anciens bulletins
      await redis(['DEL', HASH]);
      return res.status(200).json({ ok: true, reset: true, epoch });
    }

    if (req.method === 'GET') {
      const [a, epoch] = await Promise.all([redis(['HGETALL', HASH]), getEpoch()]);
      const ballots = {};
      if (Array.isArray(a)) for (let i = 0; i < a.length; i += 2) ballots[a[i]] = JSON.parse(a[i + 1]);
      else for (const [k, v] of Object.entries(a || {})) ballots[k] = typeof v === 'string' ? JSON.parse(v) : v;
      return res.status(200).json({ ballots, epoch });
    }

    if (req.method === 'POST') {
      const b = typeof req.body === 'string' ? JSON.parse(req.body) : req.body || {};
      const n = String(b.pseudo || '').trim().slice(0, 20);
      if (!n) return res.status(400).json({ error: 'pseudo manquant' });
      const epoch = await getEpoch();
      if (b.epoch !== undefined && String(b.epoch) !== epoch)
        return res.status(409).json({ error: 'reset', epoch }); // votes remis à zéro entre-temps
      const v = {};
      for (const [k, l] of Object.entries(b.v || {})) {
        const i = Number(k);
        if (Number.isInteger(i) && i >= 0 && i < NB_MISS && [-1, 1, 2].includes(l)) v[i] = l;
      }
      await redis(['HSET', HASH, n.toLowerCase(), JSON.stringify({ n, v })]);
      return res.status(200).json({ ok: true, epoch });
    }
    return res.status(405).end();
  } catch (e) {
    return res.status(500).json({ error: 'Erreur serveur' });
  }
};
