'use strict';

const autuacoesDiretas = (() => {
 const el = id => document.getElementById(id);
 const form = el('m10-form');
 const camposCadastro = ['equipe_id','nome_autuado','cpf_cnpj','rg','endereco_obra','bairro',
  'ponto_referencia','fiscal_responsavel','detalhes_tecnicos','observacoes','natureza_obra','situacao_obra'];
 const camposAuto = ['numero_auto','data_auto','hora_auto'];
 const camposEmbargo = [...camposAuto,'tipo_embargo','motivo'];
 const camposMulta = ['natureza_infracao','codigo_infracao','artigo','tipo_multa','valor_multa'];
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

 function atualizarTotal(infracoes = el('m10-infracoes'), saida = el('m10-total')) {
  let total = 0;
  for (const auto of infracoes.children) {
   const valor = [...auto.querySelectorAll('[name=valor_multa]')].reduce((soma, campo) => soma + centavos(campo.value), 0);
   auto.querySelector('output').textContent = moeda(valor);
   total += valor;
  }
  saida.textContent = moeda(total);
 }

 function atualizarBotoes(grupo, nome, opcional) {
  [...grupo.children].forEach((bloco, indice) => {
   bloco.querySelector('legend').textContent = nome + ' ' + (indice + 1);
   bloco.querySelector('[data-remover]').hidden = !opcional && grupo.children.length === 1;
  });
 }

 function adicionar(grupo, modelo, nome, opcional = false, atualizar = atualizarTotal) {
  const bloco = el(modelo).content.firstElementChild.cloneNode(true);
  const data = bloco.querySelector('[name=data_auto]');
  if (data) data.value = m2Data();
  bloco.querySelector('[data-remover]').addEventListener('click', () => {
   bloco.remove();
   atualizarBotoes(grupo,nome,opcional);
   atualizar();
  });
  grupo.append(bloco);
  atualizarBotoes(grupo,nome,opcional);
  return bloco;
 }

 function adicionarMulta(auto, atualizar = atualizarTotal) {
  const item = adicionar(auto.querySelector('.m10-itens'), 'm10-modelo-multa', 'Multa', false, atualizar);
  configurarValorMulta(item);
  return item;
 }

 function adicionarInfracao(grupo = el('m10-infracoes'), opcional = false, atualizar = atualizarTotal) {
  const auto = adicionar(grupo, 'm10-modelo-infracao', 'Auto de infração', opcional, atualizar);
  auto.querySelector('[data-multa]').addEventListener('click', () => adicionarMulta(auto,atualizar).querySelector('input').focus());
  adicionarMulta(auto,atualizar);
  atualizar();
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
  if (edicao && edicao.usuario !== usuarioAtual?.id) fecharEdicao();
  if (visita && visita.usuario !== usuarioAtual?.id) fecharRetorno();
  el('m10-abrir').hidden = !podeCadastrar();
  if (usuarioFormulario && usuarioFormulario !== usuarioAtual?.id) {
   el('menu10-area').hidden = true;
   limpar();
  }
 }

 function atualizarFiscalSugerido() {
  form.elements.fiscal_responsavel.placeholder = equipe(el('m10-equipe').value)==='Equipe B'
   ? nomeResumidoEquipeB() : '';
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
   atualizarFiscalSugerido();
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

 function configurarValorMulta(item) {
  const campo = item.querySelector('[name=valor_multa]');
  const saida = item.querySelector('[data-valor-extenso]');
  if (campo.value) campo.value = moedaBR.format(centavos(campo.value) / 100);
  configurarCampoMoeda(campo);
  function atualizar() {
   const valor = centavos(campo.value);
   saida.textContent = valor ? extMoeda(valor / 100) + '.' :
    campo.value.trim() ? 'Informe um valor positivo válido.' : 'Aguardando preenchimento.';
  }
  campo.addEventListener('input',atualizar);
  campo.addEventListener('blur',atualizar);
  atualizar();
 }

 function prepararMulta(item) {
  const multa = valores(item,camposMulta);
  const valor = centavos(multa.valor_multa);
  if (!valor || Object.values(multa).some(v => !v)) {
   throw Error('Preencha os campos da multa e informe um valor positivo com até duas casas decimais.');
  }
  multa.valor_multa = (valor / 100).toFixed(2);
  return multa;
 }

 function prepararCadastro() {
  const dados = valores(form,camposCadastro);
  if (!dados.nome_autuado || !dados.endereco_obra || !dados.equipe_id) {
   throw Error('Informe o nome do autuado, o endereço da obra e a equipe.');
  }
  const pacote = prepararDocumentos(el('m10-fotos-local'),el('m10-infracoes'),el('m10-embargos'),usuarioFormulario,'local');
  Object.assign(dados,pacote.dados);
  const primeira = [...dados.infracoes].sort(porData)[0];
  if (dados.embargos.some(auto => auto.data_auto + auto.hora_auto < primeira.data_auto + primeira.hora_auto)) {
   throw Error('O embargo deve ocorrer a partir do primeiro auto de infração.');
  }
  if (!dados.fiscal_responsavel && equipe(dados.equipe_id)==='Equipe B') {
   dados.fiscal_responsavel = nomeResumidoEquipeB(primeira.data_auto);
  }
  return {dados,fotos:pacote.fotos};
 }

 function prepararDocumentos(local,infracoes,embargos,usuario,tipoLocal) {
  const fotos = [];
  function prepararFotos(bloco,tipo,numero_auto) {
   const descricao = bloco.querySelector('[name=descricao_foto]').value.trim();
   for (const arquivo of bloco.querySelector('[name=fotos]').files) {
    fotos.push({arquivo,tipo,numero_auto,descricao,caminho_storage:
     'autuacoes-diretas/' + usuario + '/' + crypto.randomUUID() + '.webp'});
   }
  }
  function documentos(grupo,tipo,campos) {
   const numeros = new Set();
   return [...grupo.children].map(bloco => {
    const auto = valores(bloco,campos);
    auto.numero_auto = auto.numero_auto.toUpperCase();
    if (Object.values(auto).some(v => !v)) throw Error('Preencha todos os campos obrigatórios dos autos.');
    if (numeros.has(auto.numero_auto)) throw Error('O número ' + auto.numero_auto + ' está repetido.');
    numeros.add(auto.numero_auto);
    prepararFotos(bloco,tipo,auto.numero_auto);
    if (tipo === 'infracao') auto.multas = [...bloco.querySelectorAll('.m10-itens fieldset')].map(prepararMulta);
    return auto;
   });
  }
  prepararFotos(local,tipoLocal,null);
  const dados = {infracoes:documentos(infracoes,'infracao',camposAuto),embargos:documentos(embargos,'embargo',camposEmbargo)};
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

 const selecao = 'id,equipe_id,nome_autuado,cpf_cnpj,rg,endereco_obra,bairro,ponto_referencia,fiscal_responsavel,detalhes_tecnicos,observacoes,natureza_obra,situacao_obra,versao_edicao,criado_em,' +
  'infracoes:autos_infracao_diretos(id,retorno_id,numero_auto,data_auto,hora_auto,multas:itens_multa_direta(id,natureza_infracao,codigo_infracao,artigo,tipo_multa,valor_multa)),' +
  'embargos:autos_embargo_diretos(id,retorno_id,numero_auto,data_auto,hora_auto,tipo_embargo,motivo),' +
  'retornos:retornos_autuacoes_diretas(id,equipe_id,data_retorno,hora_retorno,situacao_encontrada,situacao_obra,observacoes,providencias,numero_interdicao,numero_intimacao,obra_liberada,criado_em,versao)';
 const momentoRetorno = retorno => retorno.data_retorno + retorno.hora_retorno;
 function normalizar(registro) {
  registro.infracoes.sort(porData);
  registro.embargos.sort(porData);
  registro.retornos.sort((a,b) => momentoRetorno(b).localeCompare(momentoRetorno(a)) ||
   b.criado_em.localeCompare(a.criado_em) || b.id.localeCompare(a.id));
  registro.data = registro.infracoes.find(auto => !auto.retorno_id)?.data_auto || registro.criado_em.slice(0,10);
  const liberacao = registro.retornos.find(ret => ret.obra_liberada);
  registro.liberada = Boolean(liberacao && !registro.embargos.some(auto => auto.data_auto + auto.hora_auto > momentoRetorno(liberacao)) &&
   !registro.retornos.some(ret => ret.numero_interdicao && momentoRetorno(ret) > momentoRetorno(liberacao)));
  registro.total = registro.infracoes.reduce((soma,auto) => soma + subtotal(auto),0);
  return registro;
 }
 async function carregar(id) {
  const {data,error} = await cliente.from('autuacoes_diretas').select(selecao).eq('id',id).single();
  if (error) throw error;
  return normalizar(data);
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
   ...registro.infracoes.map(auto => auto.numero_auto),...registro.embargos.map(auto => auto.numero_auto),
   ...registro.retornos.flatMap(ret => [ret.numero_interdicao,ret.numero_intimacao])]
   .filter(Boolean).join(' ')).includes(m3Texto(termo));
 }

 async function consultarFotos(id) {
  const {data,error} = await cliente.from('fotografias_autuacao_direta')
   .select('id,retorno_id,auto_infracao_id,auto_embargo_id,caminho_storage,descricao').eq('autuacao_id',id).order('criado_em').order('id');
  if (error) throw error;
  return data;
 }

 async function carregarFotos(registro) {
  const data = await consultarFotos(registro.id);
  const autos = new Map([...registro.infracoes,...registro.embargos].map(auto => [auto.id,auto.numero_auto]));
  const storage = cliente.storage.from(FOTO_BUCKET);
  return Promise.all(data.map(async foto => {
   const {data:blob,error:erro} = await storage.download(foto.caminho_storage);
   if (erro) throw erro;
   const titulo = foto.auto_infracao_id ? 'Auto de infração ' + autos.get(foto.auto_infracao_id) :
    foto.auto_embargo_id ? 'Auto de embargo ' + autos.get(foto.auto_embargo_id) : foto.retorno_id ? 'Fotografia da vistoria' : 'Local da obra';
   return {blob,titulo,descricao:foto.descricao,retornoId:foto.retorno_id};
  }));
 }

 const identificacao = registro => [
  ['Autuado',registro.nome_autuado],['CPF/CNPJ',registro.cpf_cnpj],['RG',registro.rg],
  ['Endereço da obra',registro.endereco_obra],['Bairro',registro.bairro],['Ponto de referência',registro.ponto_referencia],
  ['Equipe',equipe(registro.equipe_id)],['Fiscal responsável',registro.fiscal_responsavel],
  ['Natureza da obra',registro.natureza_obra],['Situação da obra',registro.situacao_obra],
  ['Detalhes técnicos',registro.detalhes_tecnicos],['Observações',registro.observacoes]
 ].filter(([,valor]) => valor);
 const fiscais = registro => gruposAssinaturasFiscais(equipe(registro.equipe_id),false,registro.data,registro.fiscal_responsavel).flatMap(([,fiscais]) => fiscais);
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
   registro = await carregar(registro.id);
   const fotos = await carregarFotos(registro);
   if (aba.closed) return;
   const galeria = await Promise.all(fotos.map(async foto => {
    const link = await new Promise((resolve,reject) => {
     const leitor = new FileReader();
     leitor.onload = () => resolve(leitor.result);
     leitor.onerror = () => reject(leitor.error);
     leitor.readAsDataURL(foto.blob);
    });
    return {retornoId:foto.retornoId,html:'<figure><img src="' + esc(link) + '" alt="' + esc(foto.titulo) + '"><figcaption>' +
     esc([foto.titulo,foto.descricao].filter(Boolean).join(' — ')) + '</figcaption></figure>'};
   }));
   if (aba.closed) return;
   const campos = pares => pares.map(([chave,valor]) => '<dt>' + esc(chave) + '</dt><dd>' + esc(valor) + '</dd>').join('');
   const infracoes = autos => autos.map(auto => '<article><h3>' + esc(resumoAuto(auto)) + '</h3><ol>' +
    auto.multas.map(multa => '<li><dl>' + campos(multaCampos(multa)) + '</dl></li>').join('') +
    '</ol><strong>Subtotal do auto: ' + esc(moeda(subtotal(auto))) + '</strong></article>').join('');
   const embargos = autos => autos.map(auto => '<article><h3>' + esc(resumoAuto(auto)) +
    '</h3><dl>' + campos([['Tipo',auto.tipo_embargo],['Motivo',auto.motivo]]) + '</dl></article>').join('');
   const galeriaHtml = id => {
    const imagens = galeria.filter(foto => foto.retornoId === id).map(foto => foto.html).join('');
    return imagens ? '<div class="galeria">' + imagens + '</div>' : '';
   };
   const historico = registro.retornos.map(retorno => {
    const infra = infracoes(registro.infracoes.filter(auto => auto.retorno_id === retorno.id));
    const embargo = embargos(registro.embargos.filter(auto => auto.retorno_id === retorno.id));
    return '<article><h3>' + esc(rotuloRetorno(retorno)) + '</h3><dl>' + campos([
     ['Equipe responsável',equipe(retorno.equipe_id)],['Situação encontrada',retorno.situacao_encontrada],
     ['Situação da obra',retorno.situacao_obra],['Observações',retorno.observacoes],['Providências',retorno.providencias],
     ['Auto de interdição',retorno.numero_interdicao],['Intimação demolitória',retorno.numero_intimacao],
     ['Liberação da obra',retorno.obra_liberada ? 'Registrada' : '']
    ].filter(([,valor]) => valor)) + '</dl>' +
     (infra ? '<h4>Autos de infração</h4>' + infra : '') + (embargo ? '<h4>Autos de embargo</h4>' + embargo : '') +
     galeriaHtml(retorno.id) + '</article>';
   }).join('');
   aba.document.open();
   aba.document.write('<!doctype html><html lang="pt-BR"><meta charset="utf-8"><title>Autuação direta — SAJ</title><style>' +
    '@page{size:A4;margin:16mm}body{font:14px Arial,sans-serif;max-width:850px;margin:24px auto;padding:0 16px;color:#18354f}h1{font-size:20px}h2{border-bottom:1px solid #a8bcce;padding-bottom:6px;break-after:avoid}h3{break-after:avoid}dl{display:grid;grid-template-columns:minmax(140px,1fr) 3fr;gap:4px 12px}dt{font-weight:bold}dd{margin:0;white-space:pre-wrap;overflow-wrap:anywhere}li{break-inside:avoid}.galeria{display:grid;grid-template-columns:1fr 1fr;gap:12px}figure{margin:0;break-inside:avoid}img{max-width:100%;max-height:95mm}.assinatura{text-align:center;border-top:1px solid;margin:40px auto 0;max-width:380px;break-inside:avoid}.acoes{display:flex;gap:10px}@media print{body{margin:0;padding:0}.acoes{display:none}}</style><body>' +
    '<div class="acoes"><button id="imprimir">Imprimir / Salvar PDF</button></div><header><h1>Prefeitura Municipal de Santo Antônio de Jesus</h1>' +
    '<p>SEINFRA — Fiscalização de Obras</p></header><h2>Autuação direta</h2><dl>' + campos(identificacao(registro)) + '</dl>' +
    '<h2>Autos de infração e multas</h2>' + infracoes(registro.infracoes.filter(auto => !auto.retorno_id)) + '<p><strong>Total das multas: ' + esc(moeda(registro.total)) +
    '</strong></p><h2>Autos de embargo</h2>' + embargos(registro.embargos.filter(auto => !auto.retorno_id)) +
    '<h2>Registro fotográfico da autuação</h2>' + (galeriaHtml(null) || '<p>Sem fotografias anexadas.</p>') +
    '<h2>Histórico de retornos</h2>' + (historico || '<p>Nenhuma vistoria de retorno registrada.</p>') +
    fiscais(registro).map(fiscal => '<div class="assinatura">' + assinaturaFiscalHtml(fiscal,esc) + '</div>').join('') +
    '</body></html>');
   aba.document.close();
   aba.document.getElementById('imprimir').addEventListener('click',() => aba.print());
  } catch (e) {
   if (!aba.closed) aba.document.body.textContent = 'Falha ao abrir autuação: ' + erroTexto(e);
  }
 }

 const dialogo = el('m10-edicao');
 const mensagemEdicao = el('m10-edicao-carregando');
 const podeEditar = registro => podeCadastrar() &&
  (perfilAtual.perfil === 'administrador' || String(registro.equipe_id) === String(perfilAtual.equipe_id));
 let edicao;

 function fecharEdicao() {
  if (!edicao) return;
  for (const url of edicao.urls) URL.revokeObjectURL(url);
  edicao.formulario?.remove();
  edicao = null;
  dialogo.close();
 }

 function preencher(bloco,registro,campos) {
  for (const nome of campos) bloco.querySelector('[name='+nome+']').value = registro[nome] ?? '';
 }

 function blocoEdicao(modelo,titulo) {
  const bloco = el('m10-modelo-'+modelo).content.firstElementChild.cloneNode(true);
  bloco.querySelector('legend').textContent = titulo;
  bloco.querySelector('[data-remover]').remove();
  return bloco;
 }

 function exibirFotosEdicao(bloco,fotos,estado) {
  for (const [indice,foto] of fotos.entries()) {
   const painel = document.createElement('div');
   painel.className = 'm10-foto-existente';
   const img = document.createElement('img');
   img.alt = foto.descricao || 'Fotografia '+(indice+1);
   img.hidden = true;
   const rotulo = document.createElement('label');
   rotulo.textContent = 'Substituir fotografia '+(indice+1)+(foto.descricao ? ' — '+foto.descricao : '');
   const arquivo = document.createElement('input');
   arquivo.type = 'file';
   arquivo.accept = 'image/*';
   arquivo.name = 'substituicao';
   arquivo.dataset.foto = foto.id;
   rotulo.append(arquivo);
   painel.append(img,rotulo);
   bloco.append(painel);
   cliente.storage.from(FOTO_BUCKET).download(foto.caminho_storage).then(({data,error}) => {
    if (edicao !== estado) return;
    if (error || !data) {
     const aviso = document.createElement('p');
     aviso.textContent = 'Prévia indisponível.';
     painel.append(aviso);
     return;
    }
    img.src = URL.createObjectURL(data);
    estado.urls.push(img.src);
    img.hidden = false;
   }).catch(() => {});
  }
 }

 function montarEdicao(estado,registro,fotos) {
  const formulario = form.cloneNode(true);
  estado.formulario = formulario;
  for (const campo of formulario.querySelectorAll('[id]')) campo.id = campo.id.replace('m10-','m10-ed-');
  formulario.id = 'm10-ed-form';
  formulario.reset();
  for (const id of ['m10-ed-nova-infracao','m10-ed-novo-embargo']) formulario.querySelector('#'+id).remove();
  dialogo.append(formulario);
  const campos = el('m10-ed-campos');
  campos.disabled = false;
  const equipes = el('m10-ed-equipe');
  equipes.replaceChildren(...equipesAtuais.filter(eq => podeEditar({equipe_id:eq.id}))
   .map(eq => new Option(eq.nome,String(eq.id))));
  if (![...equipes.options].some(opcao => opcao.value === String(registro.equipe_id))) {
   equipes.add(new Option(equipe(registro.equipe_id),String(registro.equipe_id)));
  }
  preencher(formulario,registro,camposCadastro);
  const infracoes = el('m10-ed-infracoes');
  const embargos = el('m10-ed-embargos');
  infracoes.replaceChildren();
  embargos.replaceChildren();
  exibirFotosEdicao(el('m10-ed-fotos-local'),fotos.filter(f => !f.retorno_id && !f.auto_infracao_id && !f.auto_embargo_id),estado);
  const retornosEditaveis = new Set(registro.retornos.filter(podeEditar).map(ret => ret.id));
  const autoEditavel = auto => !auto.retorno_id || retornosEditaveis.has(auto.retorno_id);
  registro.infracoes.filter(autoEditavel).forEach((auto,i) => {
   const bloco = blocoEdicao('infracao','Auto de infração '+(i+1));
   bloco.dataset.id = auto.id;
   bloco.querySelector('[data-multa]').remove();
   preencher(bloco,auto,camposAuto);
   const itens = bloco.querySelector('.m10-itens');
   auto.multas.forEach((multa,j) => {
    const item = blocoEdicao('multa','Multa '+(j+1));
    item.dataset.id = multa.id;
    preencher(item,multa,camposMulta);
    configurarValorMulta(item);
    itens.append(item);
   });
   exibirFotosEdicao(bloco,fotos.filter(f => f.auto_infracao_id === auto.id),estado);
   infracoes.append(bloco);
  });
  registro.embargos.filter(autoEditavel).forEach((auto,i) => {
   const bloco = blocoEdicao('embargo','Auto de embargo '+(i+1));
   bloco.dataset.id = auto.id;
   preencher(bloco,auto,camposEmbargo);
   exibirFotosEdicao(bloco,fotos.filter(f => f.auto_embargo_id === auto.id),estado);
   embargos.append(bloco);
  });
  const total = () => atualizarTotal(infracoes,el('m10-ed-total'));
  total();
  const salvar = el('m10-ed-salvar');
  salvar.textContent = 'Salvar alterações';
  salvar.disabled = false;
  const cancelar = document.createElement('button');
  cancelar.type = 'button';
  cancelar.className = 'secondary';
  cancelar.textContent = 'Cancelar';
  cancelar.addEventListener('click',fecharEdicao);
  salvar.after(cancelar);
  status('m10-ed-status','');
  formulario.addEventListener('input',total);
  formulario.addEventListener('submit',evento => salvarEdicao(evento,estado,registro,cancelar));
  formulario.querySelector('[name=nome_autuado]').focus();
 }

 async function abrirEdicao(resumo,aoSalvar) {
  if (edicao || !podeEditar(resumo)) return;
  const estado = {usuario:usuarioAtual.id,urls:[],aoSalvar};
  edicao = estado;
  mensagemEdicao.textContent = 'Carregando dados da autuação…';
  dialogo.showModal();
  try {
   const registro = await carregar(resumo.id);
   if (edicao !== estado) return;
   if (!podeEditar(registro)) throw Error('Apenas o administrador ou a equipe responsável pode editar esta autuação.');
   const fotos = await consultarFotos(registro.id);
   if (edicao !== estado) return;
   montarEdicao(estado,registro,fotos);
   mensagemEdicao.textContent = '';
  } catch (e) {
   if (edicao !== estado) return;
   fecharEdicao();
   status('m3-status','Falha ao abrir a edição: '+erroTexto(e),true);
  }
 }

 function prepararEdicao(estado) {
  const dados = valores(estado.formulario,camposCadastro);
  if (!dados.nome_autuado || !dados.endereco_obra || !dados.equipe_id) {
   throw Error('Informe o nome do autuado, o endereço da obra e a equipe.');
  }
  const fotos = [];
  function anexar(bloco,vinculo) {
   function incluir(arquivo,dadosFoto) {
    fotos.push({arquivo,...dadosFoto,caminho_storage:
     'autuacoes-diretas/'+estado.usuario+'/'+crypto.randomUUID()+'.webp'});
   }
   const descricao = bloco.querySelector('[name=descricao_foto]').value.trim();
   for (const arquivo of bloco.querySelector('[name=fotos]').files) incluir(arquivo,{...vinculo,descricao});
   for (const campo of bloco.querySelectorAll('[name=substituicao]')) {
    if (campo.files[0]) incluir(campo.files[0],{id:campo.dataset.foto});
   }
  }
  function documentos(grupo,campos,vinculo) {
   const vistos = new Set();
   return [...el(grupo).children].map(bloco => {
    const auto = valores(bloco,campos);
    if (Object.values(auto).some(v => !v)) throw Error('Preencha os campos obrigatórios dos autos.');
    if (vistos.has(auto.numero_auto)) throw Error('O número '+auto.numero_auto+' está repetido.');
    vistos.add(auto.numero_auto);
    auto.id = bloco.dataset.id;
    anexar(bloco,{[vinculo]:auto.id});
    return auto;
   });
  }
  anexar(el('m10-ed-fotos-local'),{});
  dados.infracoes = documentos('m10-ed-infracoes',camposAuto,'auto_infracao_id');
  dados.embargos = documentos('m10-ed-embargos',camposEmbargo,'auto_embargo_id');
  dados.infracoes.forEach((auto,i) => {
   auto.multas = [...el('m10-ed-infracoes').children[i].querySelector('.m10-itens').children]
    .map(item => ({id:item.dataset.id,...prepararMulta(item)}));
  });
  dados.fotos = fotos.map(({arquivo,...foto}) => foto);
  return {dados,fotos,operacao:crypto.randomUUID()};
 }

 async function salvarEdicao(evento,estado,registro,cancelar) {
  evento.preventDefault();
  if (estado.salvando || edicao !== estado || !podeEditar(registro)) return;
  estado.salvando = true;
  const salvar = el('m10-ed-salvar');
  const campos = el('m10-ed-campos');
  const storage = cliente.storage.from(FOTO_BUCKET);
  salvar.disabled = cancelar.disabled = campos.disabled = true;
  let envio;
  try {
   envio = estado.pendente || prepararEdicao(estado);
   for (const foto of envio.fotos) {
    if (foto.enviada) continue;
    status('m10-ed-status','Enviando fotografias…');
    const imagem = await comprimirFoto(foto.arquivo);
    if (edicao !== estado) return;
    foto.tentada = true;
    const {error} = await storage.upload(foto.caminho_storage,imagem,{contentType:'image/webp',upsert:false});
    if (error) throw error;
    foto.enviada = true;
   }
   if (edicao !== estado) return;
   status('m10-ed-status','Salvando alterações…');
   estado.pendente = envio;
   const {data,error} = await cliente.rpc('saj_editar_autuacao_direta',{
    p_id:registro.id,p_versao:registro.versao_edicao,p_operacao:envio.operacao,p_dados:envio.dados
   });
   if (error) {
    if (/^(22|23|40001|42501|P0002)/.test(error.code || '')) estado.pendente = null;
    throw error;
   }
   if (data !== registro.id) throw Error('O servidor ainda não confirmou a edição.');
   if (edicao !== estado) return;
   fecharEdicao();
   await estado.aoSalvar();
  } catch (e) {
   if (edicao !== estado) return;
   if (!estado.pendente) {
    const caminhos = envio?.fotos.filter(f => f.tentada).map(f => f.caminho_storage) || [];
    if (caminhos.length) await storage.remove(caminhos).catch(() => {});
   }
   if (edicao !== estado) return;
   const detalhe = e.code === '23505' ? 'Já existe um auto com esse número.' : erroTexto(e);
   status('m10-ed-status',estado.pendente ?
    'O servidor ainda não confirmou a edição. Clique em Tentar novamente para verificar o mesmo envio.' : detalhe,true);
  } finally {
   estado.salvando = false;
   if (edicao === estado) {
    salvar.disabled = cancelar.disabled = false;
    campos.disabled = Boolean(estado.pendente);
    salvar.textContent = estado.pendente ? 'Tentar novamente' : 'Salvar alterações';
   }
  }
 }

 const rotuloRetorno = retorno => m2Format(retorno.data_retorno) + ' às ' + retorno.hora_retorno.slice(0,5);
 const dialogoRetorno = el('m10-retorno');
 const formularioRetorno = el('m10-retorno-form');
 const historicoRetorno = el('m10-retorno-historico');
 const infracoesRetorno = el('m10-retorno-infracoes');
 const embargosRetorno = el('m10-retorno-embargos');
 const camposRetorno = ['data_retorno','hora_retorno','equipe_id','situacao_encontrada','situacao_obra',
  'observacoes','providencias','numero_interdicao','numero_intimacao'];
 const totalRetorno = () => atualizarTotal(infracoesRetorno,el('m10-retorno-total'));
 let visita;

 function fecharRetorno() {
  visita = null;
  formularioRetorno.reset();
  dialogoRetorno.close();
 }

 function preencherRetorno() {
  const {registro} = visita;
  const anterior = registro.retornos.find(ret => ret.id === historicoRetorno.value);
  visita.anterior = anterior;
  visita.id = anterior?.id || crypto.randomUUID();
  formularioRetorno.reset();
  infracoesRetorno.replaceChildren();
  embargosRetorno.replaceChildren();
  const equipes = formularioRetorno.elements.equipe_id;
  const idEquipe = String(anterior?.equipe_id ?? registro.equipe_id);
  const permitidas = equipesAtuais.filter(eq => podeEditar({equipe_id:eq.id}));
  equipes.replaceChildren(...permitidas.map(eq => new Option(eq.nome,String(eq.id))));
  if (![...equipes.options].some(opcao => opcao.value === idEquipe)) {
   equipes.add(new Option(equipe(idEquipe),idEquipe));
  }
  preencher(formularioRetorno,anterior || {
   data_retorno:m2Data(),hora_retorno:new Date().toLocaleTimeString('pt-BR',{timeZone:'America/Bahia',hour:'2-digit',minute:'2-digit'}),
   equipe_id:idEquipe
  },camposRetorno);
  formularioRetorno.elements.obra_liberada.checked = Boolean(anterior?.obra_liberada);
  el('m10-retorno-titulo').textContent = anterior ? 'Editar retorno' : 'Registrar retorno';
  el('m10-retorno-salvar').textContent = anterior ? 'Salvar alterações' : 'Salvar retorno';
  el('m10-retorno-salvar').disabled = false;
  el('m10-retorno-campos').disabled = false;
  totalRetorno();
  status('m10-retorno-status','');
 }

 async function abrirRetorno(resumo,aoSalvar) {
  if (visita || !podeEditar(resumo)) return;
  const estado = {usuario:usuarioAtual.id,aoSalvar};
  visita = estado;
  try {
   const registro = await carregar(resumo.id);
   if (visita !== estado) return;
   if (!podeEditar(registro)) throw Error('Apenas o administrador ou a equipe responsável pode registrar retorno.');
   estado.registro = registro;
   el('m10-retorno-autuacao').textContent = [registro.nome_autuado,registro.endereco_obra].filter(Boolean).join(' — ');
   historicoRetorno.replaceChildren(new Option('Nova vistoria',''),...registro.retornos
    .filter(ret => podeEditar({equipe_id:ret.equipe_id}))
    .map(ret => new Option(rotuloRetorno(ret) + ' · ' + equipe(ret.equipe_id),ret.id)));
   historicoRetorno.disabled = false;
   el('m10-retorno-fechar').disabled = false;
   preencherRetorno();
   dialogoRetorno.showModal();
  } catch (e) {
   if (visita !== estado) return;
   fecharRetorno();
   status('m3-status','Falha ao abrir retorno: '+erroTexto(e),true);
  }
 }

 async function salvarRetorno(evento) {
  evento.preventDefault();
  const estado = visita;
  if (!estado?.registro || estado.salvando || estado.usuario !== usuarioAtual?.id || !podeEditar(estado.registro)) return;
  estado.salvando = true;
  const campos = el('m10-retorno-campos');
  const botao = el('m10-retorno-salvar');
  const fechar = el('m10-retorno-fechar');
  campos.disabled = botao.disabled = fechar.disabled = historicoRetorno.disabled = true;
  const storage = cliente.storage.from(FOTO_BUCKET);
  const tentadas = [];
  let salvo = false;
  try {
   if (!estado.pendente) {
    const {dados,fotos} = prepararDocumentos(formularioRetorno,infracoesRetorno,embargosRetorno,estado.usuario,'vistoria');
    Object.assign(dados,valores(formularioRetorno,camposRetorno),{obra_liberada:formularioRetorno.elements.obra_liberada.checked});
    for (const foto of fotos) {
     status('m10-retorno-status','Enviando fotografias da vistoria…');
     const imagem = await comprimirFoto(foto.arquivo);
     if (visita !== estado) return;
     tentadas.push(foto.caminho_storage);
     const {error} = await storage.upload(foto.caminho_storage,imagem,{contentType:'image/webp',upsert:false});
     if (error) throw error;
    }
    if (visita !== estado) return;
    estado.pendente = {args:{
     p_autuacao:estado.registro.id,p_retorno:estado.id,p_versao:estado.anterior?.versao ?? null,
     p_operacao:crypto.randomUUID(),p_dados:dados
    },caminhos:tentadas};
   }
   status('m10-retorno-status','Salvando a vistoria e os documentos…');
   const {data,error} = await cliente.rpc('saj_salvar_retorno_direto',estado.pendente.args);
   if (error) {
    if (/^(22|23|40|42501|P0002)/.test(error.code || '')) {
     tentadas.splice(0,tentadas.length,...estado.pendente.caminhos);
     estado.pendente = null;
    }
    throw error;
   }
   if (data !== estado.id) throw Error('O servidor ainda não confirmou a vistoria.');
   salvo = true;
  } catch (e) {
   if (visita !== estado) return;
   if (!estado.pendente && tentadas.length) await storage.remove(tentadas).catch(() => {});
   if (visita !== estado) return;
   const mensagem = e.code === '23505' ? 'Já existe um auto com esse número.' : erroTexto(e);
   status('m10-retorno-status', estado.pendente
    ? 'O servidor ainda não confirmou a vistoria. Clique em Tentar novamente para verificar o mesmo envio.'
    : mensagem,true);
  } finally {
   estado.salvando = false;
   if (visita === estado) {
    campos.disabled = fechar.disabled = historicoRetorno.disabled = Boolean(estado.pendente);
    botao.disabled = false;
    botao.textContent = estado.pendente && !salvo ? 'Tentar novamente' : estado.anterior ? 'Salvar alterações' : 'Salvar retorno';
   }
  }
  if (salvo && visita === estado) {
   fecharRetorno();
   await estado.aoSalvar();
  }
 }

 el('m10-retorno-nova-infracao').addEventListener('click',() =>
  adicionarInfracao(infracoesRetorno,true,totalRetorno).querySelector('input').focus());
 el('m10-retorno-novo-embargo').addEventListener('click',() =>
  adicionar(embargosRetorno,'m10-modelo-embargo','Auto de embargo',true,totalRetorno).querySelector('input').focus());
 historicoRetorno.addEventListener('change',preencherRetorno);
 formularioRetorno.addEventListener('input',totalRetorno);
 formularioRetorno.addEventListener('submit',salvarRetorno);
 el('m10-retorno-fechar').addEventListener('click',fecharRetorno);
 dialogoRetorno.addEventListener('cancel',evento => {
  evento.preventDefault();
  if (!visita?.salvando && !visita?.pendente) fecharRetorno();
 });

 dialogo.addEventListener('cancel',evento => {
  evento.preventDefault();
  if (!edicao?.salvando) fecharEdicao();
 });

 form.addEventListener('input',() => atualizarTotal());
 el('m10-equipe').addEventListener('change',atualizarFiscalSugerido);
 form.addEventListener('submit',salvar);
 el('m10-nova-infracao').addEventListener('click',() => adicionarInfracao().querySelector('input').focus());
 el('m10-novo-embargo').addEventListener('click',() => adicionarEmbargo().querySelector('input').focus());
 el('m10-abrir').addEventListener('click',abrir);
 el('m10-voltar').addEventListener('click',() => { el('menu10-area').hidden = true; el('app-area').hidden = false; });
 return {atualizarSessao,listar,carregar,podeEditar,abrirEdicao,abrirRetorno,corresponde,abrirDetalhes,carregarFotos,identificacao,fiscais,multaCampos,resumoAuto,subtotal,moeda};
})();
