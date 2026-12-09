/**
 * Backend do site da república.
 *
 * Este arquivo fica DENTRO da planilha "banco de dados" (Extensões > Apps Script).
 * Ele é publicado como app da Web, executando como o dono da planilha, e é a única
 * porta de entrada para os dados: o site manda usuário e senha, recebe um token
 * assinado e usa esse token para ler e gravar. A planilha continua privada.
 *
 * Não há cadastro: só entra quem está na aba "moradores" com tipo "morador" E tem
 * senha definida pelo menu "🔐 Acessos" da planilha.
 */

const TOKEN_DIAS = 30;          // quanto tempo o login dura no aparelho
const MAX_TENTATIVAS = 5;       // erros de senha seguidos antes de bloquear
const BLOQUEIO_MIN = 15;        // minutos de bloqueio depois disso
const ITERACOES = 2000;         // custo do hash da senha
const SENHA_MIN = 8;
const FUSO = 'America/Argentina/Buenos_Aires'; // horário gravado no log
const LOG_NO_SITE = 150;        // quantas linhas do log o site mostra

const ABAS = {
  moradores: ['id', 'nome', 'tipo'],
  config: ['chave', 'valor', 'explicação'],
  servicos: ['conta', 'paga_por'],
  meses: ['mes', 'dolar_ars', 'real_ars', 'obs'],
  aluguel: ['mes', 'morador', 'usd'],
  contas: ['mes', 'conta', 'valor_ars', 'vencimento', 'paga_por', 'pago'],
  depositos: ['mes', 'de', 'para', 'feito'],
  limpeza: ['semana', 'cozinha_feito', 'banheiro_feito'],
  bidones: ['id', 'data', 'tipo', 'detalhe', 'quem', 'bidones', 'pesos'],
  log: ['data_hora', 'usuario', 'acao', 'detalhe'],
};

/* ------------------------------------------------------------------ menu */

function onOpen() {
  SpreadsheetApp.getUi()
    .createMenu('🔐 Acessos')
    .addItem('Definir senha de um morador', 'menuDefinirSenha')
    .addItem('Ver quem tem acesso', 'menuVerAcessos')
    .addItem('Remover acesso de um morador', 'menuRemoverAcesso')
    .addSeparator()
    .addItem('Desconectar todos os aparelhos', 'menuDesconectarTodos')
    .addToUi();
}

function menuDefinirSenha() {
  const ui = SpreadsheetApp.getUi();
  const ids = moradoresComLogin_().map(m => m.id);
  const r1 = ui.prompt('Definir senha', 'Usuário (um destes: ' + ids.join(', ') + ')', ui.ButtonSet.OK_CANCEL);
  if (r1.getSelectedButton() !== ui.Button.OK) return;
  const id = r1.getResponseText().trim();
  if (ids.indexOf(id) < 0) { ui.alert('Usuário não encontrado na aba moradores (tipo "morador").'); return; }
  const r2 = ui.prompt('Definir senha', 'Nova senha para "' + id + '" (mínimo ' + SENHA_MIN + ' caracteres)', ui.ButtonSet.OK_CANCEL);
  if (r2.getSelectedButton() !== ui.Button.OK) return;
  const senha = r2.getResponseText();
  if (senha.length < SENHA_MIN) { ui.alert('Senha curta demais.'); return; }
  gravarSenha_(id, senha);
  ui.alert('Pronto. "' + id + '" já pode entrar no site com essa senha. Logins antigos desse usuário foram desconectados.');
}

function menuVerAcessos() {
  const props = PropertiesService.getScriptProperties();
  const linhas = moradoresComLogin_().map(m => m.id + ': ' + (props.getProperty('senha_' + m.id) ? 'tem senha' : 'sem senha (não entra)'));
  SpreadsheetApp.getUi().alert(linhas.join('\n'));
}

