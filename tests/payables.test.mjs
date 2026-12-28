import { test } from "node:test";
import assert from "node:assert/strict";
import {
  atSP, charge, findText, flowFor, matchesDate, money, paidRows, payableReport,
  payableSchema, plus, rolledFlow, spDay, total, when,
} from "../lib/payables.ts";
import {
  classify, forecast, plus as sourcePlus, readPurchases,
} from "../supabase/functions/clinicorp-payables/parse.mjs";

const today = "2026-12-28";
const month = "2026-12-01";
const stamp = "2026-12-28T16:00:00Z";
const business = "101";
const summary = values => ({ ClinicId:101, From:month, To:today, values });
const credit = (id, extra = {}) => ({
  id, BusinessId:101, Type:"CREDIT", Open:"", Category:"Material clínico",
  AtomicDate:20261201, Amount:1.005, AP_Classification:"fixedCost", ...extra,
});
const costs = rows => classify(summary(rows), business, month, today);

test("classificação agrupa somente saídas pagas da unidade por dia, categoria e tipo, arredondando por título", () => {
  const groups = costs([
    credit(1), credit(2,{Category:"  Material   clínico  "}),
    credit(3,{AP_Classification:"variableCost",Amount:2.675}),
    credit(4,{AP_Classification:"other",Amount:13.14}),
    credit(5,{AtomicDate:"20261228",Amount:0.01}),
    credit(6,{Category:null}), credit(7,{Category:"   "}),
    credit(8,{Type:"DEBIT"}), credit(9,{BusinessId:202}), credit(10,{Open:"X"}),
  ]);
  const common = {day:month,category:"Material clínico",kind:"fixed",count:1,cents:101};
  assert.deepEqual(groups,[
    {...common,count:2,cents:202},
    {...common,kind:"variable",cents:268},
    {...common,kind:"unknown",cents:1314},
    {...common,day:today,cents:1},
    {...common,category:"Sem categoria",count:2,cents:202},
  ]);
  assert.deepEqual(costs([]),[]);
});

test("recusa resumos de outra unidade, períodos divergentes, dias inválidos, duplicatas e valores inseguros", () => {
  for (const extra of [{ClinicId:102},{From:today},{To:month},{values:null}]) {
    assert.throws(() => classify({...summary([]),...extra},business,month,today));
  }
  assert.throws(() => classify({...summary([]),From:today,To:month},business,today,month));
  assert.throws(() => costs([credit(1),credit(1,{Amount:21})]));
  for (const bad of [
    {id:0},{id:2.1},{Open:"?"},{Category:"a\u0001b"},{Category:"a".repeat(121)},
    {AtomicDate:20261229},{AtomicDate:20261130},{AtomicDate:20260229},
    ...[0,-1,0.001,Infinity,NaN,"1.00",1e13].map(Amount => ({Amount})),
  ]) assert.throws(() => costs([credit(1,bad)]));
});

const forecastRow = (month, input, output) =>
  ({month,in_forecast:input,out_forecast:output,BusinessId:101,ClinicId:"101"});
const dec = forecastRow("December",0.1,1.005);
const jan = forecastRow("January",2.675,4.125);
const jan30 = forecastRow("January",32.69,29.63);
const sample = forecast([jan,dec],[dec,jan30],today,business);

test("previsão de 30 dias atravessa a virada sem somar novamente a primeira semana", () => {
  assert.deepEqual(sample,{today,in7:278,out7:514,in30:3279,out30:3064});
  assert.deepEqual(forecast([dec],[dec,jan],"2026-12-14",business),
    {today:"2026-12-14",in7:10,out7:101,in30:278,out30:514});
  assert.deepEqual(forecast([jan],[jan],"2027-01-01",business),
    {today:"2027-01-01",in7:268,out7:413,in30:268,out30:413});
  const zero = forecastRow("January",0,0);
  assert.deepEqual(forecast([zero],[zero],"2027-01-01",business),
    {today:"2027-01-01",in7:0,out7:0,in30:0,out30:0});
});

test("null explícito afeta somente o indicador e a janela sem cobertura, inclusive na virada do ano", () => {
  for(const [key,source] of [["in7","in_forecast"],["out7","out_forecast"],["in30","in_forecast"],["out30","out_forecast"]]) {
    for(const index of [0,1]) {
      const week=[{...dec},{...jan}], full=[{...dec},{...jan30}];
      const rows=key.endsWith("7") ? week : full;
      rows[index][source]=null;
      assert.deepEqual(forecast(week,full,today,business),{...sample,[key]:null});
      delete rows[index][source];
      assert.throws(()=>forecast(week,full,today,business),/invalid_payload/);
    }
  }
  const empty=forecastRow("January",null,null);
  const incomplete=forecastRow("January",0,null);
  assert.deepEqual(forecast([empty],[incomplete],"2027-01-01",business),
    {today:"2027-01-01",in7:null,out7:null,in30:0,out30:null});
  assert.throws(()=>forecast([empty],[empty],"2027-01-01",business),/invalid_payload/);
  assert.throws(()=>forecast([dec,empty],[dec,empty],today,business),/invalid_payload/);
  for(const invalid of [-1,"1.00",NaN,Infinity,undefined]) {
    assert.throws(()=>forecast([{...dec,in_forecast:null},{...jan,in_forecast:invalid}],[dec,jan30],today,business));
  }
  assert.throws(()=>forecast([dec,jan],[dec,{...jan30,in_forecast:1,out_forecast:null}],today,business));
});

