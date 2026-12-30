// API do Bolão da Família (Cloudflare Worker + D1). Chamada por src/index.js para /api/*.
// Cada pessoa se cadastra sozinha (nome completo, telefone e senha).
// Para se cadastrar é preciso o código do convite (vem dentro do link enviado no grupo).
// A PRIMEIRA pessoa cadastrada vira quem organiza; ela pode passar a organização para outras.
// Segredo (fora do código):  npx wrangler secret put CONVITE

const PADRAO = {
  titulo: "Bolão da Família", dataSorteio: "2026-12-31", valorCota: 0, valorJogo: 504,
  totalCotas: 0, pix: "", pixNome: "", pixCidade: "", whats: "", whatsNome: "", grupo: "", prazo: "", inscricoesAbertas: true, resultado: [], premio: 0,
};
const SESSAO_DIAS = 180;
const MAX_TENTATIVAS = 5, BLOQUEIO_MIN = 10;

const resp = (dados, status = 200) =>
  new Response(JSON.stringify(dados), {
    status,
    headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" },
  });
const erro = (msg, status = 400) => resp({ erro: msg }, status);

let tabelasProntas = false;
async function preparar(db) {
  if (tabelasProntas) return;
  await db.batch([
    db.prepare("CREATE TABLE IF NOT EXISTS config (id INTEGER PRIMARY KEY, json TEXT NOT NULL)"),
    db.prepare("CREATE TABLE IF NOT EXISTS pessoas (id TEXT PRIMARY KEY, nome TEXT NOT NULL, telefone TEXT NOT NULL UNIQUE, senha TEXT NOT NULL, sal TEXT NOT NULL, organiza INTEGER NOT NULL DEFAULT 0, tentativas INTEGER NOT NULL DEFAULT 0, bloqueado_ate INTEGER NOT NULL DEFAULT 0, criado INTEGER NOT NULL)"),
    db.prepare("CREATE TABLE IF NOT EXISTS sessoes (hash TEXT PRIMARY KEY, pessoa_id TEXT NOT NULL, expira INTEGER NOT NULL)"),
    db.prepare("CREATE TABLE IF NOT EXISTS cotas (id TEXT PRIMARY KEY, pessoa_id TEXT UNIQUE, nome TEXT NOT NULL, qtd INTEGER NOT NULL, pago INTEGER NOT NULL DEFAULT 0, criado INTEGER NOT NULL)"),
    db.prepare("CREATE TABLE IF NOT EXISTS jogos (id TEXT PRIMARY KEY, numeros TEXT NOT NULL, criado INTEGER NOT NULL)"),
    db.prepare("CREATE TABLE IF NOT EXISTS fotos (id TEXT PRIMARY KEY, tipo TEXT NOT NULL, dados BLOB NOT NULL, criado INTEGER NOT NULL)"),
  ]);
  // colunas novas (bolão da lotérica de onde veio o jogo e quanto custou); dá erro se já existem, e tudo bem
  for (const sql of ["ALTER TABLE jogos ADD COLUMN bolao TEXT", "ALTER TABLE jogos ADD COLUMN valor REAL"]) {
    try { await db.prepare(sql).run(); } catch {}
  }
  tabelasProntas = true;
}

/* ---------- utilidades ---------- */
const enc = new TextEncoder();
const hex = buf => [...new Uint8Array(buf)].map(b => b.toString(16).padStart(2, "0")).join("");
const aleatorio = n => hex(crypto.getRandomValues(new Uint8Array(n)));
const novoId = () => aleatorio(8);
const sha256 = async s => hex(await crypto.subtle.digest("SHA-256", enc.encode(s)));
async function hashSenha(senha, sal) {
  const chave = await crypto.subtle.importKey("raw", enc.encode(senha), "PBKDF2", false, ["deriveBits"]);
  const bits = await crypto.subtle.deriveBits({ name: "PBKDF2", hash: "SHA-256", salt: enc.encode(sal), iterations: 100000 }, chave, 256);
  return hex(bits);
}
function igual(a, b) {
  if (typeof a !== "string" || typeof b !== "string" || !b) return false;
  const x = enc.encode(a), y = enc.encode(b);
  return x.length === y.length && crypto.subtle.timingSafeEqual(x, y);
}
function telefone(t) {
  let d = String(t || "").replace(/\D/g, "");
  if ((d.length === 12 || d.length === 13) && d.startsWith("55")) d = d.slice(2);
  return d.length === 10 || d.length === 11 ? d : null;
}
const nomeOk = n => typeof n === "string" && n.trim().length >= 2 && n.trim().length <= 60;
const senhaOk = s => typeof s === "string" && s.length >= 4 && s.length <= 100;
const qtdOk = q => Number.isInteger(q) && q >= 1 && q <= 20;
// jogos da Mega têm de 6 a 20 números; o resultado tem exatamente 6
function numerosOk(lista, min, max = min) {
  if (!Array.isArray(lista) || lista.length < min || lista.length > max) return null;
  const s = new Set(lista);
  if (s.size !== lista.length || [...s].some(n => !Number.isInteger(n) || n < 1 || n > 60)) return null;
  return [...s].sort((a, b) => a - b);
}
const dinheiro = v => { const n = Number(v); return isFinite(n) && n >= 0 && n < 1e10 ? Math.round(n * 100) / 100 : null; };
async function corpo(req) { try { return await req.json(); } catch { return {}; } }