function menuRemoverAcesso() {
  const ui = SpreadsheetApp.getUi();
  const r = ui.prompt('Remover acesso', 'Usuário que não poderá mais entrar', ui.ButtonSet.OK_CANCEL);
  if (r.getSelectedButton() !== ui.Button.OK) return;
  const entrada = r.getResponseText().trim();
  if (!entrada) return;
  const props = PropertiesService.getScriptProperties();
  const alvoLower = entrada.toLowerCase();
  const morador = moradoresComLogin_().filter(m => m.id.toLowerCase() === alvoLower)[0];
  const chaveExistente = props.getKeys().filter(k => k.indexOf('senha_') === 0 && k.slice(6).toLowerCase() === alvoLower)[0];
  const id = morador ? morador.id : (chaveExistente ? chaveExistente.slice(6) : null);
  if (!id || (!morador && !chaveExistente)) {
    ui.alert('Usuário "' + entrada + '" não encontrado.');
    return;
  }
  if (!props.getProperty('senha_' + id)) {
    ui.alert('"' + id + '" já estava sem senha.');
    return;
  }
  props.deleteProperty('senha_' + id);
  props.setProperty('versao_' + id, String(Number(props.getProperty('versao_' + id) || 0) + 1));
  ui.alert('Acesso de "' + id + '" removido.');
}

function menuDesconectarTodos() {
  PropertiesService.getScriptProperties().setProperty('segredo', novoSegredo_());
  SpreadsheetApp.getUi().alert('Todos os aparelhos foram desconectados. Cada um precisa entrar de novo.');
}

/* ------------------------------------------------------------------ web */

function doGet() {
  return json_({ ok: true, servico: 'republica-api' });
}

function doPost(e) {
  let req;
  try { req = JSON.parse(e.postData.contents); } catch (err) { return json_({ ok: false, erro: 'pedido inválido' }); }
  try {
    const acao = String(req.acao || '');
    if (acao === 'login') return json_(login_(req));
    const eu = verificarToken_(req.token);
    if (!eu) return json_({ ok: false, erro: 'sessao', mensagem: 'Sessão expirada. Entre de novo.' });
    switch (acao) {
      case 'dados': registrarAcesso_(eu); return json_({ ok: true, dados: lerTudo_(eu) });
      case 'salvarMes': return json_(comTrava_(() => salvarMes_(req.mes, eu)));
      case 'apagarMes': return json_(comTrava_(() => apagarMes_(req.id, eu)));
      case 'limpeza': return json_(comTrava_(() => marcarLimpeza_(req, eu)));
      case 'bidonAdd': return json_(comTrava_(() => bidonAdd_(req.lanc, eu)));
      case 'bidonDel': return json_(comTrava_(() => bidonDel_(req.id, eu)));
      case 'trocarSenha': return json_(trocarSenha_(eu, req));
      default: return json_({ ok: false, erro: 'ação desconhecida' });
    }
  } catch (err) {
    return json_({ ok: false, erro: 'falha', mensagem: String(err && err.message || err) });
  }
}

function json_(obj) {
  return ContentService.createTextOutput(JSON.stringify(obj)).setMimeType(ContentService.MimeType.JSON);
}

function comTrava_(fn) {
  const lock = LockService.getScriptLock();
  lock.waitLock(20000);
  try { return fn(); } finally { lock.releaseLock(); }
}

/* ------------------------------------------------------------------ auth */

function login_(req) {
  const id = String(req.usuario || '').trim().toLowerCase().slice(0, 40);
  const senha = String(req.senha || '');
  const cache = CacheService.getScriptCache();
  const chaveFalha = 'falhas_' + id.replace(/[^a-z0-9_]/g, '_');
  const falhas = Number(cache.get(chaveFalha) || 0);
  if (falhas >= MAX_TENTATIVAS) {
    return { ok: false, erro: 'bloqueado', mensagem: 'Muitas tentativas. Espere ' + BLOQUEIO_MIN + ' minutos.' };
  }
  const m = moradoresComLogin_().filter(x => x.id.toLowerCase() === id)[0];
  const ok = m && conferirSenha_(m.id, senha);
  if (!ok) {
    cache.put(chaveFalha, String(falhas + 1), BLOQUEIO_MIN * 60);
    registrar_(id || '?', 'login recusado', 'Senha ou usuário incorretos' + (falhas + 1 >= MAX_TENTATIVAS ? ' (bloqueado por ' + BLOQUEIO_MIN + ' min)' : ''));
    Utilities.sleep(400);
    return { ok: false, erro: 'credenciais', mensagem: 'Usuário ou senha incorretos.' };
  }
  cache.remove(chaveFalha);
  registrar_(m.id, 'login', 'Entrou no site');
  cache.put('acesso_' + m.id, '1', 3600);
  return { ok: true, token: criarToken_(m.id), eu: { id: m.id, nome: m.nome } };
}

