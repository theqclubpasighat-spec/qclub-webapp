import {readFileSync} from 'node:fs';
import vm from 'node:vm';
import assert from 'node:assert/strict';
const source=readFileSync(new URL('../src/App.jsx',import.meta.url),'utf8');
const retry=source.match(/function retryPath\(\) \{[\s\S]*?\n\}/)[0];
const contextExpr=source.match(/const paymentContext = (String\([\s\S]*?\)\.toLowerCase\(\));/)[1];
const stale={qclub_payment_context:'shop',qclub_retry_path:'/shop',qclub_shop_total:'500'};
function evaluate(context,search=''){
 const sandbox={trustedPayment:context?{context}:null,trustedTags:{},location:{search},URLSearchParams,localStorage:{getItem:k=>stale[k]||null},encodeURIComponent};
 vm.createContext(sandbox);
 return vm.runInContext('const paymentContext = '+contextExpr+';'+retry+';retryPath()',sandbox);
}
assert.equal(evaluate('break_challenge'),'/break-challenge.html');
assert.equal(evaluate(null,'?context=break_challenge'),'/break-challenge.html');
assert.equal(evaluate('food','?context=break_challenge'),'/food?retry=1');
for(const [context,path] of [['shop','/shop'],['food','/food?retry=1'],['membership','/membership'],['booking','/book'],['tournament','/tournament-register']]) assert.equal(evaluate(context),path);
const handlers=[...source.matchAll(/disabled=\{(!trustedPayment\?\.context[^}]+)\} onClick=\{\(\) => \{ (const path = retryPath\(\);[^}]+) \}\}/g)];
assert.equal(handlers.length,2,'checking and failed buttons both covered');
for(const [,disabled,body] of handlers){
 for(const context of [null,'break_challenge','shop']){
  const sandbox={trustedPayment:context?{context}:null,trustedTags:{},location:{search:''},URLSearchParams,retryPath:()=>context==='break_challenge'?'/break-challenge.html':'/shop',window:{location:{assign:p=>sandbox.assigned=p}},navigate:p=>sandbox.navigated=p};
  vm.createContext(sandbox);
  assert.equal(vm.runInContext(disabled,sandbox),context===null);
  vm.runInContext(body,sandbox);
  if(context==='break_challenge') assert.equal(sandbox.assigned,'/break-challenge.html');
  if(context==='shop') assert.equal(sandbox.navigated,'/shop');
 }
}
assert.ok(source.includes('Break Challenge Registration Confirmed'));
console.log('PASS: challenge retry, stale shop state, trusted-context priority, 5 existing flows, both retry buttons, full-page navigation and success branch');
