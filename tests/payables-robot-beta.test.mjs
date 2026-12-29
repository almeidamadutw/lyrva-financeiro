import assert from "node:assert/strict";
import { beforeEach, test } from "node:test";
import { createClient } from "@supabase/supabase-js";
import { createBetaWorkspace } from "../lib/supabase/support-beta.ts";
import * as XLSX from "xlsx";
import { readSorocabaExport, reportPeriod } from "../lib/payables-robot.ts";
import { BillReportError } from "../lib/payables-robot-source.ts";
import { createPayablesBeta } from "../lib/supabase/payables-beta.ts";
import { createPayablesRobotBeta } from "../lib/supabase/payables-robot-beta.ts";

const today = "2026-12-28";
const scope = { p_month:"2026-12-01", p_unit_code:"sorocaba" };
const salto = { ...scope, p_unit_code:"salto_de_pirapora" };
const minute = 60000;

beforeEach(t => {
  t.mock.timers.enable({ apis:["Date","setTimeout"], now:Date.parse(today + "T15:00:00Z") });
  const network = t.mock.method(globalThis,"fetch",() => { throw Error("Rede desativada"); });
  t.after(() => assert.equal(network.mock.callCount(),0));
});

async function read(api,args = scope,date = today) {
  const response = api(args,date);
  assert.equal(response.status,200);
  return (await response.json()).units[0];
}

test("o ciclo manual inclui, atualiza, baixa e repete sem alterar Salto, caixa, previsão ou compras",async () => {
  const api = createPayablesBeta(), robot = createPayablesRobotBeta(api);
  const before = await read(api), other = await read(api,salto);
  const { position, imports, ...unchanged } = before;
  const covered = position.items.filter(row => row.due.startsWith("2026-12")).length;
  const expected = [
    [200000,1,0,0,1], [150000,0,1,0,2], [0,0,0,1,3], [0,0,0,0,3],
  ];
  for (const [i,[balance,added,changed,removed,writes]] of expected.entries()) {
    await robot.run();
    const state = robot.getSnapshot();
    assert.equal(state.successes,i + 1);
    assert.equal(state.history[0].automatic,false);
    assert.deepEqual(state.history[0].counts,{ added, changed, removed, unchanged:covered });
    const { position:saved, imports:receipts, ...rest } = await read(api);
    assert.deepEqual(rest,unchanged);
    assert.equal(saved.actor,"Automação · Beta");
    assert.equal(saved.revision,position.revision + writes);
    assert.equal(receipts.length,imports.length + writes);
    const pilot = saved.items.filter(row => row.supplier === "Dental Piloto Beta");
    assert.deepEqual(pilot.map(row => row.cents),balance ? [balance] : []);
    assert.deepEqual(saved.items.filter(row => row.supplier !== "Dental Piloto Beta"),position.items);
  }
  const p_change = { action:"position", revision:other.position.revision, items:position.items };
  assert.equal(api({ ...salto,p_change },today,"robot").status,403);
  assert.equal(api({ ...salto,p_unit_code:null,p_change },today,"robot").status,403);
  assert.deepEqual(await read(api,salto),other);
  assert.deepEqual(await read(createPayablesBeta()),before);
});

test("cada falha pausa o agendamento e preserva a posição, os recibos e a última leitura válida",async t => {
  const api = createPayablesBeta(), robot = createPayablesRobotBeta(api);
  await robot.run();
  const saved = await read(api), last = robot.getSnapshot().lastSuccess;
  for (const [scenario,pattern] of [
    ["missing",/ausente/], ["duplicate",/duplicidade/], ["balance",/Saldo em aberto/],
    ["unit",/unidade/], ["expired",/expirada/],
  ]) {
    robot.schedule(15);
    await robot.run(scenario);
    const state = robot.getSnapshot();
    assert.match(state.history[0].message,pattern);
    assert.equal(state.history[0].counts,undefined);
    assert.equal(state.running,false);
    assert.equal(state.minutes,0);
    assert.equal(state.next,null);
    assert.equal(state.lastSuccess,last);
    assert.equal(state.successes,1);
    t.mock.timers.tick(15 * minute);
    assert.equal(robot.getSnapshot(),state);
    const unit = await read(api);
    assert.deepEqual(unit.position,saved.position);
    assert.deepEqual(unit.imports,saved.imports);
  }
  await robot.run();
  assert.equal(robot.getSnapshot().history[0].counts.changed,1);
  for (let i = 0; i < 8; i++) await robot.run("expired");
  assert.equal(robot.getSnapshot().history.length,10);
});

test("uma edição concorrente ganha do robô sem sobrescrita nem tentativa em paralelo",async () => {
  const api = createPayablesBeta(), robot = createPayablesRobotBeta(api);
  const { position } = await read(api);
  robot.schedule(1);
  const pending = robot.run();
  assert.equal(robot.getSnapshot().running,true);
  const concurrent = robot.run();
  const items = position.items.map((row,i) => i ? row : { ...row,cents:12345 });
  const saved = await read(api,{ ...scope,p_change:{ action:"position", revision:position.revision, items } });
  await Promise.all([pending,concurrent]);
  assert.deepEqual(await read(api),saved);
  const state = robot.getSnapshot();
  assert.equal(state.history.length,1);
  assert.match(state.history[0].message,/lista mudou/i);
  assert.equal(state.successes,0);
  assert.equal(state.next,null);
  assert.equal(state.minutes,0);
});