function trocarSenha_(eu, req) {
  if (!conferirSenha_(eu.id, String(req.atual || ''))) return { ok: false, erro: 'credenciais', mensagem: 'Senha atual incorreta.' };
  const nova = String(req.nova || '');
  if (nova.length < SENHA_MIN) return { ok: false, erro: 'senha', mensagem: 'A nova senha precisa ter pelo menos ' + SENHA_MIN + ' caracteres.' };
  gravarSenha_(eu.id, nova);
  registrar_(eu.id, 'senha', 'Trocou a própria senha');
  return { ok: true, token: criarToken_(eu.id) };
}

function moradoresComLogin_() {
  return lerTabela_('moradores').filter(m => m.id && String(m.tipo).trim() === 'morador')
    .map(m => ({ id: String(m.id).trim(), nome: String(m.nome || m.id).trim() }));
}

function hashSenha_(senha, saltB64) {
  const salt = Utilities.base64Decode(saltB64);
  let d = Utilities.computeHmacSha256Signature(Utilities.newBlob(senha).getBytes(), salt);
  for (let i = 0; i < ITERACOES; i++) d = Utilities.computeHmacSha256Signature(d, salt);
  return Utilities.base64Encode(d);
}

function gravarSenha_(id, senha) {
  const props = PropertiesService.getScriptProperties();
  const salt = Utilities.base64Encode(Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, Utilities.getUuid() + Date.now()));
  props.setProperty('senha_' + id, JSON.stringify({ salt: salt, hash: hashSenha_(senha, salt) }));
  props.setProperty('versao_' + id, String(Number(props.getProperty('versao_' + id) || 0) + 1));
}

function conferirSenha_(id, senha) {
  const raw = PropertiesService.getScriptProperties().getProperty('senha_' + id);
  if (!raw || !senha) return false;
  const s = JSON.parse(raw);
  return iguais_(hashSenha_(senha, s.salt), s.hash);
}

function iguais_(a, b) {
  if (a.length !== b.length) return false;
  let r = 0;
  for (let i = 0; i < a.length; i++) r |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return r === 0;
}

function novoSegredo_() { return Utilities.getUuid() + Utilities.getUuid(); }

function segredo_() {
  const props = PropertiesService.getScriptProperties();
  let s = props.getProperty('segredo');
  if (!s) { s = novoSegredo_(); props.setProperty('segredo', s); }
  return s;
}

function b64url_(bytesOuTexto) {
  return Utilities.base64EncodeWebSafe(bytesOuTexto).replace(/=+$/, '');
}

function assinar_(payload) {
  return b64url_(Utilities.computeHmacSha256Signature(payload, segredo_()));
}

function criarToken_(id) {
  const versao = PropertiesService.getScriptProperties().getProperty('versao_' + id) || '0';
  const exp = Date.now() + TOKEN_DIAS * 864e5;
  const payload = [id, exp, versao].join('|');
  return b64url_(payload) + '.' + assinar_(payload);
}

function verificarToken_(token) {
  if (!token || typeof token !== 'string' || token.indexOf('.') < 0) return null;
  const partes = token.split('.');
  let payload;
  try { payload = Utilities.newBlob(Utilities.base64DecodeWebSafe(partes[0])).getDataAsString(); } catch (e) { return null; }
  if (!iguais_(assinar_(payload), partes[1])) return null;
  const [id, exp, versao] = payload.split('|');
  if (Number(exp) < Date.now()) return null;
  const props = PropertiesService.getScriptProperties();
  if (!props.getProperty('senha_' + id)) return null;
  if ((props.getProperty('versao_' + id) || '0') !== versao) return null;
  const m = moradoresComLogin_().filter(x => x.id === id)[0];
  return m || null;
}

/* ------------------------------------------------------------------ planilha */

