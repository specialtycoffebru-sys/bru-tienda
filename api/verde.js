// B.R.U · Café verde (ofertas, CRM, muestras, links de clientes) — función de Vercel (Node 18+, sin dependencias)
// Variables de entorno (Vercel → Settings → Environment Variables):
//   SUPABASE_SERVICE_ROLE_KEY  service_role de Supabase (secreta). La tabla bru_verde no tiene políticas públicas:
//                              solo este servidor la lee, así los precios y el CRM nunca llegan al navegador del cliente.
//   VERDE_USER                 usuario del panel (no distingue mayúsculas)
//   VERDE_TOKEN                contraseña del panel (si no existe se usa PROSPECTOS_TOKEN)
//   TELEGRAM_BOT_TOKEN, TELEGRAM_CHAT_ID  (opcional) aviso cuando un cliente envía una solicitud desde su link
'use strict';

var SB_URL = 'https://dzgtyazvqpdmwvwqpvco.supabase.co';
var T = 'bru_verde';
var KINDS = ['offers', 'clients', 'samples', 'proposals', 'prospects', 'settings'];
var PUBLIC_SETTINGS = ['brand', 'tagline', 'heroWord', 'season', 'email', 'whatsapp', 'lang', 'packs'];

function send(res, code, obj) {
  res.statusCode = code;
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.setHeader('Cache-Control', 'no-store');
  res.end(JSON.stringify(obj));
}
function readBody(req) {
  if (req.body && typeof req.body === 'object') return Promise.resolve(req.body);
  if (typeof req.body === 'string') { try { return Promise.resolve(JSON.parse(req.body)); } catch (e) { return Promise.resolve({}); } }
  return new Promise(function (ok) { var d = ''; req.on('data', function (c) { d += c; if (d.length > 2e6) d = ''; }); req.on('end', function () { try { ok(JSON.parse(d || '{}')); } catch (e) { ok({}); } }); });
}
function key() { return process.env.SUPABASE_SERVICE_ROLE_KEY || ''; }
function sb(path, opts) {
  opts = opts || {};
  var h = { 'apikey': key(), 'Authorization': 'Bearer ' + key(), 'Content-Type': 'application/json', 'Accept': 'application/json' };
  if (opts.prefer) h.Prefer = opts.prefer;
  return fetch(SB_URL + '/rest/v1/' + path, { method: opts.method || 'GET', headers: h, body: opts.body ? JSON.stringify(opts.body) : undefined })
    .then(function (r) {
      return r.text().then(function (t) {
        if (!r.ok) { var e = new Error('Supabase ' + r.status + ': ' + t.slice(0, 200)); e.status = r.status; throw e; }
        return t ? JSON.parse(t) : null;
      });
    });
}
function newId() { return Date.now().toString(36) + Math.random().toString(36).slice(2, 10); }
function cleanId(s) { return String(s || '').replace(/[^A-Za-z0-9_-]/g, '').slice(0, 64); }
function rowId(kind, id) { return kind + ':' + id; }

function getRows(kind) {
  var q = T + '?select=id,kind,data,updated_at' + (kind ? '&kind=eq.' + encodeURIComponent(kind) : '') + '&limit=20000';
  return sb(q).then(function (rows) { return rows || []; });
}
function getOne(kind, id) {
  return sb(T + '?select=id,kind,data&id=eq.' + encodeURIComponent(rowId(kind, id)) + '&limit=1').then(function (r) { return r && r[0] ? r[0].data : null; });
}
function upsert(kind, id, data) {
  return sb(T + '?on_conflict=id', { method: 'POST', prefer: 'resolution=merge-duplicates,return=minimal', body: [{ id: rowId(kind, id), kind: kind, data: data, updated_at: new Date().toISOString() }] });
}
function publicSettings(s) { var o = {}; s = s || {}; PUBLIC_SETTINGS.forEach(function (k) { if (s[k] != null) o[k] = s[k]; }); return o; }
function stripOffer(o, showPrice) {
  var c = {}; Object.keys(o || {}).forEach(function (k) { c[k] = o[k]; });
  if (!showPrice) { delete c.price; }
  return c;
}

