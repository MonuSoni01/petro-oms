/* Common navigation for OMS and visit modules. */
(function(){
'use strict';
const links=[['/admin-dashboard.html','fa-chart-line','Dashboard'],['/orders/orders.html','fa-list','Orders'],['/users/users.html','fa-users','Customers & Parties'],['/dashboard/sales.html','fa-chart-column','Product Sales'],['/visits/all-visit.html','fa-location-dot','Visit Records'],['/visits/dashboard.html','fa-chart-pie','Visit Performance'],['/team.html','fa-user-gear','Users & Team'],['/activity.html','fa-clock-rotate-left','Activity Logs']];
const admin=()=>localStorage.getItem('adminStatus')==='active'&&!!localStorage.getItem('adminEmail')&&['admin','super_admin','manager'].includes(localStorage.getItem('adminRole'));
const sales=()=>localStorage.getItem('user_role')==='sales'&&!!(localStorage.getItem('loggedSalesman')||localStorage.getItem('salesman'))&&!!localStorage.getItem('loginTime');
window.PetroSession={admin,sales,name:()=>localStorage.getItem('loggedSalesman')||localStorage.getItem('salesman')||localStorage.getItem('adminName')||'',async logout(){
  try{if(window.PetroActivity)await PetroActivity.logout();}catch(_){}
  try{if(window.firebase?.auth&&firebase.apps?.length&&firebase.auth().currentUser)await firebase.auth().signOut();}catch(_){}
  try{await window.PetroReads?.invalidate();if(window.PetroSalesVisits)PetroSalesVisits.invalidate();else ['petro_sales_visit_history_v3','petro_customer_directory_v1','petro_visit_customer_index_v4'].forEach(k=>localStorage.removeItem(k));}catch(_){}
  try{indexedDB.deleteDatabase('petro_erp_visit_store_v1');localStorage.removeItem('petro_visit_media_v1');localStorage.removeItem('petro_visit_team_v1');}catch(_){}
  try{Object.keys(localStorage).filter(k=>k.startsWith('petro_admin_visits_v1')).forEach(k=>localStorage.removeItem(k));}catch(_){}
  ['adminUid','adminEmail','adminName','adminRole','adminRawRole','adminStatus','adminDocId','loggedAdmin','user_email','firebaseAuthLogin','erp_role','user_role','user_name','salesman','loggedSalesman','prefix','salesmanPrefix','loginTime','sessionExpiresAt'].forEach(k=>localStorage.removeItem(k));
  ['salesLoginStatus','salesUserEmail','salesUserRole','salesLoginDocId'].forEach(k=>sessionStorage.removeItem(k));
  location.replace('/index.html');
}};
const adminOnly=['/admin-dashboard.html','/orders/orders.html','/users/users.html','/dashboard/sales.html','/team.html','/activity.html','/admin-profile.html'];
if(adminOnly.includes(location.pathname)&&!admin()){
  document.documentElement.style.display='none';location.replace('/index.html');
}
/* Editing an order needs a signed-in admin or salesman. */
if(location.pathname==='/orders/edit-order.html'&&!admin()&&!sales()){
  document.documentElement.style.display='none';location.replace('/index.html');
}
/* v5: one admin shell (sidebar + top bar + profile menu) on every admin page */
const shellPages=adminOnly.concat(['/visits/all-visit.html','/visits/dashboard.html']);
if(admin()&&shellPages.includes(location.pathname)){
  const l=document.createElement('link');l.rel='stylesheet';l.href='/css/petro-admin-shell.css?v=20261230.1';(document.head||document.documentElement).appendChild(l);
  const f=document.createElement('link');f.rel='stylesheet';f.href='https://fonts.googleapis.com/css2?family=Poppins:wght@400;500;600;700;800&display=swap';(document.head||document.documentElement).appendChild(f);
  const s=document.createElement('script');s.src='/js/petro-admin-shell.js?v=20261230.1';(document.head||document.documentElement).appendChild(s);
}
function mount(){
 if(!admin())return;
 let menu=document.querySelector('#sidebar .sidebar-menu');
 if(menu&&!menu.querySelector('[data-petro-visit]')){
  const before=[...menu.children].find(e=>/log\s*out/i.test(e.textContent));
  if(before){before.removeAttribute('onclick');before.onclick=()=>PetroSession.logout();}
  for(const [href,icon,label] of links.slice(4,6)){const li=document.createElement('li');li.dataset.petroVisit='1';li.innerHTML='<i class="fa-solid '+icon+'"></i> '+label;li.onclick=()=>location.href=href;menu.insertBefore(li,before||null);}
 }
 if(location.pathname.startsWith('/visits/')&&document.querySelector('.sidebar .sidebar-menu')){
  menu=document.querySelector('.sidebar .sidebar-menu');menu.innerHTML='';
  links.forEach(([href,icon,label])=>{const a=document.createElement('a');a.href=href;a.className=location.pathname===href?'active':'';a.innerHTML='<i class="fa-solid '+icon+'"></i> '+label;menu.append(a);});
  const a=document.createElement('a');a.href='/visits/index.html';a.innerHTML='<i class="fa-solid fa-plus"></i> Create Visit';menu.append(a);
  const sidebar=document.querySelector('.sidebar');
  const control=document.createElement('button');control.type='button';control.className='petro-visit-menu-toggle';control.textContent='☰ Menu';control.setAttribute('aria-expanded','false');
  control.onclick=()=>{const open=sidebar.classList.toggle('active');control.setAttribute('aria-expanded',String(open));};
  document.body.append(control);
  const style=document.createElement('style');style.textContent='.petro-visit-menu-toggle{display:none}.sidebar-menu{overflow:auto}.sidebar .logo{flex-shrink:0}@media(max-width:992px){.petro-visit-menu-toggle{display:block;position:fixed;top:8px;right:8px;z-index:1101;border:1px solid #d8e6e5;border-radius:8px;background:#fff;color:#108082;padding:7px 10px;font-weight:700}.sidebar.active{left:0!important}}';document.head.append(style);
  const b=document.createElement('a');b.href='#';b.innerHTML='<i class="fa-solid fa-right-from-bracket"></i> Log Out';b.onclick=e=>{e.preventDefault();PetroSession.logout();};menu.append(b);
 }
}
if(document.readyState==='loading')document.addEventListener('DOMContentLoaded',mount);else mount();
})();