function aba_(nome) {
  const sh = SpreadsheetApp.getActive().getSheetByName(nome);
  if (!sh) throw new Error('Aba "' + nome + '" não encontrada');
  return sh;
}

function texto_(v, formato) {
  if (v instanceof Date) return Utilities.formatDate(v, Session.getScriptTimeZone(), formato || 'yyyy-MM-dd');
  return v == null ? '' : String(v).trim();
}

function lerTabela_(nome) {
  const sh = aba_(nome);
  const vals = sh.getDataRange().getValues();
  const cab = vals.shift().map(h => String(h).trim());
  return vals.filter(temDados_).map(r => {
    const o = {};
    cab.forEach((h, i) => { o[h] = r[i]; });
    return o;
  });
}

function seguro_(v) {
  // evita que um texto vire fórmula na planilha
  if (typeof v === 'string' && /^[=+\-@]/.test(v)) return "'" + v;
  return v;
}

function reescrever_(nome, linhas) {
  const sh = aba_(nome);
  const cab = ABAS[nome];
  const ultima = sh.getLastRow();
  if (ultima > 1) sh.getRange(2, 1, ultima - 1, cab.length).clearContent();
  if (linhas.length) sh.getRange(2, 1, linhas.length, cab.length).setValues(linhas.map(r => r.map(seguro_)));
}

function linhasDe_(nome) {
  const sh = aba_(nome);
  const ultima = sh.getLastRow();
  if (ultima < 2) return [];
  return sh.getRange(2, 1, ultima - 1, ABAS[nome].length).getValues()
    .filter(temDados_);
}

// Caixas de seleção vazias valem FALSE: uma linha só conta se tiver algum texto ou número.
function temDados_(r) {
  return r.some(c => c !== '' && c !== null && c !== false);
}

function num_(v) {
  if (v === '' || v === null || v === undefined) return null;
  const n = Number(v);
  return isFinite(n) ? n : null;
}

function vazio_(v) { return v === null ? '' : v; }

function bool_(v) { return v === true || String(v).toUpperCase() === 'TRUE'; }

function lerTudo_(eu, semLog) {
  const moradores = lerTabela_('moradores').filter(m => m.id).map(m => ({
    id: texto_(m.id), nome: texto_(m.nome) || texto_(m.id), tipo: texto_(m.tipo) || 'morador',
  }));
  const config = {};
  lerTabela_('config').forEach(c => { if (c.chave) config[texto_(c.chave)] = texto_(c.valor); });
  const servicos = lerTabela_('servicos').filter(s => s.conta).map(s => ({ nome: texto_(s.conta), pagaPor: texto_(s.paga_por) }));

  const meses = {};
  const mes = id => meses[id] || (meses[id] = { mes: id, dolar: null, real: null, obs: '', aluguel: {}, contas: [], depositos: {} });
  lerTabela_('meses').forEach(r => {
    const id = texto_(r.mes, 'yyyy-MM'); if (!id) return;
    const m = mes(id); m.dolar = num_(r.dolar_ars); m.real = num_(r.real_ars); m.obs = texto_(r.obs);
  });
  lerTabela_('aluguel').forEach(r => {
    const id = texto_(r.mes, 'yyyy-MM'); if (!id || !r.morador) return;
    mes(id).aluguel[texto_(r.morador)] = num_(r.usd) || 0;
  });
  lerTabela_('contas').forEach(r => {
    const id = texto_(r.mes, 'yyyy-MM'); if (!id) return;
    mes(id).contas.push({ nome: texto_(r.conta), valor: num_(r.valor_ars), venc: texto_(r.vencimento, 'dd/MM'), pagaPor: texto_(r.paga_por), pago: bool_(r.pago) });
  });
  lerTabela_('depositos').forEach(r => {
    const id = texto_(r.mes, 'yyyy-MM'); if (!id) return;
    mes(id).depositos[texto_(r.de) + '>' + texto_(r.para)] = bool_(r.feito);
  });

  const limpeza = {};
  lerTabela_('limpeza').forEach(r => {
    const s = texto_(r.semana); if (!s) return;
    limpeza[s] = { cozinha: bool_(r.cozinha_feito), banheiro: bool_(r.banheiro_feito) };
  });

  const bid = {};
  lerTabela_('bidones').forEach(r => {
    const id = texto_(r.id); if (!id) return;
    const b = bid[id] || (bid[id] = { id: id, data: texto_(r.data), tipo: texto_(r.tipo), detalhe: texto_(r.detalhe), split: {}, pesos: {} });
    const q = texto_(r.quem); if (!q) return;
    const v = num_(r.bidones); if (v) b.split[q] = (b.split[q] || 0) + v;
    const p = num_(r.pesos); if (p) b.pesos[q] = (b.pesos[q] || 0) + p;
  });

  return { eu: eu, moradores: moradores, config: config, servicos: servicos, meses: meses, limpeza: limpeza, bidones: Object.keys(bid).map(k => bid[k]), log: semLog ? [] : lerLog_() };
}

