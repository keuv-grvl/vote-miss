// Vercel Serverless Function : GET /api/votes  → tous les bulletins
//                              POST /api/votes → enregistre le bulletin d'un pseudo
// Stockage : Upstash Redis (REST). Variables injectées par l'intégration Vercel.
const URL_ = process.env.KV_REST_API_URL || process.env.UPSTASH_REDIS_REST_URL;
const TOKEN = process.env.KV_REST_API_TOKEN || process.env.UPSTASH_REDIS_REST_TOKEN;
const HASH = 'mf27:ballots';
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

module.exports = async (req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  if (!URL_ || !TOKEN) return res.status(503).json({ error: 'Base de données non configurée' });
  try {
    if (req.method === 'GET') {
      const a = await redis(['HGETALL', HASH]);
      const ballots = {};
      if (Array.isArray(a)) for (let i = 0; i < a.length; i += 2) ballots[a[i]] = JSON.parse(a[i + 1]);
      else for (const [k, v] of Object.entries(a || {})) ballots[k] = typeof v === 'string' ? JSON.parse(v) : v;
      return res.status(200).json({ ballots });
    }
    if (req.method === 'POST') {
      const b = typeof req.body === 'string' ? JSON.parse(req.body) : req.body || {};
      const n = String(b.pseudo || '').trim().slice(0, 20);
      if (!n) return res.status(400).json({ error: 'pseudo manquant' });
      const v = {};
      for (const [k, l] of Object.entries(b.v || {})) {
        const i = Number(k);
        if (Number.isInteger(i) && i >= 0 && i < NB_MISS && [-1, 1, 2].includes(l)) v[i] = l;
      }
      await redis(['HSET', HASH, n.toLowerCase(), JSON.stringify({ n, v })]);
      return res.status(200).json({ ok: true });
    }
    return res.status(405).end();
  } catch (e) {
    return res.status(500).json({ error: 'Erreur serveur' });
  }
};
