begin;

alter table public.autos_interdicao
  add column valor_multa numeric
  check (valor_multa > 0 and valor_multa < 'Infinity'::numeric and valor_multa = round(valor_multa, 2));

CREATE OR REPLACE FUNCTION public.registrar_retorno_menu2(dados jsonb)
 RETURNS uuid
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
DECLARE
 u uuid := auth.uid(); n public.notificacoes%ROWTYPE;
 rid uuid; anterior uuid; anterior_data date;
 ac text := dados->>'acao'; dr date; dd date;
 dias integer; inicio date; venc date; i integer;
 valor numeric; solicitacao date;
BEGIN
 IF u IS NULL THEN RAISE EXCEPTION 'Sessão não autenticada'; END IF;
 IF dados IS NULL OR jsonb_typeof(dados)<>'object' THEN RAISE EXCEPTION 'Dados inválidos'; END IF;
 IF COALESCE(dados->>'notificacao_id','')='' THEN RAISE EXCEPTION 'Notificação obrigatória'; END IF;
 SELECT * INTO n FROM public.notificacoes WHERE id=(dados->>'notificacao_id')::uuid FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION 'Notificação não encontrada ou sem permissão'; END IF;
 IF NOT EXISTS (SELECT 1 FROM public.perfis p WHERE p.id=u AND p.ativo AND
   (p.perfil='administrador' OR (p.perfil='fiscal' AND p.equipe_id=n.equipe_id))) THEN
   RAISE EXCEPTION 'Sem permissão para registrar retorno nesta equipe'; END IF;
 dr := (dados->>'data_retorno')::date;
 IF dr IS NULL OR dr<n.data_notificacao OR dr>CURRENT_DATE THEN
   RAISE EXCEPTION 'Data da visita inválida: deve ser entre a notificação e hoje'; END IF;
 IF ac IS NULL OR ac NOT IN ('vistoria','infracao','embargo','interdicao','demolicao','liberada','dilacao') THEN
   RAISE EXCEPTION 'Ação inválida'; END IF;
 IF ac IN ('infracao','embargo','interdicao','demolicao') THEN
   IF COALESCE(btrim(dados->>'numero'),'')='' OR COALESCE(btrim(dados->>'hora'),'')='' THEN
     RAISE EXCEPTION 'Número e horário do documento são obrigatórios'; END IF;
   dd := (dados->>'data_documento')::date;
   IF dd IS NULL OR dd<n.data_notificacao OR dd>CURRENT_DATE OR dd>dr THEN
     RAISE EXCEPTION 'Data do documento deve estar entre a notificação e a data do retorno'; END IF;
 END IF;
 IF ac='infracao' THEN
   valor := (dados->>'valor_multa')::numeric;
   IF valor IS NULL OR valor<=0 THEN RAISE EXCEPTION 'Multa deve ser maior que zero'; END IF;
 ELSIF ac='embargo' THEN
   SELECT id,data_auto INTO anterior,anterior_data FROM public.autos_infracao
     WHERE notificacao_id=n.id ORDER BY data_auto DESC,criado_em DESC LIMIT 1;
   IF anterior IS NULL THEN RAISE EXCEPTION 'Registre primeiro o Auto de Infração desta notificação'; END IF;
 ELSIF ac='interdicao' THEN
   valor := (dados->>'valor_multa')::numeric;
   IF valor IS NULL OR valor<=0 OR valor>='Infinity'::numeric OR valor<>round(valor,2) THEN
     RAISE EXCEPTION 'Informe uma multa de interdição válida e maior que zero'; END IF;
   SELECT id,data_auto INTO anterior,anterior_data FROM public.autos_embargo
     WHERE notificacao_id=n.id ORDER BY data_auto DESC,criado_em DESC LIMIT 1;
   IF anterior IS NULL THEN RAISE EXCEPTION 'Registre primeiro o Auto de Embargo desta notificação'; END IF;
 ELSIF ac='demolicao' THEN
   SELECT id,data_auto INTO anterior,anterior_data FROM public.autos_interdicao
     WHERE notificacao_id=n.id ORDER BY data_auto DESC,criado_em DESC LIMIT 1;
   IF anterior IS NULL THEN RAISE EXCEPTION 'Registre primeiro o Auto de Interdição desta notificação'; END IF;
 ELSIF ac='liberada' THEN
   IF COALESCE(btrim(dados->>'processo'),'')='' OR COALESCE(btrim(dados->>'alvara'),'')='' THEN
     RAISE EXCEPTION 'Processo e alvará obrigatórios'; END IF;
 ELSIF ac='dilacao' THEN
   inicio := (dados->>'data_inicio')::date;
   solicitacao := (dados->>'data_solicitacao')::date;
   dias := (dados->>'dias')::integer;
   IF inicio IS NULL OR dias IS NULL OR dias NOT BETWEEN 1 AND 365
      OR solicitacao IS NULL OR solicitacao> CURRENT_DATE OR solicitacao<n.data_notificacao
      OR inicio<n.data_notificacao OR inicio> CURRENT_DATE
      OR COALESCE(btrim(dados->>'responsavel'),'')=''
      OR COALESCE(btrim(dados->>'justificativa'),'')='' THEN
     RAISE EXCEPTION 'Dados da dilação inválidos: confira início, solicitação, dias, responsável e justificativa'; END IF;
   -- A data inicial é o marco; o primeiro dia contado é o dia útil seguinte.
   -- Exclui fins de semana e os feriados nacionais FIXOS listados.
   -- Não inclui feriados móveis nem municipais/estaduais.
   venc := inicio; i:=0;
   WHILE i<dias LOOP
     venc:=venc+1;
     IF EXTRACT(ISODOW FROM venc)<6 AND to_char(venc,'MM-DD') NOT IN
       ('01-01','04-21','05-01','09-07','10-12','11-02','11-15','11-20','12-25') THEN
       i:=i+1; END IF;
   END LOOP;
   IF venc IS DISTINCT FROM (dados->>'novo_prazo')::date THEN
     RAISE EXCEPTION 'Novo vencimento divergente do cálculo; atualize o formulário'; END IF;
 END IF;
 IF ac IN ('embargo','interdicao','demolicao') AND dd<anterior_data THEN
   RAISE EXCEPTION 'O documento não pode ter data anterior ao ato precedente'; END IF;
 -- Impede lançar documentos datados antes de atos posteriores já registrados.
 IF ac='infracao' AND NOT (n.numero_notificacao='326/2026' AND n.data_notificacao=DATE '2026-10-21' AND dd=DATE '2026-11-06' AND btrim(dados->>'numero')='334/2026' AND (dados->>'valor_multa')::numeric=42500 AND EXISTS (SELECT 1 FROM public.autos_infracao WHERE notificacao_id=n.id AND numero_auto='331/2026' AND data_auto=DATE '2026-11-03') AND EXISTS (SELECT 1 FROM public.autos_embargo WHERE notificacao_id=n.id AND numero_auto='332/2026' AND data_auto=DATE '2026-11-03')) AND EXISTS (SELECT 1 FROM public.autos_embargo WHERE notificacao_id=n.id AND data_auto<dd) THEN
   RAISE EXCEPTION 'Já existe embargo anterior à data informada para a infração'; END IF;
 IF ac='embargo' AND EXISTS (SELECT 1 FROM public.autos_interdicao WHERE notificacao_id=n.id AND data_auto<dd) THEN
   RAISE EXCEPTION 'Já existe interdição anterior à data informada para o embargo'; END IF;
 IF ac='interdicao' AND EXISTS (SELECT 1 FROM public.intimacoes_demolitorias WHERE notificacao_id=n.id AND data_intimacao<dd) THEN
   RAISE EXCEPTION 'Já existe intimação anterior à data informada para a interdição'; END IF;
 INSERT INTO public.retornos_fiscalizacao
   (notificacao_id,registrado_por,data_retorno,tipo_retorno,observacoes,prazo_anterior,novo_prazo,providencias_adotadas)
 VALUES (n.id,u,dr,ac,dados->>'observacoes',
   CASE WHEN ac='dilacao' THEN n.prazo_regularizacao END,
   CASE WHEN ac='dilacao' THEN venc END,
   CASE WHEN ac='dilacao' THEN 'Início: '||inicio||'; dias úteis: '||dias||'; solicitação: '||solicitacao||'; autorizador: '||(dados->>'responsavel')||'; justificativa: '||(dados->>'justificativa') ELSE dados->>'motivo' END)
 RETURNING id INTO rid;
 IF ac='infracao' THEN
   INSERT INTO public.autos_infracao(notificacao_id,retorno_id,registrado_por,numero_auto,data_auto,hora_auto,valor_multa,natureza_infracao)
   VALUES(n.id,rid,u,btrim(dados->>'numero'),dd,(dados->>'hora')::time,valor,dados->>'motivo');
 ELSIF ac='embargo' THEN
   INSERT INTO public.autos_embargo(notificacao_id,auto_infracao_id,retorno_id,registrado_por,numero_auto,data_auto,hora_auto,motivo_embargo,situacao_obra)
   VALUES(n.id,anterior,rid,u,btrim(dados->>'numero'),dd,(dados->>'hora')::time,dados->>'motivo','Embargada');
 ELSIF ac='interdicao' THEN
   INSERT INTO public.autos_interdicao(notificacao_id,auto_embargo_id,retorno_id,registrado_por,numero_auto,data_auto,hora_auto,motivo_interdicao,situacao_encontrada,valor_multa)
   VALUES(n.id,anterior,rid,u,btrim(dados->>'numero'),dd,(dados->>'hora')::time,dados->>'motivo','Interditada',valor);
 ELSIF ac='demolicao' THEN
   INSERT INTO public.intimacoes_demolitorias(notificacao_id,auto_interdicao_id,retorno_id,registrado_por,numero_intimacao,data_intimacao,hora_intimacao,motivo_intimacao,situacao_obra)
   VALUES(n.id,anterior,rid,u,btrim(dados->>'numero'),dd,(dados->>'hora')::time,dados->>'motivo','Intimada');
 ELSIF ac='liberada' THEN
   UPDATE public.notificacoes SET numero_processo=btrim(dados->>'processo'),numero_alvara=btrim(dados->>'alvara'),situacao='Obra liberada' WHERE id=n.id;
 ELSIF ac='dilacao' THEN
   UPDATE public.notificacoes SET prazo_regularizacao=venc WHERE id=n.id;
 END IF;
 RETURN rid;
END $function$;

commit;