/* ------------------------------------------------------------------ gravação */

function idsValidos_() {
  return lerTabela_('moradores').map(m => texto_(m.id)).filter(String);
}

function texCurto_(v, max) { return String(v == null ? '' : v).trim().slice(0, max || 80); }

function salvarMes_(m, eu) {
  if (!m || !/^\d{4}-\d{2}$/.test(m.mes || '')) throw new Error('Mês inválido');
  const id = m.mes;
  const antes = lerTudo_(eu, true).meses[id] || null;
  const ids = idsValidos_();
  const valido = x => ids.indexOf(x) >= 0;

  const meses = linhasDe_('meses').filter(r => texto_(r[0], 'yyyy-MM') !== id);
  meses.push([id, vazio_(num_(m.dolar)), vazio_(num_(m.real)), texCurto_(m.obs, 200)]);
  meses.sort((a, b) => texto_(a[0], 'yyyy-MM').localeCompare(texto_(b[0], 'yyyy-MM')));
  reescrever_('meses', meses.map(r => [texto_(r[0], 'yyyy-MM'), r[1], r[2], r[3]]));

  const alug = linhasDe_('aluguel').filter(r => texto_(r[0], 'yyyy-MM') !== id).map(r => [texto_(r[0], 'yyyy-MM'), r[1], r[2]]);
  Object.keys(m.aluguel || {}).filter(valido).forEach(k => alug.push([id, k, num_(m.aluguel[k]) || 0]));
  alug.sort((a, b) => a[0].localeCompare(b[0]));
  reescrever_('aluguel', alug);

  const contas = linhasDe_('contas').filter(r => texto_(r[0], 'yyyy-MM') !== id).map(r => [texto_(r[0], 'yyyy-MM'), r[1], r[2], texto_(r[3], 'dd/MM'), r[4], r[5]]);
  (m.contas || []).slice(0, 40).forEach(c => {
    contas.push([id, texCurto_(c.nome, 40).toUpperCase(), vazio_(num_(c.valor)), texCurto_(c.venc, 10), valido(c.pagaPor) ? c.pagaPor : '', !!c.pago]);
  });
  contas.sort((a, b) => a[0].localeCompare(b[0]));
  reescrever_('contas', contas);

  const deps = linhasDe_('depositos').filter(r => texto_(r[0], 'yyyy-MM') !== id).map(r => [texto_(r[0], 'yyyy-MM'), r[1], r[2], r[3]]);
  Object.keys(m.depositos || {}).forEach(k => {
    const [de, para] = k.split('>');
    if (valido(de) && valido(para)) deps.push([id, de, para, !!m.depositos[k]]);
  });
  deps.sort((a, b) => a[0].localeCompare(b[0]));
  reescrever_('depositos', deps);
  const depois = lerTudo_(eu, true).meses[id];
  const mudancas = diffMes_(antes, depois, nomesPorId_());
  if (mudancas.length) registrar_(eu.id, antes ? 'alterou mês' : 'criou mês', rotuloMes_(id) + ': ' + mudancas.join('; '));
  return { ok: true };
}