test("o relatório simulado é independente da lista importada manualmente",async () => {
  const api = createPayablesBeta(), robot = createPayablesRobotBeta(api);
  const { position } = await read(api);
  const manual = { ...position.items[0], id:"BETA-MANUAL" };
  const p_change = { action:"position",revision:position.revision,items:[...position.items,manual] };
  const saved = await read(api,{ ...scope,p_change });
  await robot.run();
  assert.match(robot.getSnapshot().history[0].message,/ausente/);
  assert.deepEqual(await read(api),saved);
});

test("o relógio do beta dispara só no intervalo escolhido e reagenda após concluir",async t => {
  const api = createPayablesBeta(), robot = createPayablesRobotBeta(api);
  robot.schedule(1);
  robot.schedule(15);
  robot.schedule(2);
  assert.equal(robot.getSnapshot().next,Date.now() + 15 * minute);
  t.mock.timers.tick(15 * minute - 1);
  assert.equal(robot.getSnapshot().running,false);
  assert.equal(robot.getSnapshot().history.length,0);
  const done = new Promise(resolve => {
    const off = robot.subscribe(() => {
      if (robot.getSnapshot().history.length) { off(); resolve(); }
    });
  });
  t.mock.timers.tick(1);
  assert.equal(robot.getSnapshot().running,true);
  assert.equal(robot.getSnapshot().next,null);
  await done;
  const state = robot.getSnapshot();
  assert.equal(state.history[0].automatic,true);
  assert.equal(state.successes,1);
  assert.equal(state.next,Date.now() + 15 * minute);
  robot.schedule(60);
  assert.equal(robot.getSnapshot().next,Date.now() + 60 * minute);
  robot.stop();
  t.mock.timers.tick(60 * minute);
  assert.equal(robot.getSnapshot().next,null);
  assert.equal(robot.getSnapshot().running,false);
  assert.equal(robot.getSnapshot().history.length,1);
});

test("interromper a execução ou virar o dia em São Paulo impede uma gravação tardia",async t => {
  const api = createPayablesBeta(), robot = createPayablesRobotBeta(api);
  const before = await read(api);
  robot.schedule(1);
  const pending = robot.run();
  robot.stop();
  await pending;
  assert.deepEqual(await read(api),before);
  assert.equal(robot.getSnapshot().history.length,0);
  t.mock.timers.setTime(Date.parse("2026-12-29T02:59:59Z"));
  const acrossMidnight = robot.run();
  t.mock.timers.tick(1000);
  await acrossMidnight;
  assert.match(robot.getSnapshot().history[0].message,/dia mudou/);
  assert.deepEqual((await read(api)).position,before.position);
});

test("a virada do mês reinicia o ciclo e preserva as parcelas do mês anterior",async t => {
  const api = createPayablesBeta(), robot = createPayablesRobotBeta(api);
  await robot.run();
  const december = (await read(api)).position.items.filter(row => row.due < "2027-01-01");
  t.mock.timers.setTime(Date.parse("2027-01-01T03:00:00Z"));
  await robot.run();
  const state = robot.getSnapshot();
  assert.equal(state.month,"2027-01-01");
  assert.equal(state.history[0].counts.added,1);
  const january = await read(api,{ ...scope,p_month:state.month },state.month);
  assert.deepEqual(january.position.items.filter(row => row.due < state.month),december);
  assert.ok(january.position.items.some(row => row.due === "2027-01-31" && row.cents === 200000));
});

test("erros internos e respostas de outra unidade não expõem dados nem gravam posições",async () => {
  const api = createPayablesBeta();
  const before = await read(api);
  for (const wrong of [
    () => api(salto,today),
    () => { throw Error("mensagem reservada"); },
    (args,day,actor) => actor ? new Response("mensagem reservada",{status:500}) : api(args,day),
  ]) {
    const robot = createPayablesRobotBeta(wrong);
    await robot.run();
    const state = robot.getSnapshot();
    assert.equal(state.successes,0);
    assert.match(state.history[0].message,/Falha ao validar/);
    assert.doesNotMatch(state.history[0].message,/reservada/);
    assert.deepEqual(await read(api),before);
  }
});

function report(...rows) {
  const book = XLSX.utils.book_new();
  const header = ["Unidade","ID do título","Fornecedor","Vencimento","Saldo em aberto","Situação"];
  XLSX.utils.book_append_sheet(book,XLSX.utils.aoa_to_sheet([header,...rows]),"Sorocaba");
  const bytes = XLSX.write(book,{bookType:"xlsx",type:"buffer",compression:true});
  return { ...reportPeriod(today),bytes };
}