test("previsões incompletas, duplicadas, de outra unidade ou com valores inválidos são rejeitadas", () => {
  for (const bad of [[],[dec],[dec,dec],[dec,jan,jan],[dec,{...jan,month:"February"}],
    [dec,{...jan,BusinessId:202}],[dec,{...jan,ClinicId:202}],
    [dec,{...jan,in_forecast:undefined}],[dec,{...jan,out_forecast:-1}]]) {
    assert.throws(() => forecast(bad,[dec,jan30],today,business));
  }
  assert.throws(() => forecast([dec,jan],[],today,business));
  assert.throws(() => forecast([dec,jan],[dec],today,business));
  assert.throws(() => forecast([dec,jan],[jan30],today,business));
  for (const bad of [{in_forecast:"0"},{out_forecast:NaN},{in_forecast:2.50},{out_forecast:4.00}]) {
    assert.throws(() => forecast([dec,jan],[dec,{...jan30,...bad}],today,business));
  }
  assert.throws(() => forecast([dec,jan],[dec,{...jan30,in_forecast:9999999999999.99}],today,business));
});

const purchase = i => ({
  id:"00000000-0000-4000-8000-" + String(i).padStart(12,"0"),
  code:"PED/" + i, reference:i % 2 ? null : "NF-02.01", date:today,
  status:i % 2 ? "comprado" : "recebido",
});
const page = (items,more=false) => ({business,items,more});
const full = Array.from({length:200},(_,i) => purchase(i+1));

test("compras percorrem páginas completas pelo último UUID e devolvem somente as colunas permitidas", async () => {
  const cursors = [];
  const rows = await readPurchases(async after => {
    cursors.push(after);
    return after === null ? page(full,true) : page([{...purchase(201),extra:"descartar"}]);
  },business,today);
  assert.deepEqual(cursors,[null,full.at(-1).id]);
  assert.deepEqual(rows,[...full,purchase(201)]);
  assert.deepEqual(await readPurchases(async () => page([]),business,today),[]);
});

test("compras interrompem a leitura sem devolver parciais quando o cursor, a unidade ou o conteúdo diverge", async () => {
  const order = purchase(1);
  const invalid = [
    {...page([order]),business:"202"},page([order],true),page([order],1),
    page([...full,purchase(201)]),page([order,order]),page([purchase(2),order]),
    ...[{id:"1"},{code:""},{reference:"NF 123"},{date:"2026-12-29"},{date:"2026-02-29"},{status:"pago"}]
      .map(changes => page([{...order,...changes}])),
  ];
  for (const payload of invalid) {
    await assert.rejects(readPurchases(async () => payload,business,today),/invalid_payload/);
  }
  await assert.rejects(readPurchases(async after => after ? page([full.at(-1)]) : page(full,true),
    business,today),/invalid_payload/);
  let count = 0;
  await assert.rejects(readPurchases(async () =>
    page(Array.from({length:200},()=>purchase(++count)),true),business,today),/too_many_orders/);
  assert.equal(count,10000);
});

const paid = {day:month,category:"Materiais",cents:12300};
const unit = {
  code:"sorocaba",name:"Sorocaba",paidAt:stamp,paidError:false,through:today,
  paidRows:[paid],paidCents:12300,cashCents:-1000,costs:[{...paid,kind:"variable",count:1}],
  forecast:sample,forecastAt:stamp,forecastError:false,
  purchases:[],purchasesAt:null,purchasesError:false,position:null,imports:[],
};
const other = {...unit,code:"salto_de_pirapora",name:"Salto de Pirapora"};

test("esquema valida os totais pagos, permite cobertura parcial e impede duplicação de unidades", () => {
  const valid = (...units) => payableSchema.safeParse({today,month,units}).success;
  assert.ok(valid(unit,other));
  assert.ok(valid({...unit,paidRows:[],paidCents:null,costs:null,through:null,paidAt:null}));
  assert.ok(!valid() && !valid(unit,unit));
  for (const extra of [
    {paidCents:null},{paidCents:0},{costs:[{...unit.costs[0],cents:20}]},
    {forecast:{...sample,out7:sample.out30+1}},{code:"salto"},{through:"2026-02-29"},
  ]) assert.ok(!valid({...unit,...extra}));
  assert.deepEqual(paidRows(unit),unit.costs);
  assert.deepEqual(paidRows({...unit,costs:null}),[{...paid,kind:"unknown",count:null}]);
});

