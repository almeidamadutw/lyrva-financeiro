import {test} from 'node:test';
import assert from 'node:assert/strict';
import {ensureNativeIdentity} from '../lib/hub-provision.ts';

const subject = 'cd5462de-7805-49d8-a1f3-f0bb7cf9a1a2';
const account = 'ab53d810-fd83-4c67-b35d-84b870bdcad1';
const person = {id:account, username:'ana@ceoclubhub', displayName:'Ana Silva'};
const grant = {app:'lyvra',subject,role:'membro',units:['salto'],provision:{kind:'new',area:'invoices'}};
const unitRows = [{id:2,code:'salto_de_pirapora'}];

function fixture() {
  const records = new Map();
  const calls = [];
  const client = {
    from() {return {select(){return this;},eq(){return {data:unitRows,error:null};}};},
    auth:{admin:{
      async getUserById(id) {
        const user=records.get(id);
        return {data:{user},error:user?null:{status:404,code:'user_not_found'}};
      },
      async createUser(input) {
        calls.push(input);
        const value={...input, app_metadata:input.app_metadata};
        records.set(input.id,value);
        return {data:{user:value},error:null};
      }
    }}
  };
  return {client,records,calls};
}

test('first launch creates one confirmed native identity and repeated launches reuse the exact binding',async()=>{
  const {client,calls}=fixture();
  const first=await ensureNativeIdentity(client,grant,person);
  assert.equal(first.id,subject);
  assert.equal(first.app_metadata.hub_account_id,account);
  assert.equal(calls[0].email_confirm,true);
  assert.equal('password' in calls[0],false);
  assert.equal(await ensureNativeIdentity(client,grant,person),first);
  assert.equal(calls.length,1);
});

test('a colliding historical UUID is never adopted for a new hire',async()=>{
  const {client,records,calls}=fixture();
  records.set(subject,{id:subject,app_metadata:{}});
  await assert.rejects(ensureNativeIdentity(client,grant,person),{status:409});
  assert.equal(calls.length,0);
});

test('invalid native scope fails before calling GoTrue',async()=>{
  const {client,calls}=fixture();
  await assert.rejects(ensureNativeIdentity(client,{...grant,units:['unidade-inexistente']},person),{status:403});
  assert.equal(calls.length,0);
});
