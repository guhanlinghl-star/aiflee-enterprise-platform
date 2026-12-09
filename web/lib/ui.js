// lib/ui —— 前端共用：登录、取数、错误提示（页面只调 API）。
export const TOKEN_KEY='aiflee.mtoken';
export async function apiLogin(userId){const r=await fetch('/api/platform/login',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({userId,password:'aiflee-'+userId})});const d=await r.json();if(!r.ok)throw new Error(d.error||'登录失败');localStorage.setItem(TOKEN_KEY,d.token);return d.token;}