test("valida datas e exige o mês completo, inclusive fevereiro bissexto",async () => {
  assert.deepEqual(reportPeriod("2028-02-09"),{from:"2028-02-01",to:"2028-02-29"});
  assert.deepEqual(reportPeriod(today),{from:"2026-12-01",to:"2026-12-31"});
  for (const day of ["2026-02-29","1989-12-31","2101-01-01","2026-13-01"]) {
    assert.throws(() => reportPeriod(day),BillReportError);
  }
  const period = reportPeriod(today);
  for (const bytes of [new Uint8Array(),new Uint8Array(2 * 1024 * 1024 + 1)]) {
    await assert.rejects(readSorocabaExport([],{...period,bytes},today),/2 MB/);
  }
  for (const partial of [{from:"2026-12-02"},{to:"2026-12-30"}]) {
    await assert.rejects(readSorocabaExport([],{ ...period,...partial,bytes:new Uint8Array() },today),/mês atual inteiro/);
  }
});

test("baixa exige vínculo com o fornecedor e vencimento anteriores, dentro da janela consultada",async () => {
  const api = createPayablesBeta();
  const [old] = (await read(api)).position.items;
  const paid = ["Sorocaba",old.id,old.supplier,old.due,0,"Pago"];
  const added = ["Sorocaba","NOVA","Outro fornecedor","2026-12-31",80,"Em aberto"];
  const parse = (...rows) => readSorocabaExport([old],report(added,...rows),today);
  for (const invalid of [
    paid.with(2,"Fornecedor divergente"),paid.with(3,"2026-12-05"),
    paid.with(3,"2026-11-30"),paid.with(1,"DESCONHECIDA").with(3,"2027-01-01"),
  ]) await assert.rejects(parse(invalid),/vencimento da baixa/);
  await assert.rejects(parse(),/ausente/);
  for (const status of ["Pago","Cancelado"]) {
    const result = await parse(paid.with(5,status));
    assert.equal(result.removed,1);
    assert.deepEqual(result.items.map(row => row.id),["NOVA"]);
  }
  assert.deepEqual((await read(api)).position.items[0],old);
});

test("a tela de contas recebe o resultado do robô só na sessão beta que o executou",async () => {
  const first = createBetaWorkspace(), second = createBetaWorkspace();
  const list = async workspace => {
    const client = createClient("https://beta.lyvra.invalid","beta",{
      global:{fetch:workspace.betaFetch}, accessToken:async () => null,
    });
    const { data,error } = await client.rpc("accounts_payable",{ p_month:scope.p_month });
    assert.equal(error,null);
    return data.units.map(u => u.position);
  };
  const before = await list(first);
  await first.robot.run();
  const [sorocaba,salto] = await list(first);
  assert.equal(sorocaba.revision,before[0].revision+1);
  assert.equal(sorocaba.items.at(-1).supplier,"Dental Piloto Beta");
  assert.deepEqual(salto,before[1]);
  assert.deepEqual(await list(second),before);
  assert.equal(second.robot.getSnapshot().history.length,0);
});

test("Salto tem ciclo isolado, bloqueia unidade trocada e não sobrescreve Sorocaba",async()=>{
  const api = createPayablesBeta(), sal = createPayablesRobotBeta(api,"salto_de_pirapora");
  const original = await read(api), other = await read(api,salto);
  await sal.run("unit");
  assert.match(sal.getSnapshot().history[0].message,/unidade/i);
  assert.deepEqual(await read(api,salto),other);
  for (const balance of [200000,150000,0,0]) {
    await sal.run();
    const saved = await read(api,salto);
    assert.equal(saved.position.actor,"Automação · Beta");
    const target = saved.position.items.filter(i=>i.supplier==="Dental Salto Beta");
    assert.deepEqual(target.map(i=>i.cents),balance?[balance]:[]);
    assert.ok(saved.position.items.every(i=>i.id.startsWith("SAL-")));
    assert.deepEqual(await read(api),original);
  }
  assert.equal(sal.getSnapshot().successes,4);
  assert.equal((await read(api,salto)).position.revision,other.position.revision+3);
  const change = {action:"position",revision:1,items:other.position.items};
  assert.equal(api({...scope,p_change:change},today,"salto-robot").status,403);
  assert.equal(api({...scope,p_unit_code:null,p_change:change},today,"salto-robot").status,403);
  const {robot,saltoRobot}=createBetaWorkspace();
  robot.schedule(15);
  saltoRobot.schedule(1);
  await saltoRobot.run("expired");
  assert.equal(saltoRobot.getSnapshot().minutes,0);
  assert.equal(robot.getSnapshot().minutes,15);
  assert.equal(robot.getSnapshot().history.length,0);
  robot.stop();
  await Promise.all([robot.run(),saltoRobot.run()]);
  assert.match(robot.getSnapshot().history[0].message,/Dental Piloto Beta/);
  assert.match(saltoRobot.getSnapshot().history[0].message,/Dental Salto Beta/);
});
