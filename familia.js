// Casa em Dia: login, família e sincronização. Carregar DEPOIS do script principal.
// aceita o endereço com ou sem /rest/v1/ no final
const BASE=SB_URL.trim().replace(/\/(rest\/v1)?\/*$/,"");
sb=function(caminho,metodo="GET",corpo){
 const h={apikey:SB_KEY,"Content-Type":"application/json",Prefer:"return=minimal"};
 if(token)h.Authorization="Bearer "+token;
 return fetch(BASE+caminho,{method:metodo,headers:h,body:corpo&&JSON.stringify(corpo),cache:"no-store"});
};
const SESSAO="casa-sessao", PARTES=["produtos","compras","lista","orcamento","perdas","fotos"];
const vazio=()=>({produtos:{},compras:[],lista:[],orcamento:0,perdas:[],fotos:{}});
let sessao=null, modo="entrar", sincronizando=false, renovando=null, timer;
try{sessao=JSON.parse(localStorage.getItem(SESSAO))}catch(e){}
const guardarSessao=()=>localStorage.setItem(SESSAO,JSON.stringify(sessao));
const copia=x=>JSON.parse(JSON.stringify(x));
const partes=()=>copia(Object.fromEntries(PARTES.map(k=>[k,db[k]])));

// Comparação que ignora a ordem das chaves
const txt=x=>JSON.stringify(x,(k,v)=>v&&typeof v==="object"&&!Array.isArray(v)?Object.fromEntries(Object.entries(v).sort()):v);
const ehObj=x=>x&&typeof x==="object"&&!Array.isArray(x);
const assina=f=>f&&f.length+f.slice(-24);

// Junta o que mudou neste celular (meu) com o que veio da família (deles)
function juntar(base,meu,deles,nome){
 if(txt(meu)===txt(base))return deles;
 if(txt(deles)===txt(base)||txt(meu)===txt(deles))return meu;
 if(nome==="lotes"&&meu&&deles){
  const q={};
  for(const [lista,s] of [[deles,1],[meu,1],[base||[],-1]])for(const l of lista)q[l.val]=arred((q[l.val]||0)+s*l.qtd);
  return Object.entries(q).filter(([,n])=>n>0).map(([val,qtd])=>({qtd,val})).sort((a,b)=>(a.val||"9999").localeCompare(b.val||"9999"));
 }
 if(Array.isArray(meu)&&Array.isArray(deles)){
  const conta=l=>l.reduce((m,x)=>m.set(txt(x),(m.get(txt(x))||0)+1),new Map());
  const b=conta(base||[]),m=conta(meu),d=conta(deles);
  return [...new Set([...d.keys(),...m.keys()])].flatMap(k=>Array(Math.max(0,(d.get(k)||0)+(m.get(k)||0)-(b.get(k)||0))).fill().map(()=>JSON.parse(k)));
 }
 if(ehObj(meu)&&ehObj(deles)){
  const r={};
  for(const k of new Set([...Object.keys(meu),...Object.keys(deles)])){
   const v=juntar(base?.[k],meu[k],deles[k],k);
   if(v!==undefined)r[k]=v;
  }
  return r;
 }
 return meu;
}
function juntarTudo(base,meu,deles){
 const r=juntar({...base,fotos:{}},{...meu,fotos:{}},{...deles,fotos:{}});
 r.fotos={...deles.fotos};
 for(const [k,f] of Object.entries(meu.fotos))if(!r.fotos[k]||assina(f)!==base.fotos[k])r.fotos[k]=f;
 const vistos=new Set();
 r.lista=r.lista.filter(x=>{const k=x.cod||chave(x.nome);return !vistos.has(k)&&vistos.add(k)});
 return r;
}
const resumo=d=>({...d,fotos:Object.fromEntries(Object.entries(d.fotos).map(([k,f])=>[k,assina(f)]))});

async function api(caminho,metodo="GET",corpo,tentou){
 const h={apikey:SB_KEY,"Content-Type":"application/json",Prefer:"return=representation"};
 if(sessao?.access_token)h.Authorization="Bearer "+sessao.access_token;
 const r=await fetch(BASE+caminho,{method:metodo,headers:h,body:corpo&&JSON.stringify(corpo),cache:"no-store"});
 if(r.status===401&&!tentou&&sessao?.refresh_token){await renovar();return api(caminho,metodo,corpo,true)}
 const d=await r.json().catch(()=>null);
 if(!r.ok)throw new Error(d?.msg||d?.message||d?.error_description||"Erro "+r.status);
 return d;
}
function renovar(){
 return renovando??=(async()=>{
  const r=await fetch(BASE+"/auth/v1/token?grant_type=refresh_token",{method:"POST",headers:{apikey:SB_KEY,"Content-Type":"application/json"},body:JSON.stringify({refresh_token:sessao.refresh_token})});
  if(r.status===400||r.status===401){sessao=null;localStorage.removeItem(SESSAO);desenhar();throw new Error("Entre novamente.")}
  if(!r.ok)throw new Error("Sem conexão.");
  const d=await r.json();
  Object.assign(sessao,{access_token:d.access_token,refresh_token:d.refresh_token});guardarSessao();
 })().finally(()=>renovando=null);
}

async function sincronizar(){
 if(!sessao?.fam||sincronizando||!navigator.onLine)return false;
 sincronizando=true;
 try{
  const id=sessao.fam.id;
  const [f]=await api(`/rest/v1/familias?select=nome,codigo,dados,versao&id=eq.${id}`);
  if(!f)return false;
  Object.assign(sessao.fam,{nome:f.nome,codigo:f.codigo});
  const remoto={...vazio(),...f.dados},enviado=partes();
  const junto=juntarTudo(sessao.base,enviado,remoto);
  if(txt(junto)!==txt(remoto)){
   const ok=await api(`/rest/v1/familias?id=eq.${id}&versao=eq.${f.versao}`,"PATCH",{dados:junto,versao:f.versao+1});
   if(!ok.length){agendar();return false}
  }
  const antes=txt(partes());
  Object.assign(db,juntarTudo(resumo(enviado),partes(),junto));
  sessao.base=resumo(junto);guardarSessao();
  salvarLocal();
  // não redesenha enquanto a pessoa está digitando ou cadastrando um produto
  if(txt(partes())!==antes&&!$("cod")&&!document.activeElement?.matches("input,textarea,select"))desenhar();
  return true;
 }catch(e){console.warn(e);return false}
 finally{sincronizando=false}
}
const agendar=()=>{clearTimeout(timer);timer=setTimeout(sincronizar,800)};
const salvarLocal=salvar;
salvar=function(){salvarLocal();agendar()};

function telaLogin(aviso=""){
 $("nav").hidden=true;
 const logado=!!sessao;
 if(logado&&modo==="entrar")modo="criar";
 const abas=(logado?[["criar","Criar família"],["convite","Tenho um convite"]]:[["entrar","Entrar"],["criar","Criar família"],["convite","Tenho um convite"]]);
 $("tela").innerHTML=`<div class="item"><div class="chips">${abas.map(([m,n])=>`<button class="${m===modo?"dar":""}" style="${m===modo?"background:var(--v);color:#fff":""}" onclick="modo='${m}';telaLogin()">${n}</button>`).join("")}</div>
 ${aviso?`<div class="aviso" role="alert">${esc(aviso)}</div>`:""}
 ${logado?"":`<label>Nome de usuário<input id="l-email" autocapitalize="none" autocomplete="username"></label><label>Senha (mínimo 6 caracteres)<input id="l-senha" type="password" autocomplete="${modo==="entrar"?"current-password":"new-password"}"></label>`}
 ${modo==="criar"?`<label>Nome da família<input id="l-fam" placeholder="Ex.: Casa dos Silva"></label>`:""}
 ${modo==="convite"?`<label>Código de convite<input id="l-cod" autocapitalize="characters"></label>`:""}
 <button class="p" id="l-ok" onclick="enviarLogin()">${{entrar:"Entrar",criar:"Criar família",convite:"Entrar na família"}[modo]}</button>
 ${logado?`<button class="sec" onclick="sessao=null;localStorage.removeItem(SESSAO);modo='entrar';telaLogin()">Usar outra conta</button>`:""}</div>`;
}
async function enviarLogin(){
 const v=id=>$(id)?.value.trim()||"";
 const campos={nome:sessao?.nome||"",email:v("l-email").toLowerCase(),senha:$("l-senha")?.value||"",fam:v("l-fam"),cod:v("l-cod").toUpperCase()};
 if([...$("tela").querySelectorAll("input")].some(i=>!i.value.trim()))return alert("Preencha todos os campos.");
 const usuario=campos.email.normalize("NFD").replace(/[^a-z0-9._@-]/g,"");
 if(!sessao){
  if(!usuario)return alert("Use letras ou números no nome.");
  campos.nome=usuario.split("@")[0];
  campos.email=usuario.includes("@")?usuario:usuario+"@casa.local";
 }
 $("l-ok").disabled=true;
 try{
  if(!sessao){
   const pedir=email=>api(modo==="entrar"?"/auth/v1/token?grant_type=password":"/auth/v1/signup","POST",{email,password:campos.senha,data:{nome:campos.nome}});
   // o login de administrador (@admin.local) também entra por aqui
   const d=await pedir(campos.email).catch(e=>{if(modo==="entrar"&&!usuario.includes("@"))return pedir(usuario+"@admin.local");throw e});
   if(!d.access_token)throw new Error("Desligue \"Confirm email\" no Supabase e tente de novo.");
   sessao={access_token:d.access_token,refresh_token:d.refresh_token,nome:campos.nome};guardarSessao();
  }
  if(modo==="criar")await api("/rest/v1/rpc/criar_familia","POST",{p_nome:campos.fam,p_membro:campos.nome});
  if(modo==="convite")await api("/rest/v1/rpc/entrar_familia","POST",{p_codigo:campos.cod,p_membro:campos.nome});
  const fam=await api("/rest/v1/rpc/minha_familia","POST",{});
  if(!fam){modo="criar";return telaLogin("Sua conta ainda não tem família.")}
  // quem cria leva os dados deste celular; quem entra recebe os da família
  if(modo!=="criar"){
   if(Object.keys(db.produtos).length){
    localStorage.setItem(CHAVE+"-antes",JSON.stringify(db));
    alert("Este celular vai mostrar os dados da família. Guardei uma cópia dos dados antigos.");
   }
   Object.assign(db,vazio(),{carrinho:[]});
  }
  sessao.fam=fam;sessao.base=vazio();guardarSessao();salvarLocal();
  await sincronizar();ir("inicio");
 }catch(e){
  const m={"Invalid login credentials":"Nome ou senha incorretos.","User already registered":"Esse nome já está em uso. Escolha outro ou toque em Entrar."}[e.message]||e.message;
  telaLogin(m);
 }
}
async function sair(){
 if(!await sincronizar()&&!confirm("Sem conexão: mudanças recentes podem se perder. Sair mesmo assim?"))return;
 sessao=null;localStorage.removeItem(SESSAO);
 Object.assign(db,vazio(),{carrinho:[]});salvarLocal();modo="entrar";desenhar();
}
async function telaFamilia(){
 const f=sessao.fam;
 $("tela").innerHTML=`<div class="heroi">${esc(f.nome)}<small>Código de convite</small><strong>${esc(f.codigo)}</strong><button class="p" onclick="convidar()">Enviar convite</button></div>
 <h2>Quem mora aqui</h2><div id="membros">Carregando…</div>
 ${f.dono?`<button class="sec" onclick="trocarCodigo()">Gerar novo código</button>`:""}<button class="apagar" onclick="sair()">Sair da conta</button>`;
 try{
  const l=await api("/rest/v1/rpc/membros_familia","POST",{});
  if($("membros"))$("membros").innerHTML=l.map(n=>`<div class="item">${esc(n)}</div>`).join("");
 }catch(e){if($("membros"))$("membros").textContent="Sem conexão."}
}
async function convidar(){
 const text=`Entre na ${sessao.fam.nome} no Casa em Dia: ${location.href.split("#")[0]} Toque em "Tenho um convite" e use o código ${sessao.fam.codigo}`;
 try{
  if(navigator.share)await navigator.share({text});
  else{await navigator.clipboard.writeText(text);toast("Convite copiado")}
 }catch(e){}
}
async function trocarCodigo(){
 if(!confirm("O código atual vai deixar de funcionar. Continuar?"))return;
 try{sessao.fam.codigo=await api("/rest/v1/rpc/novo_codigo","POST",{});guardarSessao();desenhar()}catch(e){alert("Não consegui gerar o código.")}
}

const desenharApp=desenhar;
desenhar=function(){
 if(!sessao?.fam)return telaLogin();
 $("nav").hidden=false;desenharApp();
 if(aba==="familia")telaFamilia();
 if(aba==="inicio")document.querySelector(".setores").insertAdjacentHTML("beforeend",`<button onclick="ir('familia')"><span>👨‍👩‍👧</span>Família</button>`);
};
document.head.insertAdjacentHTML("beforeend","<style>nav[hidden]{display:none}</style>");
desenhar();sincronizar();
setInterval(()=>{if(!document.hidden)sincronizar()},15000);
addEventListener("online",sincronizar);
document.addEventListener("visibilitychange",()=>{if(!document.hidden)sincronizar()});

// Login do administrador: aceita e-mail completo (ou o login antigo, sem @)
entrar=async function(){
 let email=$("email").value.trim().toLowerCase();
 const password=$("senha").value;
 if(!email||!password)return alert("Preencha o nome e a senha.");
 if(!email.includes("@"))email+="@admin.local";
 try{
  const r=await sb("/auth/v1/token?grant_type=password","POST",{email,password});
  const d=await r.json();
  if(!r.ok)return alert(d.msg==="Email not confirmed"?"Esse e-mail ainda não foi confirmado no Supabase.":"Nome ou senha incorretos.");
  token=d.access_token;await carregar();
 }catch(e){alert("Sem conexão.")}
};
const desenharFamilia=desenhar;
desenhar=function(){
 desenharFamilia();
 if($("email"))$("email").placeholder="Nome do administrador";
};
desenhar();