function tokenOk(req) {
  var t = process.env.VERDE_TOKEN || process.env.PROSPECTOS_TOKEN || '';
  var u = process.env.VERDE_USER || '';
  var got = String(req.headers['x-verde-token'] || '');
  var gotU = String(req.headers['x-verde-user'] || '');
  if (!t || got !== t) return false;
  return !u || gotU.toLowerCase() === u.toLowerCase();
}

function telegram(text) {
  var tk = process.env.TELEGRAM_BOT_TOKEN, chat = process.env.TELEGRAM_CHAT_ID;
  if (!tk || !chat) return Promise.resolve();
  return fetch('https://api.telegram.org/bot' + tk + '/sendMessage', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ chat_id: chat, text: text.slice(0, 3500) }) }).catch(function () {});
}

module.exports = async function handler(req, res) {
  var q = req.query || {};
  var action = String(q.action || '');
  if (!key()) return send(res, 503, { ok: false, error: 'Falta SUPABASE_SERVICE_ROLE_KEY en Vercel' });
  try {
    // ---------- público: vitrina (sin precios) ----------
    if (action === 'vitrina') {
      var offers = await getRows('offers');
      var st = await getOne('settings', 'main');
      var list = offers.map(function (r) { var d = r.data || {}; d.id = r.id.split(':')[1]; return d; })
        .filter(function (o) { return o.published !== 'no' && o.published !== false; })
        .map(function (o) { return stripOffer(o, false); });
      return send(res, 200, { ok: true, offers: list, settings: publicSettings(st) });
    }
    // ---------- público: link de un cliente ----------
    if (action === 'proposal') {
      var pid = cleanId(q.id);
      var p = pid ? await getOne('proposals', pid) : null;
      if (!p) return send(res, 404, { ok: false, error: 'not_found' });
      p.id = pid;
      var allowed = (p.phase === 'compra' && p.priceLots) ? p.priceLots : {};
      var ids = Object.keys(p.lotPrices || {});
      var rows = await getRows('offers');
      var offs = rows.map(function (r) { var d = r.data || {}; d.id = r.id.split(':')[1]; return d; })
        .filter(function (o) { return ids.indexOf(o.id) >= 0; })
        .map(function (o) { return stripOffer(o, !!allowed[o.id]); });
      var lp = {}; ids.forEach(function (i) { lp[i] = allowed[i] ? p.lotPrices[i] : null; });
      var safe = { id: pid, clientName: p.clientName, clientCountry: p.clientCountry, contactName: p.contactName, lang: p.lang, accent: p.accent, incoterm: p.incoterm,
        validUntil: p.validUntil, title: p.title, message: p.message, heroWord: p.heroWord, ref: p.ref, createdAt: p.createdAt, phase: p.phase || 'muestras',
        showPrices: p.phase === 'compra' ? 'si' : 'no', priceLots: allowed, lotPrices: lp };
      var st2 = await getOne('settings', 'main');
      var smRows = await getRows('samples');
      var sampled = {};
      smRows.map(function (r) { return r.data || {}; }).filter(function (d) { return d.propId === pid && d.status && d.status !== 'preparando'; })
        .forEach(function (d) { (d.lots || []).forEach(function (l) { if (ids.indexOf(l) < 0) return; var r0 = (d.results || {})[l] || {}; sampled[l] = { verdict: r0.verdict || '', note: r0.note || '' }; }); });
      Object.keys(p.feedback || {}).forEach(function (l) { if (ids.indexOf(l) >= 0) sampled[l] = { verdict: p.feedback[l].verdict || '', note: p.feedback[l].note || '' }; });
      var na = {};
      smRows.map(function (r) { return r.data || {}; }).filter(function (d) { return d.propId === pid; })
        .forEach(function (d) { Object.keys(d.avail || {}).forEach(function (l) { if (ids.indexOf(l) < 0) return; if (d.avail[l] === false) na[l] = true; else delete na[l]; }); });
      Object.keys(na).forEach(function (l) { if (sampled[l] && !sampled[l].verdict) delete sampled[l]; });
      safe.sampleNA = Object.keys(na);
      safe.sampled = sampled;
      return send(res, 200, { ok: true, proposal: safe, offers: offs, settings: publicSettings(st2) });
    }
    // ---------- público: el cliente envía su solicitud ----------
    if (action === 'feedback' && req.method === 'POST') {
      var fb = req.body || {};
      if (typeof fb === 'string') { try { fb = JSON.parse(fb); } catch (e) { fb = {}; } }
      var fpid = cleanId(fb.id); var flot = cleanId(fb.lot);
      var verdict = fb.verdict === 'aprobado' ? 'aprobado' : fb.verdict === 'rechazado' ? 'rechazado' : '';
      if (!fpid || !flot || !verdict) return send(res, 400, { ok: false, error: 'bad_request' });
      var all2 = (await getRows('samples')).map(function (r) { var d = r.data || {}; d._id = r.id.split(':')[1]; return d; })
        .filter(function (d) { return d.propId === fpid && d.status && d.status !== 'preparando' && (d.lots || []).indexOf(flot) >= 0; })
        .sort(function (a, b) { return String(b.sentDate || '').localeCompare(String(a.sentDate || '')); });
      var fprop = await getOne('proposals', fpid);
      if (!fprop) return send(res, 404, { ok: false, error: 'not_found' });
      fprop.feedback = fprop.feedback || {};
      fprop.feedback[flot] = { verdict: verdict, note: String(fb.note || '').slice(0, 600), at: new Date().toISOString() };
      fprop.feedbackAt = new Date().toISOString();
      await upsert('proposals', fpid, fprop);
      if (!all2.length) return send(res, 200, { ok: true });
      var sm = all2[0]; var sid = sm._id; delete sm._id;
      sm.results = sm.results || {};
      sm.results[flot] = { verdict: verdict, note: String(fb.note || '').slice(0, 600), at: new Date().toISOString() };
      var done = (sm.lots || []).every(function (l) { return sm.results[l] && sm.results[l].verdict; });
      if (done) sm.status = (sm.lots || []).some(function (l) { return sm.results[l].verdict === 'aprobado'; }) ? 'aprobada' : 'rechazada';
      else if (sm.status === 'enviada' || sm.status === 'recibida') sm.status = 'evaluacion';
      sm.updatedAt = new Date().toISOString();
      await upsert('samples', sid, sm);
      return send(res, 200, { ok: true });
    }
    if (action === 'request' && req.method === 'POST') {
      var b = await readBody(req);
      var rid = cleanId(b.id);
      var prop = rid ? await getOne('proposals', rid) : null;
      if (!prop) return send(res, 404, { ok: false, error: 'not_found' });
      var items = {};
      var ok = Object.keys(prop.lotPrices || {});
      var canBuy = prop.phase === 'compra' ? (prop.priceLots || {}) : {};
      Object.keys(b.items || {}).slice(0, 60).forEach(function (lid) {
        var it = b.items[lid] || {};
        if (ok.indexOf(lid) < 0 || !it.mode) return;
        if (it.mode === 'compra' && !canBuy[lid]) return;
        items[lid] = { mode: it.mode === 'compra' ? 'compra' : 'muestra', bags: String(it.bags || '').slice(0, 10), pack: String(it.pack || '').slice(0, 40), note: String(it.note || '').slice(0, 400) };
        if (it.qty && typeof it.qty === 'object') {
          var qq = {};
          Object.keys(it.qty).slice(0, 12).forEach(function (k) { var n = parseInt(it.qty[k], 10); if (n > 0 && n < 100000) qq[String(k).replace(/[^a-z0-9_-]/gi, '').slice(0, 30)] = String(n); });
          if (Object.keys(qq).length) items[lid].qty = qq;
        }
        if (items[lid].mode === 'compra' && !items[lid].qty && !(parseInt(items[lid].bags, 10) > 0)) delete items[lid];
      });
      if (!Object.keys(items).length) return send(res, 400, { ok: false, error: 'empty' });
      if (prop.request && prop.request.receivedAt) { prop.requests = [prop.request].concat(Array.isArray(prop.requests) ? prop.requests : []).slice(0, 20); }
      var ship = {};
      ['company', 'addr', 'city', 'zip', 'country', 'phone', 'email'].forEach(function (k) { var v = String((b.ship || {})[k] || '').trim().slice(0, 200); if (v) ship[k] = v; });
      prop.request = { items: items, notes: String(b.notes || '').slice(0, 1500), who: String(b.who || '').slice(0, 120), ship: ship, raw: String(b.text || '').slice(0, 4000), receivedAt: new Date().toISOString(), via: 'link' };
      if (prop.status === 'borrador' || prop.status === 'enviada' || !prop.status) prop.status = 'negociando';
      prop.updatedAt = new Date().toISOString();
      await upsert('proposals', rid, prop);
      if (prop.clientId && Object.keys(ship).length) {
        var cl = await getOne('clients', cleanId(prop.clientId));
        if (cl) { cl.shipTo = Object.assign({ name: String(b.who || '').slice(0, 120) }, ship); if (!cl.phone && ship.phone) cl.phone = ship.phone; if (!cl.email && ship.email) cl.email = ship.email; cl.updatedAt = new Date().toISOString(); await upsert('clients', cleanId(prop.clientId), cl); }
      }
      await telegram('☕ Nueva solicitud de café verde\n' + (prop.clientName || '') + ' · ' + (prop.ref || '') + '\n\n' + prop.request.raw);
      return send(res, 200, { ok: true });
    }

    // ---------- panel (requiere clave) ----------
    if (!tokenOk(req)) return send(res, 401, { ok: false, error: 'clave' });
    if (action === 'ping') return send(res, 200, { ok: true });
    if (action === 'all') {
      var all = await getRows(null);
      var out = { settings: {} };
      KINDS.forEach(function (k) { if (k !== 'settings') out[k] = []; });
      all.forEach(function (r) {
        var parts = String(r.id).split(':'); var d = r.data || {};
        if (r.kind === 'settings') { out.settings = d; return; }
        if (!out[r.kind]) return;
        d.id = parts.slice(1).join(':'); out[r.kind].push(d);
      });
      return send(res, 200, { ok: true, data: out });
    }
    if (req.method !== 'POST') return send(res, 405, { ok: false });
    var body = await readBody(req);
    var kind = String(body.kind || '');
    if (KINDS.indexOf(kind) < 0) return send(res, 400, { ok: false, error: 'kind' });
    if (action === 'save') {
      var item = body.item || {};
      var id = kind === 'settings' ? 'main' : (cleanId(item.id) || newId());
      var data = {}; Object.keys(item).forEach(function (k) { if (k !== 'id') data[k] = item[k]; });
      if (kind !== 'settings') {
        var prev = item.id ? await getOne(kind, id) : null;
        if (prev) { Object.keys(data).forEach(function (k) { prev[k] = data[k]; }); data = prev; }
      }
      await upsert(kind, id, data);
      return send(res, 200, { ok: true, id: id });
    }
    if (action === 'delete') {
      var did = cleanId(body.id);
      if (!did) return send(res, 400, { ok: false });
      await sb(T + '?id=eq.' + encodeURIComponent(rowId(kind, did)), { method: 'DELETE', prefer: 'return=minimal' });
      return send(res, 200, { ok: true });
    }
    return send(res, 400, { ok: false, error: 'action' });
  } catch (e) {
    var msg = String(e && e.message || e);
    if (/relation .*bru_verde.* does not exist|42P01/.test(msg)) return send(res, 500, { ok: false, error: 'Falta crear la tabla bru_verde en Supabase (ejecuta bru_verde.sql)' });
    return send(res, 500, { ok: false, error: msg.slice(0, 300) });
  }
};