function apagarMes_(id, eu) {
  if (!/^\d{4}-\d{2}$/.test(id || '')) throw new Error('Mês inválido');
  ['meses', 'aluguel', 'contas', 'depositos'].forEach(nome => {
    const linhas = linhasDe_(nome).filter(r => texto_(r[0], 'yyyy-MM') !== id)
      .map(r => { r[0] = texto_(r[0], 'yyyy-MM'); if (nome === 'contas') r[3] = texto_(r[3], 'dd/MM'); return r; });
    reescrever_(nome, linhas);
  });
  registrar_(eu.id, 'apagou mês', rotuloMes_(id));
  return { ok: true };
}

function marcarLimpeza_(req, eu) {
  const semana = String(req.semana || '');
  if (!/^\d{4}-\d{2}-\d{2}$/.test(semana)) throw new Error('Semana inválida');
  const campo = req.campo === 'banheiro' ? 2 : req.campo === 'cozinha' ? 1 : 0;
  if (!campo) throw new Error('Campo inválido');
  const linhas = linhasDe_('limpeza').map(r => [texto_(r[0]), r[1] === true, r[2] === true]);
  let l = linhas.filter(r => r[0] === semana)[0];
  if (!l) { l = [semana, false, false]; linhas.push(l); }
  l[campo] = !!req.feito;
  linhas.sort((a, b) => a[0].localeCompare(b[0]));
  reescrever_('limpeza', linhas);
  registrar_(eu.id, 'limpeza', (campo === 1 ? 'Cozinha' : 'Banheiro') + ' da semana de ' + semana + (req.feito ? ' marcada como feita' : ' desmarcada'));
  return { ok: true };
}

function bidonAdd_(lanc, eu) {
  if (!lanc) throw new Error('Lançamento vazio');
  const data = String(lanc.data || '');
  if (data && !/^\d{4}-\d{2}-\d{2}$/.test(data)) throw new Error('Data inválida');
  const tipo = ['compra', 'pagamento', 'saldo'].indexOf(lanc.tipo) >= 0 ? lanc.tipo : 'compra';
  const ids = idsValidos_();
  const id = 'b' + Date.now();
  const sh = aba_('bidones');
  const novas = Object.keys(lanc.split || {}).filter(k => ids.indexOf(k) >= 0).map(k =>
    [id, data, tipo, texCurto_(lanc.detalhe, 120), k, num_(lanc.split[k]) || 0, '']);
  if (!novas.length) throw new Error('Ninguém marcado');
  sh.getRange(sh.getLastRow() + 1, 1, novas.length, ABAS.bidones.length).setValues(novas.map(r => r.map(seguro_)));
  registrar_(eu.id, 'bidones', 'Lançou ' + tipo + ' em ' + (data || 'sem data') + ': ' + novas.map(r => (nomesPorId_()[r[4]] || r[4]) + ' ' + numTxt_(r[5])).join(', '));
  return { ok: true, id: id };
}

function bidonDel_(id, eu) {
  id = String(id || '');
  if (!id) throw new Error('Lançamento inválido');
  const todas = linhasDe_('bidones');
  const apagadas = todas.filter(r => texto_(r[0]) === id);
  const linhas = todas.filter(r => texto_(r[0]) !== id).map(r => { r[1] = texto_(r[1]); return r; });
  reescrever_('bidones', linhas);
  if (apagadas.length) registrar_(eu.id, 'bidones', 'Apagou o lançamento de ' + texto_(apagadas[0][1]) + ' (' + texto_(apagadas[0][3]) + ')');
  return { ok: true };
}

/* ------------------------------------------------------------------ log */

function abaLog_() {
  const ss = SpreadsheetApp.getActive();
  let sh = ss.getSheetByName('log');
  if (!sh) {
    sh = ss.insertSheet('log');
    sh.getRange(1, 1, 1, ABAS.log.length).setValues([ABAS.log]).setFontWeight('bold');
    sh.setFrozenRows(1);
    sh.getRange('A:D').setNumberFormat('@');
  }
  return sh;
}

function registrar_(usuario, acao, detalhe) {
  try {
    const quando = Utilities.formatDate(new Date(), FUSO, 'yyyy-MM-dd HH:mm:ss');
    abaLog_().appendRow([quando, seguro_(String(usuario).slice(0, 40)), acao, seguro_(String(detalhe || '').slice(0, 1000))]);
  } catch (e) {
    // o log nunca pode impedir o uso do site
  }
}