test("consolidado exige previsão atual e válida para todas as unidades", () => {
  assert.deepEqual(rolledFlow([unit,other],today),{in7:556,out7:1028,in30:6558,out30:6128});
  assert.equal(rolledFlow([],today),null);
  for (const extra of [{forecast:null},{forecastAt:null},{forecastError:true},{forecast:{...sample,today:month}}]) {
    assert.equal(flowFor({...unit,...extra},today),null);
    assert.equal(rolledFlow([unit,{...other,...extra}],today),null);
  }
});

test("um indicador indisponível em uma unidade fica nulo no consolidado, sem apagar os demais", () => {
  const totals={in7:556,out7:1028,in30:6558,out30:6128};
  for(const key of Object.keys(totals)) {
    const partial={...unit,forecast:{...sample,[key]:null}};
    const parsed=payableSchema.parse({today,month,units:[partial,other]});
    assert.deepEqual(flowFor(parsed.units[0],today),partial.forecast);
    assert.deepEqual(rolledFlow(parsed.units,today),{...totals,[key]:null});
    assert.deepEqual(rolledFlow([other,partial],today),{...totals,[key]:null});
    const missing={...sample};
    delete missing[key];
    assert.equal(payableSchema.safeParse({today,month,units:[{...unit,forecast:missing}]}).success,false);
  }
  const empty={today,in7:null,out7:null,in30:null,out30:null};
  for(const f of [empty,{...sample,in7:null,out30:0},{...sample,out7:null,in30:0}]) {
    assert.equal(payableSchema.safeParse({today,month,units:[{...unit,forecast:f}]}).success,false);
  }
  const zero={...unit,forecast:{...empty,out30:0}};
  assert.deepEqual(rolledFlow(payableSchema.parse({today,month,units:[zero]}).units,today),
    {in7:null,out7:null,in30:null,out30:0});
});

test("juros e multas preservam valores desconhecidos, zero confirmado e centavos separados do saldo", () => {
  const rows = [{cents:5000,interestCents:0,penaltyCents:75},{cents:7000,interestCents:null,penaltyCents:10}];
  assert.equal(total(rows),12000);
  assert.equal(charge(rows,"interestCents"),null);
  assert.equal(charge(rows.slice(0,1),"interestCents"),0);
  assert.equal(charge(rows,"penaltyCents"),85);
  assert.equal(charge([],"penaltyCents"),null);
  assert.equal(money(null),"—");
  assert.match(money(123456),/1\.234,56/);
});

test("prazos contam hoje, usam o calendário de São Paulo e preservam limites em ano bissexto", () => {
  assert.equal(spDay(new Date("2027-01-01T02:59:59Z")),"2026-12-31");
  assert.equal(spDay(new Date("2027-01-01T03:00:00Z")),"2027-01-01");
  assert.equal(atSP(null),"Aguardando leitura");
  assert.equal(when(today),"28/12/2026");
  assert.equal(plus("2028-02-28",1),"2028-02-29");
  assert.equal(sourcePlus("2028-02-28",2),"2028-03-01");
  assert.throws(() => sourcePlus("2027-02-29",1));
  const offsets = [-1,0,6,7,29,30];
  for (const offset of offsets) assert.equal(plus(today,offset),sourcePlus(today,offset));
  const matching = range => offsets.filter(n => matchesDate(plus(today,n),today,range));
  assert.deepEqual(matching("all"),offsets);
  assert.deepEqual(matching("late"),[-1]);
  assert.deepEqual(matching("today"),[0]);
  assert.deepEqual(matching("week"),[0,6]);
  assert.deepEqual(matching("month"),[0,6,7,29]);
  assert.deepEqual(matching("later"),[30]);
});

test("busca ignora caixa e acentos e o relatório mantém as linhas do recorte", () => {
  assert.ok(findText("Clínica São José","  SAO jose  "));
  assert.ok(!findText("Sorocaba","Salto"));
  const rows = [["Energia","R$ 250,00"]];
  const pdf = payableReport("Gastos pagos","Salto",["Categoria","Valor"],rows,[2,1]);
  assert.deepEqual(pdf.rows,rows);
  assert.deepEqual(pdf.columnWeights,[2,1]);
  assert.equal(pdf.subtitle,"Salto");
  assert.match(pdf.filename,/^LYVRA-Gastos-pagos-\d{4}-\d\d-\d\d\.pdf$/);
});
