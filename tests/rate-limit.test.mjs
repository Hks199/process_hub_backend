import test from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import { createRateLimits } from '../dist/middleware/rate-limit.js';

async function withServer(fn) {
 const app=express();
 const limits=createRateLimits({windowMs:60000,perimeter:30,unauthenticated:3,user:2,login:2});
 app.use('/api',limits.perimeterLimit);
 app.use('/api/auth/login',limits.loginLimit,(_req,res)=>res.json({ok:true}));
 app.use('/api/installer',limits.apiLimit,(_req,res)=>res.json({ok:true}));
 app.use('/api',(req,res,next)=>{
   const user=req.get('X-Test-User');
   if(user==='alice'||user==='bob'){req.actor={id:user};return next()}
   limits.apiLimit(req,res,()=>res.status(401).json({error:'Authentication required'}));
 });
 app.use('/api',limits.userLimit,(_req,res)=>res.json({ok:true}));
 const server=await new Promise(resolve=>{const s=app.listen(0,'127.0.0.1',()=>resolve(s))});
 try{await fn(`http://127.0.0.1:${server.address().port}`)}finally{await new Promise((resolve,reject)=>server.close(error=>error?reject(error):resolve()))}
}

test('authenticated users sharing an IP have independent budgets',async()=>withServer(async base=>{
 for(let i=0;i<2;i++)assert.equal((await fetch(base+'/api/me',{headers:{'X-Test-User':'alice'}})).status,200);
 const limited=await fetch(base+'/api/me',{headers:{'X-Test-User':'alice'}});assert.equal(limited.status,429);assert.match(limited.headers.get('retry-after'),/^\d+$/);
 assert.equal((await fetch(base+'/api/me',{headers:{'X-Test-User':'bob'}})).status,200);
}));
test('invalid credentials cannot bypass the unauthenticated IP budget',async()=>withServer(async base=>{
 for(let i=0;i<3;i++)assert.equal((await fetch(base+'/api/me',{headers:{'X-Test-User':'forged'}})).status,401);
 assert.equal((await fetch(base+'/api/me',{headers:{'X-Test-User':'forged'}})).status,429);
 assert.equal((await fetch(base+'/api/me',{headers:{'X-Test-User':'bob'}})).status,200);
}));
test('public installer and login routes retain separate IP safeguards',async()=>withServer(async base=>{
 for(let i=0;i<2;i++)assert.equal((await fetch(base+'/api/auth/login')).status,200);
 assert.equal((await fetch(base+'/api/auth/login')).status,429);
 for(let i=0;i<3;i++)assert.equal((await fetch(base+'/api/installer')).status,200);
 assert.equal((await fetch(base+'/api/installer')).status,429);
}));
test('the network-wide ceiling still applies across distinct users',async()=>{
 const limits=createRateLimits({windowMs:60000,perimeter:2,unauthenticated:3,user:2,login:2});
 const app=express();app.use(limits.perimeterLimit,(_req,res)=>res.sendStatus(200));
 const server=await new Promise(resolve=>{const s=app.listen(0,'127.0.0.1',()=>resolve(s))});
 try{const base=`http://127.0.0.1:${server.address().port}`;assert.equal((await fetch(base)).status,200);assert.equal((await fetch(base)).status,200);assert.equal((await fetch(base)).status,429)}finally{await new Promise(resolve=>server.close(resolve))}
});