function registrarAcesso_(eu) {
  const cache = CacheService.getScriptCache();
  if (cache.get('acesso_' + eu.id)) return;
  cache.put('acesso_' + eu.id, '1', 3600);
  registrar_(eu.id, 'acesso', 'Abriu o site');
}

function lerLog_() {
  const sh = abaLog_();
  const ultima = sh.getLastRow();
  if (ultima < 2) return [];
  const n = Math.min(LOG_NO_SITE, ultima - 1);
  return sh.getRange(ultima - n + 1, 1, n, 4).getValues().reverse().map(r => ({
    quando: texto_(r[0], 'yyyy-MM-dd HH:mm:ss'), usuario: texto_(r[1]), acao: texto_(r[2]), detalhe: texto_(r[3]),
  }));
}

const MESES_PT_ = ['Janeiro', 'Fevereiro', 'Março', 'Abril', 'Maio', 'Junho', 'Julho', 'Agosto', 'Setembro', 'Outubro', 'Novembro', 'Dezembro'];
function nomesPorId_() {
  const o = {};
  lerTabela_('moradores').forEach(m => { if (m.id) o[texto_(m.id)] = texto_(m.nome) || texto_(m.id); });
  return o;
}

function rotuloMes_(id) { const p = id.split('-'); return MESES_PT_[Number(p[1]) - 1] + '/' + p[0].slice(2); }

function numTxt_(n) {
  if (n === null || n === undefined || n === '') return '—';
  const neg = n < 0, v = Math.abs(Number(n));
  const [int, dec] = v.toFixed(2).split('.');
  const txt = int.replace(/\B(?=(\d{3})+(?!\d))/g, '.') + (dec === '00' ? '' : ',' + dec);
  return (neg ? '-' : '') + txt;
}

function diffMes_(a, b, nomes) {
  const out = [];
  const nm = k => (nomes && nomes[k]) || k;
  if (!a) {
    out.push((b.contas || []).length + ' contas');
    return out;
  }
  if (a.dolar !== b.dolar) out.push('dólar ' + numTxt_(a.dolar) + ' → ' + numTxt_(b.dolar));
  if (a.real !== b.real) out.push('real ' + numTxt_(a.real) + ' → ' + numTxt_(b.real));
  if ((a.obs || '') !== (b.obs || '')) out.push('obs "' + (b.obs || '') + '"');
  const quem = Object.keys(Object.assign({}, a.aluguel, b.aluguel));
  quem.forEach(k => { if ((a.aluguel[k] || 0) !== (b.aluguel[k] || 0)) out.push('aluguel ' + nm(k) + ' US$ ' + numTxt_(a.aluguel[k]) + ' → ' + numTxt_(b.aluguel[k])); });
  const porNome = l => { const o = {}; (l || []).forEach(c => { o[c.nome] = c; }); return o; };
  const ca = porNome(a.contas), cb = porNome(b.contas);
  Object.keys(cb).forEach(n => {
    const x = ca[n], y = cb[n];
    if (!x) { out.push('nova conta ' + n + (y.valor !== null ? ' ' + numTxt_(y.valor) : '')); return; }
    if (x.valor !== y.valor) out.push(n + ' ' + numTxt_(x.valor) + ' → ' + numTxt_(y.valor));
    if ((x.venc || '') !== (y.venc || '')) out.push(n + ' vencimento ' + (y.venc || '—'));
    if (x.pagaPor !== y.pagaPor) out.push(n + ' paga por ' + (y.pagaPor ? nm(y.pagaPor) : '—'));
    if (x.pago !== y.pago) out.push(n + (y.pago ? ' marcada como paga' : ' desmarcada como paga'));
  });
  Object.keys(ca).forEach(n => { if (!cb[n]) out.push('removeu ' + n); });
  const deps = Object.keys(Object.assign({}, a.depositos, b.depositos));
  deps.forEach(k => {
    if (!!a.depositos[k] !== !!b.depositos[k]) out.push('depósito ' + k.split('>').map(nm).join(' → ') + (b.depositos[k] ? ' feito' : ' desmarcado'));
  });
  return out;
}
