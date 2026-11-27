(function(root,factory){if(typeof module==='object')module.exports=factory();else root.Recovery=factory()})(typeof globalThis!=='undefined'?globalThis:this,function(){
'use strict';
const schemas={clientes:['cliente_id','ativo','mensalidade'],faturas:['fatura_id','cliente_id','competencia','valor','status','vencimento'],pagamentos:['pagamento_id','fatura_id','valor','status']};
function parseCSV(s,type){
 if(typeof s!=='string'||s.length>5000000)throw Error('Arquivo acima de 5 MB ou invalido.');
 s=s.replace(/^\uFEFF/,'');const head=s.split(/\r?\n/)[0];const sep=head.includes(';')?';':',';
 let rows=[],r=[],f='',q=false;
 for(let i=0;i<s.length;i++){let c=s[i];if(c==='"'){if(q&&s[i+1]==='"'){f+='"';i++}else if(q||!f)q=!q;else throw Error('Aspas invalidas');}else if(!q&&c===sep){r.push(f.trim());f=''}else if(!q&&(c==='\n'||c==='\r')){if(c==='\r'&&s[i+1]==='\n')i++;r.push(f.trim());if(r.some(Boolean))rows.push(r);r=[];f=''}else f+=c}
 if(q)throw Error('Aspas nao encerradas');r.push(f.trim());if(r.some(Boolean))rows.push(r);
 const h=rows.shift()||[];if(h.length!==new Set(h).size||!schemas[type].every(x=>h.includes(x)))throw Error('Colunas obrigatorias: '+schemas[type].join(', '));if(rows.length>50000)throw Error('Limite: 50 mil linhas.');
 return rows.map((a,i)=>{if(a.length!==h.length)throw Error('Linha '+(i+2)+' com colunas incorretas');return Object.fromEntries(h.map((k,j)=>[k,a[j]]))});
}
function cents(s){s=String(s).trim();if(/^\d{1,3}(\.\d{3})+,\d{1,2}$/.test(s))s=s.replace(/\./g,'').replace(',','.');else s=s.replace(',','.');if(!/^\d{1,10}(\.\d{1,2})?$/.test(s))throw Error('Valor monetario invalido: '+s);let a=s.split('.');const n=Number(a[0])*100+Number((a[1]||'').padEnd(2,'0'));if(n>1000000000)throw Error('Valor acima do limite de R$ 10 milhoes');return n}
function key(s){s=String(s||'').trim();if(!s||s.length>128)throw Error('Identificador vazio ou longo');return s}
function date(s){if(!/^\d{4}-\d{2}-\d{2}$/.test(s)||!Number.isFinite(Date.parse(s))||new Date(s).toISOString().slice(0,10)!==s)throw Error('Data invalida: '+s);return s}
function index(rows,id){const m=new Map();for(const r of rows){const k=key(r[id]);if(m.has(k))throw Error('ID duplicado: '+k);m.set(k,r)}return m}
function audit({clientes,faturas,pagamentos,competencia,referencia,coverage=false}){
 if(!/^\d{4}-(0[1-9]|1[0-2])$/.test(competencia))throw Error('Competencia invalida');date(referencia);if(coverage!==true)throw Error('Confirme a cobertura integral e a data de corte dos arquivos.');if(competencia>referencia.slice(0,7))throw Error('Competencia futura em relacao a data de corte.');
 const C=index(clientes,'cliente_id'),F=index(faturas,'fatura_id');index(pagamentos,'pagamento_id');let received=new Map(),billed=new Set(),findings=[];
 const add=(kind,id,amount,evidence)=>findings.push({kind,id,amount,evidence});
 for(const [id,c] of C){if(!['sim','nao'].includes(c.ativo))throw Error('ativo deve ser sim ou nao: '+id);cents(c.mensalidade);if(c.inicio_cobranca)date(c.inicio_cobranca);if(c.dispensa_cobranca&&!['sim','nao'].includes(c.dispensa_cobranca))throw Error('dispensa_cobranca deve ser sim ou nao: '+id)}
 for(const p of pagamentos){const bruto=cents(p.valor),estorno=p.valor_estornado?cents(p.valor_estornado):0;if(estorno>bruto)throw Error('Estorno superior ao pagamento: '+p.pagamento_id);const v=bruto-estorno;if(!['confirmado','pendente','estornado'].includes(p.status))throw Error('Status de pagamento invalido');if(p.data_pagamento){date(p.data_pagamento);if(p.data_pagamento>referencia){add('Pagamento posterior ao corte',p.pagamento_id,0,'Registro fora do corte: revisar exportacao.');continue}}if(p.status!=='confirmado')continue;const id=key(p.fatura_id);if(!F.has(id)){add('Pagamento sem fatura',p.pagamento_id,v,'Pagamento confirmado sem fatura correspondente; revisar, nao cobrar.');continue}received.set(id,(received.get(id)||0)+v)}
 for(const [id,f] of F){const v=cents(f.valor),c=key(f.cliente_id),paid=received.get(id)||0;date(f.vencimento);if(!/^\d{4}-(0[1-9]|1[0-2])$/.test(f.competencia))throw Error('Competencia invalida em '+id);if(!['aberta','paga','cancelada'].includes(f.status))throw Error('Status de fatura invalido: '+id);if(!C.has(c))add('Fatura sem cliente',id,0,'Cliente '+c+' nao encontrado; revisar cadastro.');
 if(f.competencia===competencia&&f.status!=='cancelada')billed.add(c);
 if(f.status==='cancelada'){if(paid>0)add('Pagamento em fatura cancelada',id,paid,'Revisar credito ou estorno.');continue}
 if(paid>=v&&f.status!=='paga'&&v>0)add('Pagamento nao conciliado',id,v,'Pagamento confirmado cobre fatura aberta; nao cobrar.');
 if(f.status==='paga'&&paid<v)add('Baixa sem conciliacao',id,v-paid,'Fatura paga, mas o extrato importado nao confirma o total.');
 if(paid>v)add('Pagamento excedente',id,paid-v,'Revisar credito ou duplicidade.');
 if(f.competencia===competencia&&f.status==='aberta'&&f.vencimento<referencia&&paid<v)add('Saldo vencido',id,v-paid,'Fatura vencida descontando pagamentos confirmados.');
 }
 for(const [id,c] of C)if(c.ativo==='sim'&&c.dispensa_cobranca!=='sim'&&(!c.inicio_cobranca||c.inicio_cobranca.slice(0,7)<=competencia&&c.inicio_cobranca<=referencia)&&!billed.has(id))add('Ativo sem fatura',id,cents(c.mensalidade),'Cliente ativo sem fatura nao cancelada na competencia; revisar carencia, isencao e ciclo contratual.');
 const totals={semFatura:0,vencido:0,conciliacao:0};for(const f of findings){if(f.kind==='Ativo sem fatura')totals.semFatura+=f.amount;if(f.kind==='Saldo vencido')totals.vencido+=f.amount;if(f.kind==='Pagamento nao conciliado')totals.conciliacao+=f.amount}
 return {competencia,referencia,clientes:C.size,faturas:F.size,findings,totals};
}
const demo={clientes:'cliente_id;ativo;mensalidade\nC001;sim;100,00\nC002;sim;150,00\nC003;sim;120,00\nC004;nao;80,00',faturas:'fatura_id;cliente_id;competencia;valor;status;vencimento\nF001;C001;2026-11;100,00;aberta;2026-11-10\nF002;C002;2026-11;150,00;aberta;2026-11-10',pagamentos:'pagamento_id;fatura_id;valor;status\nP001;F001;100,00;confirmado\nP002;F002;50,00;confirmado'};
function exportCSV(findings){const safe=x=>{x=String(x);if(/^[=+@\-\t\r]/.test(x))x="'"+x;return '"'+x.replace(/"/g,'""')+'"'};return ['tipo;id;valor_centavos;evidencia',...findings.map(f=>[f.kind,f.id,f.amount,f.evidence].map(safe).join(';'))].join('\r\n')}
return {schemas,parseCSV,cents,audit,demo,exportCSV};
});