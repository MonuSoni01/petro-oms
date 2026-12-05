/* Same OMS login, no second credential store. */
(function(){
  'use strict';
  const admin=window.PetroSession?.admin(), sales=window.PetroSession?.sales();
  const page=location.pathname.split('/').pop()||'index.html';
  const staffPage=['index.html','today.html'].includes(page);
  if(!admin&&!(sales&&staffPage)){
    document.documentElement.style.display='none';
    location.replace('/index.html');
    return;
  }
  window.logoutUser=()=>PetroSession.logout();
  if(admin){
    // Compatibility for the legacy visit client, sourced from the OMS session only.
    sessionStorage.setItem('salesLoginStatus','true');
    sessionStorage.setItem('salesUserRole',localStorage.getItem('adminRole')==='manager'?'manager':'admin');
    sessionStorage.setItem('salesUserEmail',localStorage.getItem('adminEmail')||'');
  }
})();
