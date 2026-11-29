'use strict';

const autuacoesDiretas = (() => {
 const el = id => document.getElementById(id);
 const form = el('m10-form');
 const camposCadastro = ['equipe_id','nome_autuado','cpf_cnpj','rg','endereco_obra','bairro',
  'ponto_referencia','fiscal_responsavel','detalhes_tecnicos','observacoes'];
 const valorBR = new Intl.NumberFormat('pt-BR', {style:'currency', currency:'BRL'});
 const moeda = centavos => valorBR.format(centavos / 100);
 const equipe = id => equipesAtuais.find(e => String(e.id) === String(id))?.nome || 'Equipe ' + id;
 const podeCadastrar = () => perfilAtual?.ativo &&
  (perfilAtual.perfil === 'administrador' || (perfilAtual.perfil === 'fiscal' && perfilAtual.equipe_id != null));
 const porData = (a,b) => (a.data_auto + a.hora_auto).localeCompare(b.data_auto + b.hora_auto) ||
  a.numero_auto.localeCompare(b.numero_auto,'pt-BR',{numeric:true});
 const esc = value => String(value ?? '').replace(/[&<>"']/g, char =>
  ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'})[char]);
 let idCadastro, usuarioFormulario, pendente;
 let enviando = false;

 function centavos(valor) {
  const numero = String(valor ?? '').trim();
  const semSeparadores = /^\d{1,3}(?:\.\d{3})+(?:,\d{1,2})?$/.test(numero) ? numero.replace(/\./g,'') : numero;
  const [,reais,fracao=''] = semSeparadores.match(/^(\d{1,10})(?:[.,](\d{1,2}))?$/) || [];
  return reais ? Number(reais) * 100 + Number(fracao.padEnd(2,'0')) : 0;
 }

 function subtotal(auto) {
  return auto.multas.reduce((soma, multa) => soma + centavos(multa.valor_multa), 0);
 }

 function atualizarTotal() {
  let total = 0;
  for (const auto of el('m10-infracoes').children) {
   const valor = [...auto.querySelectorAll('[name=valor_multa]')].reduce((soma, campo) => soma + centavos(campo.value), 0);
   auto.querySelector('output').textContent = moeda(valor);
   total += valor;
  }
  el('m10-total').textContent = moeda(total);
 }

 function atualizarBotoes(grupo, nome) {
  [...grupo.children].forEach((bloco, indice) => {
   bloco.querySelector('legend').textContent = nome + ' ' + (indice + 1);
   bloco.querySelector('[data-remover]').hidden = grupo.children.length === 1;
  });
 }

 function adicionar(grupo, modelo, nome) {
  const bloco = el(modelo).content.firstElementChild.cloneNode(true);
  const data = bloco.querySelector('[name=data_auto]');
  if (data) data.value = m2Data();
  bloco.querySelector('[data-remover]').addEventListener('click', () => {
   bloco.remove();
   atualizarBotoes(grupo,nome);
   atualizarTotal();
  });
  grupo.append(bloco);
  atualizarBotoes(grupo,nome);
  return bloco;
 }

 function adicionarMulta(auto) {
  return adicionar(auto.querySelector('.m10-itens'), 'm10-modelo-multa', 'Multa');
 }

 function adicionarInfracao() {
  const auto = adicionar(el('m10-infracoes'), 'm10-modelo-infracao', 'Auto de infração');
  auto.querySelector('[data-multa]').addEventListener('click', () => adicionarMulta(auto).querySelector('input').focus());
  adicionarMulta(auto);
  atualizarTotal();
  return auto;
 }

 function adicionarEmbargo() {
  return adicionar(el('m10-embargos'), 'm10-modelo-embargo', 'Auto de embargo');
 }

 function limpar() {
  idCadastro = null;
  usuarioFormulario = null;
  pendente = null;
  form.reset();
  el('m10-infracoes').replaceChildren();
  el('m10-embargos').replaceChildren();
  el('m10-campos').disabled = false;
  el('m10-salvar').disabled = false;
  el('m10-salvar').textContent = 'Salvar autuação';
  status('m10-status','');
 }

 function atualizarSessao() {
  el('m10-abrir').hidden = !podeCadastrar();
  if (usuarioFormulario && usuarioFormulario !== usuarioAtual?.id) {
   el('menu10-area').hidden = true;
   limpar();
  }
 }

 function abrir() {
  if (!podeCadastrar()) return;
  if (!idCadastro) {
   idCadastro = crypto.randomUUID();
   usuarioFormulario = usuarioAtual.id;
   const sel = el('m10-equipe');
   sel.replaceChildren();
   for (const eq of equipesAtuais) {
    if (perfilAtual.perfil === 'administrador' || String(eq.id) === String(perfilAtual.equipe_id)) {
     sel.add(new Option(eq.nome,String(eq.id)));
    }
   }
   if (perfilAtual.equipe_id != null) sel.value = String(perfilAtual.equipe_id);
   adicionarInfracao();
   adicionarEmbargo();
  }
  el('app-area').hidden = true;
  el('menu10-area').hidden = false;
  el('menu10-area').scrollIntoView();
 }

 function valores(bloco, nomes) {
  return Object.fromEntries(nomes.map(nome => [nome,bloco.querySelector('[name='+nome+']').value.trim()]));
 }

 function prepararCadastro() {
  const dados = valores(form,camposCadastro);
  if (!dados.nome_autuado || !dados.endereco_obra || !dados.equipe_id) {
   throw Error('Informe o nome do autuado, o endereço da obra e a equipe.');
  }
  const fotos = [];
  function prepararFotos(bloco,tipo,numero_auto) {
   const descricao = bloco.querySelector('[name=descricao_foto]').value.trim();
   for (const arquivo of bloco.querySelector('[name=fotos]').files) {
    fotos.push({arquivo,tipo,numero_auto,descricao,caminho_storage:
     'autuacoes-diretas/' + usuarioFormulario + '/' + crypto.randomUUID() + '.webp'});
   }
  }
  function documentos(grupo,tipo,camposExtras) {
   const numeros = new Set();
   return [...el(grupo).children].map(bloco => {
    const auto = valores(bloco,['numero_auto','data_auto','hora_auto',...camposExtras]);
    auto.numero_auto = auto.numero_auto.toUpperCase();
    if (Object.values(auto).some(v => !v)) throw Error('Preencha todos os campos obrigatórios dos autos.');
    if (numeros.has(auto.numero_auto)) throw Error('O número ' + auto.numero_auto + ' está repetido.');
    numeros.add(auto.numero_auto);
    prepararFotos(bloco,tipo,auto.numero_auto);
    if (tipo === 'infracao') {
     auto.multas = [...bloco.querySelectorAll('.m10-itens fieldset')].map(item => {
      const multa = valores(item,['natureza_infracao','codigo_infracao','artigo','tipo_multa','valor_multa']);
      const valor = centavos(multa.valor_multa);
      if (!valor || Object.values(multa).some(v => !v)) {
       throw Error('Preencha todos os campos da multa e informe um valor positivo com até duas casas decimais.');
      }
      multa.valor_multa = (valor / 100).toFixed(2);
      return multa;
     });
    }
    return auto;
   });
  }
  prepararFotos(el('m10-fotos-local'),'local',null);
  dados.infracoes = documentos('m10-infracoes','infracao',[]);
  dados.embargos = documentos('m10-embargos','embargo',['tipo_embargo','motivo']);
  const primeira = [...dados.infracoes].sort(porData)[0];
  if (dados.embargos.some(auto => auto.data_auto + auto.hora_auto < primeira.data_auto + primeira.hora_auto)) {
   throw Error('O embargo deve ocorrer a partir do primeiro auto de infração.');
  }
  dados.fotos = fotos.map(({arquivo,...foto}) => foto);
  return {dados,fotos};
 }

 async function salvar(evento) {
  evento.preventDefault();
  if (enviando || !podeCadastrar() || usuarioFormulario !== usuarioAtual?.id) return;
  enviando = true;
  el('m10-salvar').disabled = true;
  el('m10-campos').disabled = true;
  const dono = usuarioFormulario;
  const id = idCadastro;
  const storage = cliente.storage.from(FOTO_BUCKET);
  let requisicao;
  try {
   requisicao = pendente || prepararCadastro();
   for (const [i,foto] of requisicao.fotos.entries()) {
    if (foto.enviada) continue;
    status('m10-status','Enviando fotografia ' + (i + 1) + ' de ' + requisicao.fotos.length + '…');
    const imagem = await comprimirFoto(foto.arquivo);
    if (dono !== usuarioFormulario) return;
    foto.tentada = true;
    const {error} = await storage.upload(foto.caminho_storage,imagem,{contentType:'image/webp',upsert:false});
    if (error) throw error;
    foto.enviada = true;
   }
   if (dono !== usuarioFormulario) return;
   status('m10-status','Salvando autuação e documentos…');
   pendente = requisicao;
   const {data,error} = await cliente.rpc('saj_cadastrar_autuacao_direta',{p_id:id,p_dados:requisicao.dados});
   if (error) {
    if (/^(22|23|42501|P0002)/.test(error.code || '')) pendente = null;
    throw error;
   }
   if (data !== id) throw Error('O servidor ainda não confirmou este cadastro.');
   if (dono !== usuarioFormulario) return;
   const visivel = !el('menu10-area').hidden;
   limpar();
   if (visivel) {
    abrir();
    status('m10-status','Autuação cadastrada. Consulte os autos nos menus 6, 7 e 9.');
   }
  } catch (e) {
   if (!pendente && dono === usuarioFormulario) {
    const caminhos = requisicao?.fotos.filter(f => f.tentada).map(f => f.caminho_storage) || [];
    if (caminhos.length) {
     try {
      const {error} = await storage.remove(caminhos);
      if (error) throw error;
     } catch (erro) { console.error('Falha ao limpar fotografias pendentes',erro); }
    }
   }
   if (dono !== usuarioFormulario) return;
   const detalhe = e.code === '23505' ? 'Já existe um auto com esse número.' : erroTexto(e);
   status('m10-status', pendente ? 'O servidor ainda não confirmou o cadastro. Clique em Tentar novamente para verificar o mesmo envio.' : detalhe,true);
  } finally {
   enviando = false;
   if (dono === usuarioFormulario) {
    el('m10-campos').disabled = Boolean(pendente);
    el('m10-salvar').disabled = false;
    el('m10-salvar').textContent = pendente ? 'Tentar novamente' : 'Salvar autuação';
   }
  }
 }

 const selecao = 'id,equipe_id,nome_autuado,cpf_cnpj,rg,endereco_obra,bairro,ponto_referencia,fiscal_responsavel,detalhes_tecnicos,observacoes,criado_em,' +
  'infracoes:autos_infracao_diretos(id,numero_auto,data_auto,hora_auto,multas:itens_multa_direta(natureza_infracao,codigo_infracao,artigo,tipo_multa,valor_multa)),' +
  'embargos:autos_embargo_diretos(id,numero_auto,data_auto,hora_auto,tipo_embargo,motivo)';
 function normalizar(registro) {
  registro.infracoes.sort(porData);
  registro.embargos.sort(porData);
  registro.data = registro.infracoes[0]?.data_auto || registro.criado_em.slice(0,10);
  registro.total = registro.infracoes.reduce((soma,auto) => soma + subtotal(auto),0);
  return registro;
 }
 async function listar(equipeId) {
  const registros = [];
  for (let inicio = 0;; inicio += 200) {
   let consulta = cliente.from('autuacoes_diretas').select(selecao).order('criado_em',{ascending:false}).order('id');
   if (equipeId) consulta = consulta.eq('equipe_id',equipeId);
   const {data,error} = await consulta.range(inicio,inicio + 199);
   if (error) throw error;
   registros.push(...data.map(normalizar));
   if (data.length < 200) return registros;
  }
 }
 function corresponde(registro,termo) {
  return m3Texto([registro.nome_autuado,registro.endereco_obra,registro.bairro,
   ...registro.infracoes.map(auto => auto.numero_auto),...registro.embargos.map(auto => auto.numero_auto)]
   .filter(Boolean).join(' ')).includes(m3Texto(termo));
 }

 async function carregarFotos(registro) {
  const {data,error} = await cliente.from('fotografias_autuacao_direta')
   .select('auto_infracao_id,auto_embargo_id,caminho_storage,descricao').eq('autuacao_id',registro.id).order('criado_em').order('id');
  if (error) throw error;
  const autos = new Map([...registro.infracoes,...registro.embargos].map(auto => [auto.id,auto.numero_auto]));
  const storage = cliente.storage.from(FOTO_BUCKET);
  return Promise.all(data.map(async foto => {
   const {data:blob,error:erro} = await storage.download(foto.caminho_storage);
   if (erro) throw erro;
   const titulo = foto.auto_infracao_id ? 'Auto de infração ' + autos.get(foto.auto_infracao_id) :
    foto.auto_embargo_id ? 'Auto de embargo ' + autos.get(foto.auto_embargo_id) : 'Local da obra';
   return {blob,titulo,descricao:foto.descricao};
  }));
 }

 const identificacao = registro => [
  ['Autuado',registro.nome_autuado],['CPF/CNPJ',registro.cpf_cnpj],['RG',registro.rg],
  ['Endereço da obra',registro.endereco_obra],['Bairro',registro.bairro],['Ponto de referência',registro.ponto_referencia],
  ['Equipe',equipe(registro.equipe_id)],['Fiscal responsável',registro.fiscal_responsavel],
  ['Detalhes técnicos',registro.detalhes_tecnicos],['Observações',registro.observacoes]
 ].filter(([,valor]) => valor);
 const fiscais = registro => gruposAssinaturasFiscais(equipe(registro.equipe_id)).flatMap(([,fiscais]) => fiscais);
 const multaCampos = multa => [
  ['Natureza da infração',multa.natureza_infracao],['Código',multa.codigo_infracao],['Artigo',multa.artigo],
  ['Tipo de multa',multa.tipo_multa],['Valor',moeda(centavos(multa.valor_multa))]
 ];
 const resumoAuto = auto => auto.numero_auto + ' — ' + m2Format(auto.data_auto) + ' às ' + auto.hora_auto.slice(0,5);

 async function abrirDetalhes(registro,origemStatus) {
  const aba = window.open('','_blank');
  if (!aba) { status(origemStatus,'Permita janelas pop-up para visualizar a autuação.',true); return; }
  aba.opener = null;
  aba.document.body.textContent = 'Carregando autuação…';
  try {
   const fotos = await carregarFotos(registro);
   if (aba.closed) return;
   const galeria = await Promise.all(fotos.map(async foto => {
    const link = await new Promise((resolve,reject) => {
     const leitor = new FileReader();
     leitor.onload = () => resolve(leitor.result);
     leitor.onerror = () => reject(leitor.error);
     leitor.readAsDataURL(foto.blob);
    });
    return '<figure><img src="' + esc(link) + '" alt="' + esc(foto.titulo) + '"><figcaption>' +
     esc([foto.titulo,foto.descricao].filter(Boolean).join(' — ')) + '</figcaption></figure>';
   }));
   if (aba.closed) return;
   const campos = pares => pares.map(([chave,valor]) => '<dt>' + esc(chave) + '</dt><dd>' + esc(valor) + '</dd>').join('');
   const infracoes = registro.infracoes.map(auto => '<article><h3>' + esc(resumoAuto(auto)) + '</h3><ol>' +
    auto.multas.map(multa => '<li><dl>' + campos(multaCampos(multa)) + '</dl></li>').join('') +
    '</ol><strong>Subtotal do auto: ' + esc(moeda(subtotal(auto))) + '</strong></article>').join('');
   const embargos = registro.embargos.map(auto => '<article><h3>' + esc(resumoAuto(auto)) +
    '</h3><dl>' + campos([['Tipo',auto.tipo_embargo],['Motivo',auto.motivo]]) + '</dl></article>').join('');
   aba.document.open();
   aba.document.write('<!doctype html><html lang="pt-BR"><meta charset="utf-8"><title>Autuação direta — SAJ</title><style>' +
    '@page{size:A4;margin:16mm}body{font:14px Arial,sans-serif;max-width:850px;margin:24px auto;padding:0 16px;color:#18354f}h1{font-size:20px}h2{border-bottom:1px solid #a8bcce;padding-bottom:6px;break-after:avoid}h3{break-after:avoid}dl{display:grid;grid-template-columns:minmax(140px,1fr) 3fr;gap:4px 12px}dt{font-weight:bold}dd{margin:0;white-space:pre-wrap;overflow-wrap:anywhere}li{break-inside:avoid}.galeria{display:grid;grid-template-columns:1fr 1fr;gap:12px}figure{margin:0;break-inside:avoid}img{max-width:100%;max-height:95mm}.assinatura{text-align:center;border-top:1px solid;margin:40px auto 0;max-width:380px;break-inside:avoid}.acoes{display:flex;gap:10px}@media print{body{margin:0;padding:0}.acoes{display:none}}</style><body>' +
    '<div class="acoes"><button id="imprimir">Imprimir / Salvar PDF</button></div><header><h1>Prefeitura Municipal de Santo Antônio de Jesus</h1>' +
    '<p>SEINFRA — Fiscalização de Obras</p></header><h2>Autuação direta</h2><dl>' + campos(identificacao(registro)) + '</dl>' +
    '<h2>Autos de infração e multas</h2>' + infracoes + '<p><strong>Total das multas: ' + esc(moeda(registro.total)) +
    '</strong></p><h2>Autos de embargo</h2>' + embargos + '<h2>Registro fotográfico</h2>' +
    (galeria.length ? '<div class="galeria">' + galeria.join('') + '</div>' : '<p>Sem fotografias anexadas.</p>') +
    fiscais(registro).map(fiscal => '<p class="assinatura">' + esc(fiscal.join(' — Mat. ')) + '</p>').join('') +
    '</body></html>');
   aba.document.close();
   aba.document.getElementById('imprimir').addEventListener('click',() => aba.print());
  } catch (e) {
   if (!aba.closed) aba.document.body.textContent = 'Falha ao abrir autuação: ' + erroTexto(e);
  }
 }

 form.addEventListener('input',atualizarTotal);
 form.addEventListener('submit',salvar);
 el('m10-nova-infracao').addEventListener('click',() => adicionarInfracao().querySelector('input').focus());
 el('m10-novo-embargo').addEventListener('click',() => adicionarEmbargo().querySelector('input').focus());
 el('m10-abrir').addEventListener('click',abrir);
 el('m10-voltar').addEventListener('click',() => { el('menu10-area').hidden = true; el('app-area').hidden = false; });
 return {atualizarSessao,listar,corresponde,abrirDetalhes,carregarFotos,identificacao,fiscais,multaCampos,resumoAuto,subtotal,moeda};
})();