async function lerConfig(db) {
  const r = await db.prepare("SELECT json FROM config WHERE id = 1").first();
  return Object.assign({}, PADRAO, r ? JSON.parse(r.json) : {});
}
// limite de cotas do bolão (0 = sem limite): devolve a mensagem de erro, ou null se cabe
async function semVaga(db, config, qtd, foraId) {
  const total = +config.totalCotas || 0;
  if (!total) return null;
  const r = await db.prepare("SELECT COALESCE(SUM(qtd), 0) s FROM cotas WHERE id <> ?").bind(foraId || "").first();
  const resta = total - r.s;
  if (qtd <= resta) return null;
  return resta > 0 ? `Só ${resta === 1 ? "resta 1 cota" : `restam ${resta} cotas`} das ${total}.` : `As ${total} cotas já foram todas reservadas.`;
}
async function salvarConfig(db, c) {
  await db.prepare("INSERT INTO config (id, json) VALUES (1, ?) ON CONFLICT(id) DO UPDATE SET json = excluded.json").bind(JSON.stringify(c)).run();
}
async function abrirSessao(db, pessoaId) {
  const token = aleatorio(32);
  await db.prepare("INSERT INTO sessoes (hash, pessoa_id, expira) VALUES (?, ?, ?)")
    .bind(await sha256(token), pessoaId, Date.now() + SESSAO_DIAS * 864e5).run();
  return token;
}
async function quemE(db, request) {
  const m = /^Bearer ([0-9a-f]{64})$/.exec(request.headers.get("authorization") || "");
  if (!m) return null;
  return db.prepare("SELECT p.id, p.nome, p.organiza FROM sessoes s JOIN pessoas p ON p.id = s.pessoa_id WHERE s.hash = ? AND s.expira > ?")
    .bind(await sha256(m[1]), Date.now()).first();
}

