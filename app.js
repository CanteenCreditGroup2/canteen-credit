(function(){
var ROLE=document.body.dataset.role,cfg=window.FIREBASE_CONFIG||{},LIMIT=200;
var $=function(s){return document.querySelector(s)};
var peso=function(n){return "₱"+Number(n).toLocaleString("en-PH",{minimumFractionDigits:0,maximumFractionDigits:2})};
var r2=function(n){return Math.round(n*100)/100};
function esc(s){return String(s==null?"":s).replace(/[&<>"]/g,function(c){return{"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;"}[c]})}
function fmt(ts){return new Date(ts||Date.now()).toLocaleDateString("en-PH",{month:"short",day:"numeric"})}
function toast(m){var t=$("#toast");t.textContent=m;t.classList.add("show");setTimeout(function(){t.classList.remove("show")},2600)}
var db,auth,ME=null,U=null,authReady=false,deferred=false,started=false,connected=false,unsubs=[],MS={},MP={},mine={s:false,p:false},REQS=[],STAFFL=[];
var STUDENTS=[],PAYMENTS=[],PRODUCTS=[],QR={};
var state={view:"student",sid:"",who:{student:"",parent:""},cart:{},menuOpen:false};
try{var w0=JSON.parse(localStorage.getItem("cc-who")||"{}");state.who.student=w0.student||"";state.who.parent=w0.parent||""}catch(e){}
function saveWho(){try{localStorage.setItem("cc-who",JSON.stringify(state.who))}catch(e){}}
function S(id){return ROLE==="students"?(MS[id]||MP[id]):STUDENTS.filter(function(s){return s.id===id})[0]}
function bal(id){var s=S(id);return s?s.owed||0:0}
function cred(id){var s=S(id);return s?s.wallet||0:0}
function nameOf(id){var s=S(id);return s?s.name:"Former student"}
function cur(){if(!S(state.sid))state.sid=STUDENTS.length?STUDENTS[0].id:"";return state.sid}
function balHTML(b){return b>0?'<span class="owe">'+peso(b)+'</span>':'<span class="clear">'+peso(Math.abs(b))+'</span>'}
function limitBar(b){var pct=Math.max(0,Math.min(100,b/LIMIT*100)),over=b>LIMIT;return '<div class="bar" aria-hidden="true"><i style="width:'+pct+'%;background:'+(over||pct>=80?'var(--owe)':'var(--ok)')+'"></i></div><small class="lim">'+(over?'Over the '+peso(LIMIT)+' credit limit':peso(Math.max(0,LIMIT-b))+' left of the '+peso(LIMIT)+' credit limit')+'</small>'}
function history(id){
  var s=S(id),rows=((s&&s.log)||[]).slice().reverse();
  if(!rows.length)return '<p class="empty">No transactions yet.</p>';
  return '<div class="scroll"><table class="tbl"><thead><tr><th>Date</th><th>Details</th><th class="r">Amount</th></tr></thead><tbody>'+rows.map(function(t){
    var tag=t.type==="payment"?["pay","Paid"]:t.type==="sale"?["pay","Bought and paid"]:t.type==="topup"?["pay","Credit added"]:["buy","Bought"];
    return '<tr><td>'+fmt(t.ts)+'</td><td><span class="tag '+tag[0]+'">'+tag[1]+'</span> '+esc(t.items)+'</td><td class="r">'+(t.type==="topup"?"+":t.type==="payment"?"−":"")+peso(t.amount)+'</td></tr>'}).join("")+'</tbody></table></div>';
}
function studentOpts(sel){return STUDENTS.map(function(s){return '<option value="'+s.id+'"'+(s.id===sel?" selected":"")+'>'+esc(s.name)+(s.grade?' ('+esc(s.grade)+')':'')+'</option>'}).join("")}
var PK={};
function studentItems(){return STUDENTS.map(function(s){return{id:s.id,label:s.name+(s.grade?' ('+s.grade+')':''),sub:s.parent||""}})}
function parentItems(){return parents().map(function(p){return{id:p,label:p,sub:STUDENTS.filter(function(s){return s.parent===p}).map(function(s){return s.name}).join(", ")}})}
function picker(pid,items,sel,lbl){PK[pid]=items;var c=items.filter(function(i){return i.id===sel})[0];
  return '<label for="'+pid+'-q">'+lbl+'</label><div class="pksel">'+(c?'Selected: <b>'+esc(c.label)+'</b>':'None selected')+'</div><input id="'+pid+'-q" data-pkq="'+pid+'" type="search" autocomplete="off" placeholder="Type a name to search"><div class="pklist" id="'+pid+'-list"></div>'}
function cartTotal(){return PRODUCTS.reduce(function(a,p,i){return a+(state.cart[i]||0)*p.p},0)}
function cartItems(){return PRODUCTS.map(function(p,i){return state.cart[i]?p.n+" ×"+state.cart[i]:null}).filter(Boolean).join(", ")}
function genCode(){var a="ABCDEFGHJKMNPQRSTUVWXYZ23456789",b=new Uint8Array(8),s="";crypto.getRandomValues(b);for(var i=0;i<8;i++)s+=a[b[i]%a.length];return s}
/* ---- saving ---- */
function fail(e){console.error(e);toast(e&&e.code==="permission-denied"?"You don’t have permission to do that.":"Couldn’t save. Check your connection and try again.")}
function record(sid,type,items,amount){
  var ref=db.collection("students").doc(sid),pay=db.collection("payments").doc(),entryId=pay.id;
  return db.runTransaction(function(t){return t.get(ref).then(function(s){
    var d=s.data(),owed=d.owed||0,wallet=d.wallet||0,from=0,applied=0;
    if(type==="purchase"){from=Math.min(wallet,amount);wallet-=from;owed+=amount-from}
    else if(type==="payment"){applied=Math.min(owed,amount);owed-=applied}
    else if(type==="topup"){wallet+=amount}
    var ts=Date.now(),e={id:entryId,ts:ts,type:type,items:items,amount:amount,from:from,applied:applied};
    t.update(ref,{owed:r2(owed),wallet:r2(wallet),log:(d.log||[]).concat(e).slice(-150)});
    if(type==="payment"||type==="sale")t.set(pay,{sid:sid,name:d.name,type:type,items:items,amount:amount,ts:ts});
  })}).catch(fail);
}
function undoLast(sid){
  var ref=db.collection("students").doc(sid);
  return db.runTransaction(function(t){return t.get(ref).then(function(s){
    var d=s.data(),log=(d.log||[]).slice(),e=log.pop();if(!e)return;
    var owed=d.owed||0,wallet=d.wallet||0;
    if(e.type==="purchase"){wallet+=e.from||0;owed=Math.max(0,owed-(e.amount-(e.from||0)))}
    else if(e.type==="payment"){owed+=e.applied||0}
    else if(e.type==="topup"){wallet=Math.max(0,wallet-e.amount)}
    t.update(ref,{owed:r2(owed),wallet:r2(wallet),log:log});
    if(e.type==="payment"||e.type==="sale")t.delete(db.collection("payments").doc(e.id));
  })}).catch(fail);
}
function saveMenu(){db.doc("config/menu").set({items:PRODUCTS}).catch(fail)}
function wr(p,d){db.doc(p).set(d).catch(fail)}
/* ---- live data ---- */
function soft(){var a=document.activeElement;if(a&&a.closest&&a.closest("#app")&&/INPUT|SELECT|TEXTAREA/.test(a.tagName)){deferred=true;return}render()}
document.addEventListener("focusout",function(){if(!deferred)return;setTimeout(function(){var a=document.activeElement;if(a&&a.closest&&a.closest("#app")&&/INPUT|SELECT|TEXTAREA/.test(a.tagName))return;deferred=false;render()},60)});
function listenQR(){db.collection("qr").onSnapshot(function(s){QR={};s.docs.forEach(function(x){QR[x.id]=x.data()});soft()},function(){})}
function startStaff(){
  if(started)return;started=true;
  var err=function(e){toast(e&&e.code==="permission-denied"?"The database rules don’t allow this. Publish the latest rules from firestore.rules.":"Lost the connection to the records.")};
  db.collection("students").onSnapshot(function(s){STUDENTS=s.docs.map(function(x){var o=x.data();o.id=x.id;return o}).sort(function(a,b){return String(a.name).localeCompare(String(b.name))});connected=true;soft()},err);
  db.collection("payments").orderBy("ts","desc").limit(100).onSnapshot(function(s){PAYMENTS=s.docs.map(function(x){var o=x.data();o.id=x.id;return o}).sort(function(a,b){return b.ts-a.ts});soft()},err);
  if(ME&&ME.role==="admin"){
    db.collection("staffRequests").onSnapshot(function(s){REQS=s.docs.map(function(x){var o=x.data();o.id=x.id;return o});soft()},err);
    db.collection("staff").onSnapshot(function(s){STAFFL=s.docs.map(function(x){var o=x.data();o.id=x.id;return o});soft()},err);
  }
  db.doc("config/menu").onSnapshot(function(s){PRODUCTS=s.exists&&s.data().items?s.data().items.map(function(p){return{n:p.n,p:p.p}}):[];state.cart={};soft()},err);
}
function note(t,m){state.codeMsg=t?{t:t,m:m}:null;render()}
function msgHTML(){return state.codeMsg?'<p role="alert" class="'+(state.codeMsg.t==="ok"?"clear":"owe")+'" style="margin:10px 0 0;font-weight:600">'+esc(state.codeMsg.m)+'</p>':''}
function authErr(e){var c=e&&e.code||"";return /invalid-credential|wrong-password|user-not-found|invalid-login/.test(c)?"Wrong email or password.":c==="auth/email-already-in-use"?"That email already has an account. Tap Sign in instead.":c==="auth/weak-password"?"Choose a password with at least 6 characters.":c==="auth/invalid-email"?"That email address doesn’t look right.":c==="auth/too-many-requests"?"Too many tries. Wait a few minutes and try again.":"Something went wrong. Check your connection and try again."}
function mineErr(e){toast(e&&e.code==="permission-denied"?"The database rules don’t allow this. Publish the latest rules from firestore.rules.":"Couldn’t load. Check your connection.")}
function unwatch(){unsubs.forEach(function(u){u()});unsubs=[];MS={};MP={};mine={s:false,p:false}}
function watchMine(email){unwatch();
  var go=function(field,map,flag){unsubs.push(db.collection("students").where(field,"==",email).onSnapshot(function(s){var m={};s.docs.forEach(function(x){var o=x.data();o.id=x.id;m[x.id]=o});if(map==="s")MS=m;else MP=m;mine[flag]=true;soft()},mineErr))};
  go("email","s","s");go("parentEmail","p","p");
}
function values(o){return Object.keys(o).map(function(k){return o[k]}).sort(function(a,b){return String(a.name).localeCompare(String(b.name))})}
function loadQR(file,cb){var fr=new FileReader();fr.onload=function(){var im=new Image();im.onload=function(){var s=Math.min(1,500/Math.max(im.width,im.height)),c=document.createElement("canvas");c.width=Math.round(im.width*s);c.height=Math.round(im.height*s);var cx=c.getContext("2d");cx.fillStyle="#fff";cx.fillRect(0,0,c.width,c.height);cx.drawImage(im,0,0,c.width,c.height);cb(c.toDataURL("image/jpeg",0.8))};im.onerror=function(){toast("Couldn’t read that image.")};im.src=fr.result};fr.readAsDataURL(file)}
/* ---- shared pieces ---- */
function qrGrid(){var ms=["GCash","Maya"].filter(function(m){return QR[m]&&QR[m].img});if(!ms.length)return '';return '<div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(150px,1fr));gap:14px;text-align:center">'+ms.map(function(m){var q=QR[m];return '<div><b>'+m+'</b><img src="'+q.img+'" alt="'+m+' QR code" style="display:block;width:100%;max-width:220px;margin:6px auto;border-radius:12px;background:#fff;padding:8px">'+(q.note?'<small style="color:var(--mute)">'+esc(q.note)+'</small>':'')+'</div>'}).join("")+'</div>'}
function howToPay(o){return '<div class="card"><h2>How to pay</h2><p class="sub" style="margin:0 0 10px">'+(o>0?'Amount to pay: <strong>'+peso(o)+'</strong>':'Nothing is owed right now.')+'</p><p style="margin:0 0 10px">Pay in cash at the canteen, or scan a QR code below with GCash or Maya and show the confirmation to the canteen staff. They record your payment and the balance here updates.</p>'+(o>0?qrGrid():'')+'</div>'}
function qrCounter(){var sid=cur(),tot=cartTotal(),nm=esc(nameOf(sid).split(" ")[0]),g=qrGrid();
  return '<div class="card"><h2>Pay by phone at the counter</h2><p class="sub" style="margin:0 0 10px">'+(tot>0?'Amount for '+nm+'’s items: <strong>'+peso(tot)+'</strong>':nm+' owes <strong>'+balHTML(bal(sid))+'</strong>')+'</p>'+(g?g+'<p class="sub" style="margin:12px 0 0">When the money arrives, tap <b>Paid now</b> for items, or use <b>Record</b> in the list below for an old balance.</p>':'<p class="empty">No QR codes yet. The admin adds them in the admin page.</p>')+'</div>'}
function dashboards(){
  var owing=STUDENTS.filter(function(s){return bal(s.id)>0}).sort(function(a,b){return bal(b.id)-bal(a.id)});
  var totalOwed=owing.reduce(function(a,s){return a+bal(s.id)},0),received=PAYMENTS.reduce(function(a,t){return a+t.amount},0);
  var sc='<div class="scroll" style="max-height:340px;overflow-y:auto">';
  return '<div class="card"><h2>Owed to the canteen</h2><div class="bal owe">'+peso(totalOwed)+'</div><p class="sub">'+(owing.length?owing.length+' student'+(owing.length>1?'s':'')+' with unpaid balances':'Everyone is paid up')+'</p>'+(owing.length?sc+'<table class="tbl"><thead><tr><th>Student</th><th class="r">Owes</th></tr></thead><tbody>'+owing.map(function(s){var o=bal(s.id);return '<tr><td>'+esc(s.name)+'<br><small style="color:var(--mute)">'+esc(s.grade||"")+'</small></td><td class="r"><b class="owe">'+peso(o)+'</b><div style="display:flex;gap:6px;justify-content:flex-end;margin-top:6px"><input id="pp-'+s.id+'" type="number" min="1" step="any" inputmode="decimal" value="'+o+'" style="width:84px;padding:6px" aria-label="Amount received from '+esc(s.name)+'"><button class="btn acc sm" data-rec="'+s.id+'">Record</button></div></td></tr>'}).join("")+'</tbody></table></div>':'')+'</div>'+
  '<div class="card"><h2>Payments received</h2><div class="bal clear">'+peso(received)+'</div><p class="sub">'+PAYMENTS.length+' recent payment'+(PAYMENTS.length===1?'':'s')+'</p>'+(PAYMENTS.length?sc+'<table class="tbl"><thead><tr><th>Date</th><th>Student</th><th class="r">Amount</th></tr></thead><tbody>'+PAYMENTS.map(function(t){return '<tr><td>'+fmt(t.ts)+'</td><td>'+esc(t.name)+'<br><small style="color:var(--mute)">'+esc(t.type==="sale"?"Bought and paid: "+t.items:t.items)+'</small></td><td class="r"><b>'+peso(t.amount)+'</b></td></tr>'}).join("")+'</tbody></table></div>':'<p class="empty">No payments recorded yet.</p>')+'</div>';
}
function menuCard(){return '<details class="card" id="menu"'+(state.menuOpen?' open':'')+'><summary><b>Edit menu and prices</b></summary><div style="margin-top:12px">'+PRODUCTS.map(function(p,i){return '<div class="mrow"><input data-pn="'+i+'" value="'+esc(p.n)+'" aria-label="Item name"><input data-pp="'+i+'" type="number" min="0" step="any" inputmode="decimal" value="'+p.p+'" aria-label="Price in pesos"><button class="btn sm" data-del="'+i+'" aria-label="Remove '+esc(p.n)+'">Remove</button></div>'}).join("")+'<div class="mrow" style="margin-top:14px"><input id="newn" placeholder="New item name"><input id="newp" type="number" min="0" step="any" inputmode="decimal" placeholder="Price"><button class="btn acc sm" id="addprod">Add item</button></div></div></details>'}
/* ---- staff page ---- */
function staff(){
  if(!STUDENTS.length)return '<div class="card"><h2>No students yet</h2><p class="sub">The admin adds students on the admin page. They will show up here.</p></div>'+menuCard();
  var sid=cur(),b=bal(sid),w=cred(sid),tot=cartTotal(),fn=esc(nameOf(sid).split(" ")[0]);
  return '<div class="grid two"><div><div class="card">'+picker("stu",studentItems(),sid,"Student")+'<p class="sub" style="margin:10px 0 8px">Owes: <strong>'+balHTML(b)+'</strong> &nbsp; Credit: <strong class="clear">'+peso(w)+'</strong></p>'+limitBar(b)+'</div>'+
  '<div class="card"><h2>Record a purchase</h2>'+(PRODUCTS.length?'<div class="products">'+PRODUCTS.map(function(p,i){var q=state.cart[i]||0;return '<div class="prod"><div><b>'+esc(p.n)+'</b><small>'+peso(p.p)+'</small></div><div class="qty"><button data-m="'+i+'" aria-label="Remove one '+esc(p.n)+'">−</button><span>'+q+'</span><button data-p="'+i+'" aria-label="Add one '+esc(p.n)+'">+</button></div></div>'}).join("")+'</div>':'<p class="empty">The menu is empty. Add items under Edit menu and prices.</p>')+
  '<div class="total"><span>Total</span><strong>'+peso(tot)+'</strong></div>'+(tot&&w>0?'<p class="sub" style="margin:0 0 10px">'+peso(Math.min(w,tot))+' of this comes out of credit if you add it to the balance.</p>':'')+(b+Math.max(0,tot-w)>LIMIT?'<p class="owe" role="alert" style="margin:0 0 10px">Adding this to the balance puts '+fn+' over the '+peso(LIMIT)+' credit limit.</p>':'')+
  '<div style="display:grid;gap:8px"><button class="btn acc" id="sale"'+(tot?"":" disabled")+'>Paid now: '+peso(tot)+'</button><button class="btn" id="buy"'+(tot?"":" disabled")+'>Add '+peso(tot)+' to '+fn+'’s balance (utang)</button></div></div></div>'+
  '<div>'+qrCounter()+dashboards()+'</div></div>'+
  '<div class="card"><div class="row" style="align-items:center;margin-bottom:10px"><h2 style="margin:0">'+esc(nameOf(sid))+'’s history</h2><button class="btn sm" id="undo"'+((S(sid).log||[]).length?"":" disabled")+'>Undo last entry</button></div>'+history(sid)+'</div>'+menuCard();
}
/* ---- admin page ---- */
function studentsCard(){return '<div class="card"><h2>Students and parents</h2><p class="sub">Students and parents sign in with their own email. Type the same email address here that they will use to create their account. A parent with more than one child uses the same parent email for each child.</p>'+STUDENTS.map(function(s){return '<div style="border-top:1px solid var(--line);padding:12px 0"><div class="sgrid"><input data-sn="'+s.id+'" value="'+esc(s.name)+'" aria-label="Student name" placeholder="Student name"><input data-sg="'+s.id+'" value="'+esc(s.grade)+'" aria-label="Grade" placeholder="Grade"><input data-se="'+s.id+'" type="email" value="'+esc(s.email)+'" aria-label="Student email" placeholder="Student email"><input data-sp="'+s.id+'" value="'+esc(s.parent)+'" aria-label="Parent name" placeholder="Parent name"><input data-spe="'+s.id+'" type="email" value="'+esc(s.parentEmail)+'" aria-label="Parent email" placeholder="Parent email"><button class="btn sm" data-sdel="'+s.id+'" aria-label="Remove '+esc(s.name)+'">Remove</button></div></div>'}).join("")+'<div style="border-top:1px solid var(--line);padding-top:14px;margin-top:6px"><b>Add a student</b><div class="sgrid" style="margin-top:8px"><input id="sn" placeholder="Student name"><input id="sg" placeholder="Grade"><input id="se" type="email" placeholder="Student email"><input id="sp" placeholder="Parent name"><input id="spe" type="email" placeholder="Parent email"><button class="btn acc sm" id="sadd">Add student</button></div></div></div>'}
function staffCard(){return '<div class="card"><h2>Canteen staff accounts</h2>'+(REQS.length?'<p class="sub" style="margin:0 0 6px">Waiting for approval</p>'+REQS.map(function(r){return '<div class="row" style="align-items:center;padding:8px 0;border-top:1px solid var(--line)"><b>'+esc(r.email)+'</b><div style="display:flex;gap:6px"><button class="btn acc sm" data-appr="'+r.id+'" data-em="'+esc(r.email)+'">Approve</button><button class="btn sm" data-rej="'+r.id+'">Reject</button></div></div>'}).join(""):'<p class="empty">No one is waiting for approval.</p>')+(STAFFL.length?'<p class="sub" style="margin:12px 0 6px">Approved</p>'+STAFFL.map(function(r){return '<div class="row" style="align-items:center;padding:8px 0;border-top:1px solid var(--line)"><span>'+esc(r.email||r.id)+' <small style="color:var(--mute)">('+esc(r.role||"staff")+')</small></span>'+(ME&&r.id===ME.uid?'':'<button class="btn sm" data-rmstaff="'+r.id+'">Remove</button>')+'</div>'}).join(""):'')+'<p class="sub" style="margin-top:12px">To add staff: add their account in Firebase under Authentication, Users. Then they open the staff page, sign in, and tap Request access. Approve them here.</p></div>'}
function qrAdmin(){return '<div class="card"><h2>Online payment QR codes</h2><p class="sub">Upload the canteen’s own QR code from the GCash or Maya app. Students, parents and staff see it when they need to pay.</p>'+["GCash","Maya"].map(function(m){var q=QR[m]||{};return '<div style="border-top:1px solid var(--line);padding:12px 0"><b>'+m+'</b>'+(q.img?'<div style="margin:8px 0"><img src="'+q.img+'" alt="'+m+' QR code" style="width:140px;border-radius:10px;background:#fff;padding:6px"></div>':'<p class="empty">No QR code yet.</p>')+'<label for="qrf-'+m+'">'+(q.img?'Replace QR image':'Upload QR image')+'</label><input id="qrf-'+m+'" type="file" accept="image/*"><div style="height:8px"></div><label for="qrn-'+m+'">Account name or number (shown to payers)</label><input id="qrn-'+m+'" data-qrnote="'+m+'" value="'+esc(q.note||"")+'" placeholder="e.g. Rosa D., 0917 123 4567">'+(q.img?'<div style="height:8px"></div><button class="btn sm" data-qrrm="'+m+'">Remove QR</button>':'')+'</div>'}).join("")+'</div>'}
function admin(){
  var sid=cur();
  var credit='<div class="card"><h2>Add credit to a student</h2>'+(STUDENTS.length?'<p class="sub">Put money into a student’s credit. It’s used first on their next purchases, so they only owe the canteen once it runs out.</p>'+picker("astu",studentItems(),sid,"Student")+'<p class="sub" style="margin:10px 0">Credit now: <strong class="clear">'+peso(cred(sid))+'</strong> &nbsp; Owes: <strong>'+balHTML(bal(sid))+'</strong></p><label for="nb">Amount to add (₱)</label><input id="nb" type="number" min="1" step="any" inputmode="decimal" placeholder="e.g. 200"><div style="height:10px"></div><label for="why">Note (optional)</label><input id="why" type="text" placeholder="e.g. Allowance from parent"><div style="height:12px"></div><button class="btn acc" id="adj">Add credit</button>':'<p class="empty">Add a student below first.</p>')+'</div>';
  return credit+studentsCard()+staffCard()+qrAdmin();
}
/* ---- students and parents page ---- */
function authCard(){return '<div class="card"><h2>Sign in</h2><p class="sub">Use the email address the school has for you. New here? Tap Create account with that same email.</p><label for="em">Email</label><input id="em" type="email" autocomplete="username" value="'+esc(state.emailText||"")+'"><div style="height:10px"></div><label for="pw">Password</label><input id="pw" type="password" autocomplete="current-password"><div style="height:12px"></div><button class="btn acc" id="login">Sign in</button><div style="height:8px"></div><button class="btn" id="signup">Create account</button><div style="height:8px"></div><button class="btn sm" id="reset">Forgot password</button>'+msgHTML()+'</div>'}
function verifyCard(){return '<div class="card"><h2>Verify your email</h2><p class="sub">We sent a link to <b>'+esc(U.email)+'</b>. Open it, then tap the button below. Check your spam folder if you can’t find it.</p><button class="btn acc" id="verified">I’ve verified my email</button><div style="height:8px"></div><button class="btn" id="resend">Send the email again</button>'+msgHTML()+'</div>'+logoutRow()}
function logoutRow(){return '<div style="margin-top:8px"><button class="btn sm" id="logout">Sign out</button></div>'}
function noLink(other){return '<div class="card"><h2>No student linked yet</h2><p class="sub">Your email <b>'+esc(U.email)+'</b> isn’t linked to a student. Ask the school to add this email address, then refresh.'+(other?' You are listed as a parent, so open the Parent tab.':'')+'</p></div>'+logoutRow()}
function gate(map,flag,other){if(!U)return authCard();if(!U.emailVerified)return verifyCard();if(!mine[flag])return '<p class="empty">Loading…</p>'+logoutRow();if(!Object.keys(map).length)return noLink(other);return null}
function student(){
  var g=gate(MS,"s",Object.keys(MP).length>0);if(g)return g;
  var kids=values(MS);if(!MS[state.who.student])state.who.student=kids[0].id;
  var k=MS[state.who.student],b=k.owed||0;
  return (kids.length>1?'<div class="card"><label for="me">I am</label><select id="me">'+kids.map(function(x){return '<option value="'+x.id+'"'+(x.id===k.id?" selected":"")+'>'+esc(x.name)+'</option>'}).join("")+'</select></div>':'')+
  '<div class="card"><p class="sub" style="margin:0 0 6px">'+esc(k.name)+'</p><p class="sub" style="margin:0 0 6px">'+(b>0?"You currently owe":"You’re all paid up")+'</p><div class="bal">'+balHTML(b)+'</div><p class="sub" style="margin:10px 0 0">Credit available: <strong class="clear">'+peso(k.wallet||0)+'</strong></p><div style="margin-top:12px">'+limitBar(b)+'</div></div>'+howToPay(b)+
  '<div class="card"><h2>My purchases and payments</h2>'+history(k.id)+'</div>'+logoutRow();
}
function parent(){
  var g=gate(MP,"p",Object.keys(MS).length>0);if(g)return g;
  var kids=values(MP),total=kids.reduce(function(a,k){return a+(k.owed||0)},0);
  return '<div class="card"><p class="sub" style="margin:0 0 6px">Total outstanding for your children</p><div class="bal">'+balHTML(total)+'</div></div>'+howToPay(total)+
  '<div class="card"><h2>Your children</h2>'+kids.map(function(k){return '<div class="kid"><div class="row"><div><h3>'+esc(k.name)+'</h3><span class="sub">'+esc(k.grade)+'</span></div><div><small style="color:var(--mute)">Balance</small><div style="font:700 1.5rem \'Bricolage Grotesque\',serif">'+balHTML(k.owed||0)+'</div></div></div>'+limitBar(k.owed||0)+'<p class="sub" style="margin:0 0 8px">Credit available: <strong class="clear">'+peso(k.wallet||0)+'</strong></p>'+history(k.id)+'</div>'}).join("")+'</div>'+logoutRow();
}
/* ---- page ---- */
function loginCard(){return '<div class="card"><h2>Sign in</h2><label for="em">Email</label><input id="em" type="email" autocomplete="username" value="'+esc(state.emailText||"")+'"><div style="height:10px"></div><label for="pw">Password</label><input id="pw" type="password" autocomplete="current-password"><div style="height:12px"></div><button class="btn acc" id="login">Sign in</button>'+msgHTML()+'</div>'}
function signout(){return '<div style="margin-top:8px"><button class="btn sm" id="signout">Sign out</button> <a href="index.html" style="margin-left:10px">Home</a></div>'}
function render(){
  var tb=$("#tabs"),app=$("#app");
  $("#sub").textContent=ROLE==="staff"?"Record purchases and payments, and see who owes the canteen.":ROLE==="admin"?"Add credit, manage students and set up online payments.":"See what is owed, what was paid, and how to pay.";
  if(ROLE==="students"){tb.style.display="flex";tb.innerHTML='<button role="tab" data-v="student" aria-selected="'+(state.view==="student")+'">Student</button><button role="tab" data-v="parent" aria-selected="'+(state.view==="parent")+'">Parent</button>'}else tb.style.display="none";
  if(!cfg.apiKey||cfg.apiKey.indexOf("PASTE")===0){app.innerHTML='<div class="card"><h2>Almost there</h2><p class="sub">Open firebase-config.js and paste in your Firebase settings. The README explains how.</p></div>';return}
  if(ROLE==="students"){app.innerHTML=!authReady?'<p class="empty">Loading…</p>':state.view==="parent"?parent():student();return}
  if(!authReady){app.innerHTML='<p class="empty">Loading…</p>';return}
  if(!ME){app.innerHTML=loginCard();return}
  if(!ME.role){app.innerHTML='<div class="card"><h2>Waiting for approval</h2><p class="sub">This account ('+esc(ME.email)+') isn’t set up as canteen staff yet. Tap Request access, and the admin will see your request on the admin page. After it’s approved, sign out and sign in again.</p><button class="btn acc" id="reqaccess">Request access</button>'+msgHTML()+'</div>'+signout();return}
  if(ROLE==="admin"&&ME.role!=="admin"){app.innerHTML='<div class="card"><h2>Admins only</h2><p class="sub">This page is for the admin. Use the canteen staff page instead.</p></div>'+signout();return}
  app.innerHTML=(connected?(ROLE==="staff"?staff():admin()):'<p class="empty">Loading records…</p>')+signout();
}
document.addEventListener("click",function(e){
  var t=e.target.closest("button");if(!t)return;var d=t.dataset;
  if(d.pick!==undefined){var pf=d.pf;if(pf==="stu"||pf==="astu"){state.sid=d.pick;state.cart={}}else if(pf==="me"){state.who.student=d.pick;saveWho()}else if(pf==="par"){state.who.parent=d.pick;saveWho()}return render()}
  if(d.v){state.view=d.v;return render()}
  if(t.id==="login"){var em=$("#em").value.trim(),pw=$("#pw").value;state.emailText=em;if(!em||!pw)return note("err","Enter your email and password.");state.codeMsg=null;auth.signInWithEmailAndPassword(em,pw).catch(function(e){note("err",authErr(e))});return}
  if(t.id==="signup"){var e1=$("#em").value.trim(),p1=$("#pw").value;state.emailText=e1;if(!e1||!p1)return note("err","Enter your email and a password.");auth.createUserWithEmailAndPassword(e1,p1).then(function(c){return c.user.sendEmailVerification()}).catch(function(e){note("err",authErr(e))});return}
  if(t.id==="reset"){var e2=$("#em").value.trim();state.emailText=e2;if(!e2)return note("err","Type your email first, then tap Forgot password.");auth.sendPasswordResetEmail(e2).then(function(){note("ok","We sent a password reset link to "+e2+".")}).catch(function(e){note("err",authErr(e))});return}
  if(t.id==="resend"){U.sendEmailVerification().then(function(){note("ok","Sent again. Check your inbox and spam folder.")}).catch(function(e){note("err",authErr(e))});return}
  if(t.id==="verified"){auth.currentUser.reload().then(function(){return auth.currentUser.getIdToken(true)}).then(function(){U=auth.currentUser;if(U.emailVerified){state.codeMsg=null;watchMine(U.email);render()}else note("err","Not verified yet. Open the link in the email first, then try again.")}).catch(function(e){note("err",authErr(e))});return}
  if(t.id==="logout"){auth.signOut();return}
  if(t.id==="reqaccess"){db.collection("staffRequests").doc(ME.uid).set({email:ME.email,ts:Date.now()}).then(function(){note("ok","Request sent. Ask the admin to approve it.")}).catch(fail);return}
  if(d.appr){var ae=d.em;db.collection("staff").doc(d.appr).set({role:"staff",email:ae}).then(function(){return db.collection("staffRequests").doc(d.appr).delete()}).then(function(){toast("Approved "+ae)}).catch(fail);return}
  if(d.rej){db.collection("staffRequests").doc(d.rej).delete().catch(fail);return}
  if(d.rmstaff){db.collection("staff").doc(d.rmstaff).delete().then(function(){toast("Removed")}).catch(fail);return}
  if(t.id==="signout"){auth.signOut();return}
  if(d.p!==undefined){state.cart[d.p]=(state.cart[d.p]||0)+1;return render()}
  if(d.m!==undefined){state.cart[d.m]=Math.max(0,(state.cart[d.m]||0)-1);return render()}
  if(t.id==="sale"||t.id==="buy"){var tot=cartTotal();if(!tot)return;var sid=cur(),items=cartItems(),paid=t.id==="sale";state.cart={};render();record(sid,paid?"sale":"purchase",items,tot).then(function(){toast(paid?"Paid and recorded: "+peso(tot):"Purchase recorded: "+peso(tot))});return}
  if(t.id==="undo"){undoLast(cur()).then(function(){toast("Removed the last entry")});return}
  if(t.id==="adj"){var nv=parseFloat($("#nb").value),why=$("#why").value.trim();if(!(nv>0))return toast("Enter an amount greater than zero.");var s0=cur();record(s0,"topup",why?"Credit added: "+why:"Credit added",nv).then(function(){toast(peso(nv)+" added to "+nameOf(s0).split(" ")[0]+"’s credit")});return}
  if(d.rec){var rs=d.rec,amt=parseFloat($("#pp-"+rs).value),o=bal(rs);if(!(amt>0))return toast("Enter an amount greater than zero.");if(amt>o)return toast("That’s more than the "+peso(o)+" owed.");record(rs,"payment","Paid what they owed",amt).then(function(){toast("Payment recorded: "+peso(amt))});return}
  if(d.del!==undefined){var gone=PRODUCTS.splice(+d.del,1)[0];state.cart={};state.menuOpen=true;saveMenu();render();return toast("Removed "+gone.n)}
  if(t.id==="addprod"){var nn=$("#newn").value.trim(),np=parseFloat($("#newp").value);if(!nn)return toast("Enter the item name.");if(!(np>=0))return toast("Enter a price.");PRODUCTS.push({n:nn,p:np});state.cart={};state.menuOpen=true;saveMenu();render();return toast("Added "+nn)}
  if(d.sdel){var sd=S(d.sdel);if(!sd)return;if(bal(sd.id)>0)return toast(sd.name+" still owes "+peso(bal(sd.id))+". Record the payment first.");db.collection("students").doc(sd.id).delete().then(function(){toast("Removed "+sd.name)}).catch(fail);return}
  if(t.id==="sadd"){var a1=$("#sn").value.trim(),a2=$("#sg").value.trim(),a3=$("#sp").value.trim(),a4=$("#se").value.trim().toLowerCase(),a5=$("#spe").value.trim().toLowerCase();if(!a1)return toast("Enter the student’s name.");db.collection("students").doc(genCode()).set({name:a1,grade:a2,parent:a3,email:a4,parentEmail:a5,owed:0,wallet:0,log:[]}).then(function(){toast("Added "+a1)}).catch(fail);return}
  if(d.qrrm){var qm=d.qrrm;wr("qr/"+qm,{img:"",note:(QR[qm]||{}).note||""});return toast(qm+" QR code removed")}
});
document.addEventListener("change",function(e){
  var el=e.target,d=el.dataset;
  if(el.id==="stu"||el.id==="astu"){state.sid=el.value;state.cart={};return render()}
  if(el.id==="me"){state.who.student=el.value;saveWho();return render()}
  if(el.id==="par"){state.who.parent=el.value;saveWho();return render()}
  if(d.pn!==undefined){var nm=el.value.trim();if(!nm){toast("The name can’t be empty.");return render()}PRODUCTS[+d.pn].n=nm;saveMenu();return toast("Menu updated")}
  if(d.pp!==undefined){var pv=parseFloat(el.value);if(!(pv>=0)){toast("Enter a valid price.");return render()}PRODUCTS[+d.pp].p=pv;saveMenu();return toast("Price updated")}
  var sf=d.sn!==undefined?["name",d.sn]:d.sg!==undefined?["grade",d.sg]:d.sp!==undefined?["parent",d.sp]:d.se!==undefined?["email",d.se]:d.spe!==undefined?["parentEmail",d.spe]:null;
  if(sf){var v=el.value.trim();if(sf[0]==="email"||sf[0]==="parentEmail")v=v.toLowerCase();if(sf[0]==="name"&&!v){toast("The name can’t be empty.");return render()}var u={};u[sf[0]]=v;db.collection("students").doc(sf[1]).update(u).then(function(){toast("Saved")}).catch(fail);return}
  if(el.type==="file"&&el.id.indexOf("qrf-")===0){var fm=el.id.slice(4),ff=el.files[0];if(ff)loadQR(ff,function(img){wr("qr/"+fm,{img:img,note:(QR[fm]||{}).note||""});toast(fm+" QR code saved")});return}
  if(d.qrnote){var m2=d.qrnote;wr("qr/"+m2,{img:(QR[m2]||{}).img||"",note:el.value.trim()});return toast("Saved")}
});
document.addEventListener("input",function(e){var el=e.target;if(!el.dataset||!el.dataset.pkq)return;
  var pid=el.dataset.pkq,terms=el.value.trim().toLowerCase().split(/\s+/).filter(Boolean),list=$("#"+pid+"-list");
  if(!terms.length){list.innerHTML="";return}
  var m=(PK[pid]||[]).filter(function(i){var h=(i.label+" "+(i.sub||"")).toLowerCase();return terms.every(function(w){return h.indexOf(w)>=0})}).slice(0,8);
  list.innerHTML=m.length?m.map(function(i){return '<button type="button" class="pkopt" data-pick="'+esc(i.id)+'" data-pf="'+pid+'">'+esc(i.label)+(i.sub?'<small>'+esc(i.sub)+'</small>':'')+'</button>'}).join(""):'<p class="empty" style="margin:6px 0 0">No match. Check the spelling.</p>'});
document.addEventListener("toggle",function(e){if(e.target.id==="menu")state.menuOpen=e.target.open},true);
render();
if(cfg.apiKey&&cfg.apiKey.indexOf("PASTE")!==0){
  firebase.initializeApp(cfg);db=firebase.firestore();
  listenQR();
  auth=firebase.auth();
  auth.onAuthStateChanged(function(u){
    authReady=true;U=u;state.codeMsg=null;
    if(ROLE==="students"){unwatch();if(u&&u.emailVerified)watchMine(u.email);render();return}
    if(!u){ME=null;render();return}
    db.collection("staff").doc(u.uid).get().then(function(sd){ME={uid:u.uid,email:u.email,role:sd.exists?(sd.data().role||"staff"):null};if(ME.role)startStaff();render()}).catch(function(){ME={uid:u.uid,email:u.email,role:null};render()});
  });
}
})();