export async function onRequest({ request, env, params }) {
  if (!env.DB) return erro("Banco de dados não configurado.", 500);
  if (!env.CONVITE) return erro("Código do convite não configurado no servidor.", 500);
  const db = env.DB;
  await preparar(db);
  const rota = (params.rota || []).join("/");
  const m = request.method;

  /* ---------- cadastro e entrada (sem sessão) ---------- */
  if (m === "POST" && rota === "cadastro") {
    const b = await corpo(request);
    if (!igual(String(b.convite || "").trim(), String(env.CONVITE).trim())) return erro("Código do convite errado. Use o link que veio no grupo da família.", 403);
    if (!nomeOk(b.nome) || b.nome.trim().split(/\s+/).length < 2) return erro("Escreva seu nome completo (nome e sobrenome).");
    const tel = telefone(b.telefone);
    if (!tel) return erro("Telefone com DDD, por exemplo (65) 99999-1234.");
    if (!senhaOk(b.senha)) return erro("A senha precisa ter pelo menos 4 caracteres.");
    if (await db.prepare("SELECT 1 FROM pessoas WHERE telefone = ?").bind(tel).first())
      return erro("Esse telefone já tem cadastro. Use Entrar. Se esqueceu a senha, peça uma nova para quem organiza.", 409);
    const primeiro = !(await db.prepare("SELECT 1 FROM pessoas LIMIT 1").first());
    const id = novoId(), sal = aleatorio(16);
    await db.prepare("INSERT INTO pessoas (id, nome, telefone, senha, sal, organiza, criado) VALUES (?, ?, ?, ?, ?, ?, ?)")
      .bind(id, b.nome.trim().replace(/\s+/g, " "), tel, await hashSenha(b.senha, sal), sal, primeiro ? 1 : 0, Date.now()).run();
    return resp({ token: await abrirSessao(db, id) });
  }
  if (m === "POST" && rota === "entrar") {
    const b = await corpo(request);
    const tel = telefone(b.telefone);
    const p = tel && await db.prepare("SELECT id, senha, sal, tentativas, bloqueado_ate FROM pessoas WHERE telefone = ?").bind(tel).first();
    if (!p) return erro("Telefone ou senha errados.", 401);
    if (p.bloqueado_ate > Date.now()) return erro(`Muitas tentativas. Espere ${BLOQUEIO_MIN} minutos ou peça uma senha nova para quem organiza.`, 429);
    if (!igual(await hashSenha(String(b.senha || ""), p.sal), p.senha)) {
      const t = p.tentativas + 1;
      await db.prepare("UPDATE pessoas SET tentativas = ?, bloqueado_ate = ? WHERE id = ?")
        .bind(t >= MAX_TENTATIVAS ? 0 : t, t >= MAX_TENTATIVAS ? Date.now() + BLOQUEIO_MIN * 60000 : 0, p.id).run();
      return erro("Telefone ou senha errados.", 401);
    }
    await db.prepare("UPDATE pessoas SET tentativas = 0, bloqueado_ate = 0 WHERE id = ?").bind(p.id).run();
    return resp({ token: await abrirSessao(db, p.id) });
  }

  /* ---------- daqui para baixo, só com sessão ---------- */
  const eu = await quemE(db, request);
  if (!eu) return erro("Entre de novo com seu telefone e senha.", 401);
  const org = !!eu.organiza;

  if (m === "POST" && rota === "sair") {
    const t = /^Bearer (.+)$/.exec(request.headers.get("authorization") || "")[1];
    await db.prepare("DELETE FROM sessoes WHERE hash = ?").bind(await sha256(t)).run();
    return resp({ ok: true });
  }

  if (m === "GET" && rota === "estado") {
    const [config, cotas, jogos, fotos, pessoas] = await Promise.all([
      lerConfig(db),
      db.prepare("SELECT c.id, c.pessoa_id, c.nome, c.qtd, c.pago, c.criado, p.telefone, p.organiza FROM cotas c LEFT JOIN pessoas p ON p.id = c.pessoa_id ORDER BY c.criado").all(),
      db.prepare("SELECT id, numeros, bolao, valor, criado FROM jogos ORDER BY criado, id").all(),
      db.prepare("SELECT id FROM fotos ORDER BY criado").all(),
      org ? db.prepare("SELECT p.id, p.nome, p.telefone, p.organiza FROM pessoas p LEFT JOIN cotas c ON c.pessoa_id = p.id WHERE c.id IS NULL ORDER BY p.criado").all() : null,
    ]);
    return resp({
      config,
      eu: { id: eu.id, nome: eu.nome, organiza: org },
      convite: org ? String(env.CONVITE).trim() : undefined,
      cotas: cotas.results.map(c => ({
        id: c.id, nome: c.nome, qtd: c.qtd, pago: !!c.pago, criado: c.criado,
        minha: c.pessoa_id === eu.id, cadastro: !!c.pessoa_id, organiza: !!c.organiza,
        pessoaId: org ? c.pessoa_id : undefined, telefone: org ? c.telefone : undefined,
      })),
      // pessoas cadastradas que ainda não entraram no bolão (só quem organiza vê)
      semCota: pessoas ? pessoas.results.map(p => ({ id: p.id, nome: p.nome, telefone: p.telefone, organiza: !!p.organiza })) : undefined,
      jogos: jogos.results.map(j => ({ id: j.id, numeros: JSON.parse(j.numeros), bolao: j.bolao || "", valor: j.valor || 0, criado: j.criado })),
      fotos: fotos.results.map(f => f.id),
    });
  }
  if (m === "GET" && rota.startsWith("foto/")) {
    const f = await db.prepare("SELECT tipo, dados FROM fotos WHERE id = ?").bind(rota.slice(5)).first();
    if (!f) return erro("Foto não encontrada.", 404);
    return new Response(new Uint8Array(f.dados), { headers: { "content-type": f.tipo, "cache-control": "private, max-age=3600" } });
  }

  /* ---------- minha cota ---------- */
  if (rota === "cota" && (m === "POST" || m === "DELETE")) {
    const config = await lerConfig(db);
    const minha = await db.prepare("SELECT id, pago FROM cotas WHERE pessoa_id = ?").bind(eu.id).first();
    if (minha && minha.pago) return erro("Sua cota já está paga. Para mudar, fale com quem organiza.");
    if (!config.inscricoesAbertas) return erro("As inscrições estão fechadas.");
    if (m === "DELETE") { if (minha) await db.prepare("DELETE FROM cotas WHERE id = ?").bind(minha.id).run(); return resp({ ok: true }); }
    const b = await corpo(request);
    // uma cota por família; mais que isso só quem organiza lança
    if (b.qtd !== 1) return erro("É uma cota por família.");
    if (minha) return erro("Você já tem a sua cota. É uma cota por família.");
    const cheio = await semVaga(db, config, b.qtd, null);
    if (cheio) return erro(cheio, 409);
    if (minha) await db.prepare("UPDATE cotas SET qtd = ? WHERE id = ?").bind(b.qtd, minha.id).run();
    else await db.prepare("INSERT INTO cotas (id, pessoa_id, nome, qtd, pago, criado) VALUES (?, ?, ?, ?, 0, ?)").bind(novoId(), eu.id, eu.nome, b.qtd, Date.now()).run();
    return resp({ ok: true });
  }

  /* ---------- quem organiza ---------- */
  if (!rota.startsWith("org/")) return erro("Endereço não encontrado.", 404);
  if (!org) return erro("Só quem organiza pode fazer isso.", 403);
  const r = rota.slice(4);

  if (m === "POST" && r === "config") {
    const b = await corpo(request);
    const c = await lerConfig(db);
    if (typeof b.titulo === "string") c.titulo = b.titulo.trim().slice(0, 60) || PADRAO.titulo;
    if (typeof b.dataSorteio === "string" && /^\d{4}-\d{2}-\d{2}$/.test(b.dataSorteio)) c.dataSorteio = b.dataSorteio;
    if ("totalCotas" in b) { const n = Number(b.totalCotas); if (!Number.isInteger(n) || n < 0 || n > 10000) return erro("Número de cotas inválido."); c.totalCotas = n; }
    for (const k of ["valorCota", "valorJogo", "premio"]) if (k in b) { const v = dinheiro(b[k]); if (v === null) return erro("Valor inválido."); c[k] = v; }
    if (!c.valorJogo) c.valorJogo = PADRAO.valorJogo;
    if (typeof b.pix === "string") c.pix = b.pix.trim().slice(0, 80);
    if (typeof b.pixNome === "string") c.pixNome = b.pixNome.trim().slice(0, 60);
    if (typeof b.pixCidade === "string") c.pixCidade = b.pixCidade.trim().slice(0, 40);
    if (typeof b.whats === "string") { const w = b.whats.trim() ? telefone(b.whats) : ""; if (w === null) return erro("WhatsApp para comprovantes: telefone com DDD."); c.whats = w; }
    if (typeof b.whatsNome === "string") c.whatsNome = b.whatsNome.trim().slice(0, 60);
    if (typeof b.grupo === "string") { const g = b.grupo.trim(); if (g && !/^https:\/\/chat\.whatsapp\.com\/[A-Za-z0-9]+$/.test(g)) return erro("Link do grupo: copie o convite do grupo no WhatsApp (começa com https://chat.whatsapp.com/)."); c.grupo = g; }
    if (typeof b.prazo === "string") c.prazo = b.prazo.trim().slice(0, 60);
    if (typeof b.inscricoesAbertas === "boolean") c.inscricoesAbertas = b.inscricoesAbertas;
    if ("resultado" in b) {
      if (Array.isArray(b.resultado) && b.resultado.length === 0) c.resultado = [];
      else { const n = numerosOk(b.resultado, 6); if (!n) return erro("O resultado tem 6 números diferentes, de 1 a 60."); c.resultado = n; }
    }
    await salvarConfig(db, c);
    return resp({ ok: true });
  }

  // cota de quem não usa celular (só o nome)
  if (m === "POST" && r === "cota") {
    const b = await corpo(request);
    if (!nomeOk(b.nome)) return erro("Escreva o nome.");
    if (!qtdOk(b.qtd)) return erro("Escolha de 1 a 20 cotas.");
    const cheio = await semVaga(db, await lerConfig(db), b.qtd, null);
    if (cheio) return erro(cheio, 409);
    await db.prepare("INSERT INTO cotas (id, pessoa_id, nome, qtd, pago, criado) VALUES (?, NULL, ?, ?, 0, ?)").bind(novoId(), b.nome.trim(), b.qtd, Date.now()).run();
    return resp({ ok: true });
  }
  if (r.startsWith("cota/")) {
    const id = r.slice(5);
    if (m === "DELETE") { await db.prepare("DELETE FROM cotas WHERE id = ?").bind(id).run(); return resp({ ok: true }); }
    if (m === "PATCH") {
      const b = await corpo(request);
      if ("qtd" in b) {
        if (!qtdOk(b.qtd)) return erro("Escolha de 1 a 20 cotas.");
        const cheio = await semVaga(db, await lerConfig(db), b.qtd, id);
        if (cheio) return erro(cheio, 409);
        await db.prepare("UPDATE cotas SET qtd = ? WHERE id = ?").bind(b.qtd, id).run();
      }
      if (typeof b.pago === "boolean") await db.prepare("UPDATE cotas SET pago = ? WHERE id = ?").bind(b.pago ? 1 : 0, id).run();
      return resp({ ok: true });
    }
  }

  // pessoas: passar a organização e criar senha nova para quem esqueceu
  if (m === "POST" && r.startsWith("pessoa/")) {
    const [, id, acao] = r.split("/");
    const b = await corpo(request);
    if (acao === "organiza") {
      if (id === eu.id && !b.organiza) return erro("Você não pode tirar a sua própria organização. Peça para outra pessoa que organiza.");
      await db.prepare("UPDATE pessoas SET organiza = ? WHERE id = ?").bind(b.organiza ? 1 : 0, id).run();
      return resp({ ok: true });
    }
    if (acao === "senha") {
      if (!senhaOk(b.senha)) return erro("A senha precisa ter pelo menos 4 caracteres.");
      const sal = aleatorio(16);
      await db.batch([
        db.prepare("UPDATE pessoas SET senha = ?, sal = ?, tentativas = 0, bloqueado_ate = 0 WHERE id = ?").bind(await hashSenha(b.senha, sal), sal, id),
        db.prepare("DELETE FROM sessoes WHERE pessoa_id = ?").bind(id),
      ]);
      return resp({ ok: true });
    }
    if (acao === "apagar") {
      if (id === eu.id) return erro("Você não pode apagar o seu próprio cadastro.");
      await db.batch([
        db.prepare("DELETE FROM sessoes WHERE pessoa_id = ?").bind(id),
        db.prepare("DELETE FROM cotas WHERE pessoa_id = ?").bind(id),
        db.prepare("DELETE FROM pessoas WHERE id = ?").bind(id),
      ]);
      return resp({ ok: true });
    }
  }

  if (m === "POST" && r === "jogo") {
    const b = await corpo(request);
    const n = numerosOk(b.numeros, 6, 20);
    if (!n) return erro("O jogo tem de 6 a 20 números diferentes, de 1 a 60.");
    if (b.id) await db.prepare("UPDATE jogos SET numeros = ? WHERE id = ?").bind(JSON.stringify(n), String(b.id)).run();
    else await db.prepare("INSERT INTO jogos (id, numeros, bolao, valor, criado) VALUES (?, ?, ?, ?, ?)").bind(novoId(), JSON.stringify(n), String(b.bolao || "").trim().slice(0, 120) || null, dinheiro(b.valor) || null, Date.now()).run();
    return resp({ ok: true });
  }
  if (m === "DELETE" && r.startsWith("jogo/")) {
    await db.prepare("DELETE FROM jogos WHERE id = ?").bind(r.slice(5)).run();
    return resp({ ok: true });
  }

  if (m === "POST" && r === "foto") {
    const tipo = (request.headers.get("content-type") || "").split(";")[0];
    if (!["image/jpeg", "image/png", "image/webp"].includes(tipo)) return erro("Envie uma foto (JPG, PNG ou WebP).");
    const dados = await request.arrayBuffer();
    if (!dados.byteLength || dados.byteLength > 1_800_000) return erro("A foto ficou grande demais. Tente outra.");
    await db.prepare("INSERT INTO fotos (id, tipo, dados, criado) VALUES (?, ?, ?, ?)").bind(novoId(), tipo, dados, Date.now()).run();
    return resp({ ok: true });
  }
  if (m === "DELETE" && r.startsWith("foto/")) {
    await db.prepare("DELETE FROM fotos WHERE id = ?").bind(r.slice(5)).run();
    return resp({ ok: true });
  }

  return erro("Endereço não encontrado.", 404);
}
