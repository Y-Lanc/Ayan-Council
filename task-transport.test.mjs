// SPDX-License-Identifier: LicenseRef-Ayan-Council-NC-1.0
// 会商台非商业使用许可 1.0，商用须另获书面许可。详见 LICENSE 与 NOTICE。
// Copyright 2026 The multi-model-council Authors
// 本文件属于 multi-model-council；转载或再分发须保留本声明与包内 NOTICE。
// 本机评估修订（2026-12-29）。通用角色与配置、模型接入或对应测试有调整，详见 CHANGELOG.md。

// All transport calls stay in this process. Neither the default files nor
// a real account nor a running local model is needed.
import test, { after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createHash } from 'node:crypto';
const dir = fs.mkdtempSync(path.join(os.tmpdir(), '交件-模拟线路-'));
const lines = path.join(dir, '测试映射.json');
const other = path.join(dir, '不用的规则.json');
const env = ['COUNCIL_LINES', 'COUNCIL_PROVIDER_CONFIG', 'COUNCIL_FAKE_MODEL',
  'DEEPSEEK_API_KEY', 'ZHIPU_API_KEY', 'ZHIPUAI_API_KEY'];
const saved = env.map(k => [k, process.env[k]]);
const marker = 'SYNTHETIC-ONLY-NEVER-SAVE';
const original = globalThis.fetch;
const read = fs.readFileSync;
let calls, response, fallback;
globalThis.fetch = async (url, init) => {
  calls.push({ url, ...init });
  if (typeof response === 'function') return response(init);
  return { ok: true, json: async () => response };
};
fs.readFileSync = function (file, ...rest) {
  if (file === other) fallback++;
  return read.call(this, file, ...rest);
};
Object.assign(process.env, { COUNCIL_LINES: lines, COUNCIL_PROVIDER_CONFIG: other });
const { callModel, checkTaskTransport } = await import('./lib/providers.mjs');
const { prepareRequest, classifyReply } = await import('./lib/task-execution.mjs');
after(() => {
  globalThis.fetch = original;
  fs.readFileSync = read;
  for (const [k, value] of saved) {
    if (value === undefined) delete process.env[k];
    else process.env[k] = value;
  }
  fs.rmSync(dir, { force: true, recursive: true, maxRetries: 3 });
});
const model = 'sample-1';
const ds = 'deepseek/' + model;
const vendor = { baseUrl: 'https://api.deepseek.com/v1', keyEnv: 'DEEPSEEK_API_KEY', model };
const mapping = { [ds]: vendor };
const value = { conclusion: '请核实来源', unknowns: ['原件'], basis: [], next: '补材料' };
const body = JSON.stringify(value);
const used = { prompt_tokens: 55, completion_tokens: 44, total_tokens: 99 };
const message = { role: 'assistant', content: body };
const choice = { finish_reason: 'stop', message };
const ok = { model, choices: [choice], usage: used };
const set = data => fs.writeFileSync(lines, JSON.stringify(data));
const planFor = (key = ds, rows = mapping) => {
  const local = key.startsWith('ollama/');
  return prepareRequest({
    id: 'N01', question: '本次缺少什么材料？', acceptance: '列出缺项', materials: [],
    seat: { name: 'writer', provider: local ? 'local' : 'official', provider_model: key },
    budget: { max_tokens: 4000, max_cny: 1 }, execution: local ?
      { mode: 'live' } : { mode: 'live', input_per_million: 3, output_per_million: 9 },
  }, [], rows);
};
const send = taskPlan => callModel({ taskPlan });
const reject = async (code, fn) => assert.rejects(fn, err => err.code === code && !String(err).includes(marker), code);
beforeEach(() => {
  fallback = 0;
  calls = [];
  response = structuredClone(ok);
  set(mapping);
  fs.writeFileSync(other, JSON.stringify({ config: { providerConfigRules: { providerRules: [
    { id: 'other', config: { modelOrder: [model], api: { baseUrl: 'https://other.example.invalid/v1' } } },
  ] } } }));
  delete process.env.COUNCIL_FAKE_MODEL;
  for (const k of env.slice(3)) process.env[k] = marker + '-' + k;
});

test('N01 只传预览中的系统提示、问题材料与输出上限，不传其他选项或工具', async () => {
  const plan = planFor();
  assert.equal(checkTaskTransport(plan), true);
  assert.equal(calls.length, 0);
  assert.equal(JSON.stringify(plan).includes(marker), false);
  const result = await send(plan);
  assert.equal(calls.length, 1);
  const request = calls[0];
  assert.equal(request.url, vendor.baseUrl + '/chat/completions');
  assert.equal(request.method, 'POST');
  assert.equal(request.redirect, 'error');
  assert(request.signal instanceof AbortSignal);
  assert.deepEqual(request.headers, { authorization: 'Bearer ' + marker + '-' + vendor.keyEnv, 'content-type': 'application/json' });
  assert.deepEqual(JSON.parse(request.body), { model, max_tokens: plan.maxTokens,
    messages: [{ role: 'system', content: plan.system }, { role: 'user', content: plan.user }] });
  assert.deepEqual(classifyReply(plan, result).value, value);
  assert.equal(JSON.stringify(result).includes(marker), false);
  assert.equal(fallback, 0);
});

test('N02 本机不带认证头，智谱仅使用核对的变量名，三种选路都不读通用配置', async () => {
  for (const keyEnv of [null, 'ZHIPU_API_KEY', 'ZHIPUAI_API_KEY']) {
    const name = keyEnv ? model : 'mini:fixed';
    const key = (keyEnv ? 'zhipu-open/' : 'ollama/') + name;
    const baseUrl = keyEnv ? 'https://open.bigmodel.cn/api/paas/v4' : 'http://127.0.0.1:11434/v1';
    const line = { [key]: { baseUrl, keyEnv } };
    set(line);
    const plan = planFor(key, line);
    response = { ...ok, model: name };
    const measured = classifyReply(plan, await send(plan));
    assert.equal(measured.state, 'ready');
    assert.equal(calls.at(-1).url, baseUrl + '/chat/completions');
    const headers = calls.at(-1).headers;
    if (keyEnv) assert.equal(headers.authorization, 'Bearer ' + marker + '-' + keyEnv);
    else {
      assert.deepEqual(headers, { 'content-type': 'application/json' });
      assert.equal(measured.usage.estimated_cny, 0);
    }
  }
  assert.equal(calls.length, 3);
  assert.equal(fallback, 0);
});

test('N03 预览后改映射或改用同厂其他地址也停，不按同名回落，不接受文件里的凭据或额外指令', async () => {
  const plan = planFor();
  for (const change of [null, { model: 'other' }, { baseUrl: 'https://api.deepseek.com' },
    { baseUrl: 'https://other.example.invalid' }, { keyEnv: 'ZHIPU_API_KEY' }, { apiKey: 'placeholder' },
    { token: null }, { options: { tools: [] } }, { provider: 'other' }]) {
    set(change ? { [ds]: { ...vendor, ...change } } : {});
    assert.throws(() => checkTaskTransport(plan), e => e.code === 'E_ROUTE_RELAY');
    await reject('E_ROUTE_RELAY', () => send(plan));
  }
  set(mapping);
  for (const text of ['  ', 'line1\nline2', 'a 非法']) {
    process.env.DEEPSEEK_API_KEY = text;
    await reject('E_STATE', () => send(plan));
  }
  process.env.DEEPSEEK_API_KEY = marker;
  process.env.COUNCIL_FAKE_MODEL = '{}';
  await reject('E_STATE', () => send(plan));
  assert.equal(calls.length, 0);
  assert.equal(fallback, 0);
});

test('N04 不能借实际执行参数换目标、改正文或注入其他选项，不能把演练带入实际调用', async () => {
  const p = planFor();
  for (const taskPlan of [null, undefined, { ...p, user: 'changed' }, { ...p, maxTokens: p.maxTokens + 1 }, { ...p, mode: 'demo' }]) {
    await reject('E_STATE', () => callModel({ taskPlan }));
  }
  for (const extra of [{ system: 'x' }, { providerModel: ds }, { user: 'x' }, { maxTokens: 400000 }, { tools: [] }]) {
    await reject('E_STATE', () => callModel({ taskPlan: p, ...extra }));
  }
  const { sha256, ...fields } = p;
  fields.target = { ...fields.target, baseUrl: 'https://other.example.invalid' };
  await reject('E_ROUTE_RELAY', () => send({ ...fields, sha256: createHash('sha256').update(JSON.stringify(fields)).digest('hex') }));
  assert.equal(calls.length, 0);
});

test('N05 模型标记不符或缺失不能当作已核对，正常截断和空白保留用量', async () => {
  const plan = planFor();
  for (const actual of ['other', undefined, null, '', 1]) {
    response = { ...ok, model: actual };
    const result = await send(plan);
    assert.notEqual(result.model, plan.target.model);
    assert.equal(classifyReply(plan, result).state, 'unresolved');
  }
  for (const bad of [{ ...choice, finish_reason: 'length' },
    { ...choice, message: { content: '', reasoning_content: marker + '-THINKING' } },
    { ...choice, message: { ...message, tool_calls: [{ type: 'function' }] } },
    { ...choice, message: { ...message, function_call: {} } }, { ...choice, message: { ...message, refusal: '拒答' } },
    { ...choice, message: { ...message, role: 'tool' } },
    { ...choice, message: { ...message, content: [body] } }]) {
    response = { ...ok, choices: [bad] };
    const raw = await send(plan);
    assert(!JSON.stringify(raw).includes(marker));
    const result = classifyReply(plan, raw);
    assert.equal(result.state, 'failed');
    assert.equal(result.usage.tokens, 99);
  }
  for (const rows of [[], [choice, choice]]) {
    response = { ...ok, choices: rows };
    assert.equal(classifyReply(plan, await send(plan)).state, 'failed');
  }
});

test('N06 不透传网络异常、错误正文、扩展字段或回显的认证值，失败不重发', async () => {
  const plan = planFor();
  const secret = process.env.DEEPSEEK_API_KEY;
  let errorBodyRead = 0;
  for (const network of [
    () => { throw Error('中断 ' + secret); },
    () => ({ ok: false, status: 429, json() { errorBodyRead++; return { error: { message: secret } }; } }),
    () => ({ ok: true, json() { throw Error(secret); } }),
    () => ({ ok: true, json: async () => null }),
  ]) {
    response = network;
    await reject('E_STATE', () => send(plan));
  }
  assert.equal(errorBodyRead, 0);
  assert.equal(calls.length, 4);
  response = { ...ok, extra: secret, choices: [{ ...choice, message: { ...message, reasoning: secret } }],
    usage: { ...used, details: secret } };
  const clean = await send(plan);
  assert.deepEqual(clean.usage, used);
  assert.equal(JSON.stringify(clean).includes(marker), false);
  for (const changed of [
    { choices: [{ ...choice, message: { content: JSON.stringify({ ...value, conclusion: secret }) } }] },
    { model: secret }, { usage: { ...used, prompt_tokens: secret } },
    { choices: [{ ...choice, finish_reason: secret }] },
  ]) {
    response = { ...ok, ...changed };
    const raw = await send(plan);
    assert(!JSON.stringify(raw).includes(marker));
    assert.notEqual(classifyReply(plan, raw).state, 'ready');
  }
});

test('N07 丢失或矛盾的用量不得被选择性摘取后转为成功', async () => {
  const plan = planFor();
  for (const usage of [null, { completion_tokens: 1 }, { ...used, total_tokens: 100 },
    { ...used, input_tokens: 56 }, { ...used, output_tokens: null }, { ...used, total_tokens: '99' }]) {
    response = { ...ok, usage };
    assert.equal(classifyReply(plan, await send(plan)).state, 'unresolved');
  }
  response = { ...ok, usage: { input_tokens: 60, output_tokens: 50 } };
  assert.equal(classifyReply(plan, await send(plan)).usage.tokens, 110);
});

test('N08 通用入口保留已有演练约定，未带任务预览时不启用新的执行器', async () => {
  process.env.COUNCIL_FAKE_MODEL = JSON.stringify({ [ds]: '仅通用测试' });
  const result = await callModel({ providerModel: ds, system: '示例', user: '原接口' });
  assert.equal(result.text, '仅通用测试');
  assert.equal(result.fake, true);
  assert.equal(calls.length, 0);
});

test('N09 跳转、嵌套错误、认证信息出现在请求中都不能变成普通成功', async () => {
  const plan = planFor();
  for (const changed of [
    { ok: true, redirected: true, json: async () => ok },
    { ok: true, json: async () => ({ ...ok, error: { message: marker } }) },
  ]) {
    response = () => changed;
    await reject('E_STATE', () => send(plan));
  }
  assert.equal(calls.length, 2);
  const { sha256, ...fields } = plan;
  fields.user = JSON.stringify({ question: process.env.DEEPSEEK_API_KEY, materials: [], acceptance: '示例' });
  const copy = { ...fields, sha256: createHash('sha256').update(JSON.stringify(fields)).digest('hex') };
  await reject('E_STATE', () => send(copy));
  assert.equal(calls.length, 2);
});

test('N10 到时取消同一次请求，既不自动重发，也不回显错误内容', async () => {
  const plan = planFor();
  const schedule = globalThis.setTimeout;
  let deadline;
  try {
    globalThis.setTimeout = (callback, delay, ...args) => {
      if (delay === 180_000) { deadline = delay; return schedule(callback, 0, ...args); }
      return schedule(callback, delay, ...args);
    };
    response = init => new Promise((resolve, rejectCall) => {
      init.signal.addEventListener('abort', () => rejectCall(Error(marker)), { once: true });
    });
    await reject('E_STATE', () => send(plan));
    assert.equal(deadline, 180_000);
    assert.equal(calls.length, 1);
    assert(calls[0].signal.aborted);
  } finally { globalThis.setTimeout = schedule; }
});


test('NC01 仅本机实际卡预览固定回件格式，传输内容和确认的摘要一致', async () => {
  const key = 'ollama/mini:fixed';
  const localRows = { [key]: { baseUrl: 'http://127.0.0.1:11434/v1' } };
  set(localRows);
  const plan = planFor(key, localRows);
  assert.equal(plan.responseFormat?.type, 'json_schema');
  const schema = plan.responseFormat.json_schema.schema;
  assert.equal(schema.additionalProperties, false);
  assert.deepEqual(schema.required, ['conclusion','basis','unknowns','next']);
  assert.equal(schema.properties.basis.maxItems, 0);
  assert.equal(schema.properties.unknowns.type, 'array');
  const { planText } = await import('./lib/task-guide.mjs');
  assert(planText(plan).includes(JSON.stringify(plan.responseFormat)));
  response = { ...ok, model: 'mini:fixed' };
  const r = await send(plan);
  assert.equal(calls.length, 1);
  assert.deepEqual(JSON.parse(calls[0].body).response_format, plan.responseFormat);
  assert.deepEqual(calls[0].headers, { 'content-type': 'application/json' });
  assert.equal(classifyReply(plan, r).state, 'ready');
  assert.equal(planFor().responseFormat, undefined);
});

test('NC02 本机预览不接受暗换格式，不准放宽收件，不回落或自动补交', async () => {
  const key = 'ollama/mini:fixed';
  const rows = { [key]: { baseUrl: 'http://127.0.0.1:11434/v1' } };
  set(rows);
  const plan = planFor(key, rows);
  assert.equal(plan.responseFormat?.json_schema.strict, true);
  for (const change of [undefined, { type: 'json_object' }, { ...plan.responseFormat, tools: [] }]) {
    const { sha256, ...bad } = plan;
    if (change) bad.responseFormat = change;
    else delete bad.responseFormat;
    const checksum = createHash('sha256').update(JSON.stringify(bad)).digest('hex');
    await assert.rejects(send({ ...bad, sha256:checksum }), e => e.code === 'E_ROUTE_RELAY');
  }
  assert.equal(calls.length, 0);
  const reply = content => ({ provider:'ollama', model:'mini:fixed', text:content, finish:'stop', usage:used });
  for (const v of [JSON.stringify({ ...value, unknowns: '不确定' }), JSON.stringify({ ...value, action:'approve' }),
    '~~~json\n'+body+'\n~~~', JSON.stringify({ ...value, basis:[{path:'made-up',sha256:'0'.repeat(64),lines:1}] })]) {
    assert.equal(classifyReply(plan, reply(v)).state, 'failed');
  }
  response={error:{message:'模拟服务无法遵守格式'}};
  await reject('E_STATE',()=>send(plan));
  assert.equal(calls.length, 1);
});

test('NC03 引用材料保留原文校验，结构匹配也不能自行补上材料没有的年份', () => {
  const k = 'ollama/mini:fixed', source = '修订日为五月二日。印刷日待确认。';
  const sha256 = createHash('sha256').update(source).digest('hex');
  const entry = { path:'notice.txt', sha256, bytes:Buffer.byteLength(source) };
  const p = prepareRequest({id:'Q01',question:'核对修订日期。',materials:[entry],seat:{name:'writer',provider:'local',provider_model:k},
    budget:{max_tokens:4000,max_cny:1},execution:{mode:'live'}},[{...entry,text:source}],{[k]:{ baseUrl:'http://127.0.0.1:11434/v1' }});
  const basis = [{path:entry.path,sha256,lines:1}];
  const check = (conclusion,refs=basis) => classifyReply(p,{provider:'ollama',model:'mini:fixed',
    text:JSON.stringify({ ...value, conclusion, basis:refs }),finish:'stop',usage:used});
  assert.equal(check('修订日为五月二日。').state,'ready');
  for (const item of ['修订日为2023年5月2日。', '日期为 2034-05-02。','记录为 2026/5/2。']) {
    assert.equal(check(item).state,'failed');
  }
  assert.equal(check('页码 2026 需复查。').state,'ready');
  assert.equal(check('修订日为五月二日。',[{...basis[0],lines:2}]).state,'failed');
  assert.equal(check('修订日为五月二日。',[{...basis[0],sha256:'1'.repeat(64)}]).state,'failed');
  assert.equal(p.responseFormat.json_schema.schema.properties.basis.maxItems,undefined);
});

test('NC04 盲答与任务共用已声明的本机 Ollama 线路，不附带认证，也不自动寻找凭据', async () => {
  const name='mini:fixed', id='ollama/'+name;
  const addr='http://127.0.0.1:11434/v1';
  const local={provider:'ollama',model:name,apiType:'openai-chat-completions',baseUrl:addr};
  const talk = () => callModel({providerModel:id,system:'模拟核对',user:'测试手册',maxTokens:80});
  response={ ...ok, model:name };
  set({[id]:local});
  const r=await talk();
  assert.equal(r.text,body);
  assert.equal(calls.length,1);
  assert.equal(calls[0].url,addr+'/chat/completions');
  assert.deepEqual(calls[0].headers,{'content-type':'application/json'});
  assert.equal(calls[0].redirect,'error');
  assert.equal(fallback,0);
  for(const changes of [{baseUrl:'https://other.example.invalid/v1'},{baseUrl:'http://127.0.0.1:1234/v1'},
    {provider:'other'},{model:'another'},{apiType:'anthropic-messages'},{keyEnv:'MISSING_TEST_TOKEN_9182'}]){
    set({[id]:{...local,...changes}});
    await assert.rejects(talk);
  }
  assert.equal(calls.length,1);
});


test('NC05 触发器直调盲答不要求写文件或输出回执，原始议题和逐席计数保留', async t => {
  const {freeze}=await import('./lib/roster.mjs');
  const {tick}=await import('./lib/trigger.mjs');
  const {fileURLToPath}=await import('node:url');
  const sample=fileURLToPath(new URL('./examples/first/',import.meta.url));
  const root=fs.mkdtempSync(path.join(dir,'canary-'));
  const src=path.join(root,'test.md');
  const text=fs.readFileSync(path.join(sample,'packet.md'),'utf8');
  fs.writeFileSync(src,text);
  const savedDrop=process.env.COUNCIL_DROP_ROOT;
  process.env.COUNCIL_DROP_ROOT=path.join(root,'drop');
  t.after(()=>{if(savedDrop===undefined)delete process.env.COUNCIL_DROP_ROOT;else process.env.COUNCIL_DROP_ROOT=savedDrop});
  const addr='http://127.0.0.1:11434/v1';
  set({'ollama/aa':{baseUrl:addr},'ollama/bb':{baseUrl:addr}});
  const {councilDir}=freeze(src,{rosterFile:path.join(sample,'seat-map.json')});
  response=init=>({ok:true,json:async()=>({ ...ok, model:JSON.parse(init.body).model, choices:[{ ...choice,
    message:{role:'assistant',content:'为了让读者识别新版，可以在封面清楚标注修订日期。印刷日期仍不确定，应先核对印刷厂提供的记录。'} }] })});
  const actions=await tick(root,{maxCallsPerCouncil:2});
  assert.equal(actions.filter(s=>s.event==='E1'&&!s.failed).length,2);
  assert.equal(calls.length,2);
  for(const c of calls){
    const prompt=JSON.parse(c.body).messages[1].content;
    assert(prompt.includes(text));
    assert(!prompt.includes('WROTE')&&!prompt.includes('你只有「写文件」')&&!prompt.includes('覆盖上面的写文件要求'));
    assert.match(prompt,/直接在回复里给 Markdown 正文/);
  }
  const collected=await tick(root,{maxCallsPerCouncil:2});
  assert.equal(collected.find(a=>a.event==='E2').collected.length,2);
  await tick(root,{maxCallsPerCouncil:2});
  assert.equal(calls.length,2);
  assert(!fs.existsSync(path.join(councilDir,'final')));
});

test('NC06 触发器直调审核只要求 JSON 回答，不写终稿',async()=>{
  const {tick}=await import('./lib/trigger.mjs');
  const {fileURLToPath}=await import('node:url');
  const sample=fileURLToPath(new URL('./examples/demo-council/',import.meta.url));
  const root=fs.mkdtempSync(path.join(dir,'review-')),run=path.join(root,'scene');
  fs.cpSync(sample,run,{recursive:true});
  const reviewer='ollama/mini:fixed';
  set({_routePrefixes:{direct:['vendor-a/'],relay:['vendor-b/']},[reviewer]:{baseUrl:'http://127.0.0.1:11434/v1'}});
  response={...ok,model:'mini:fixed',choices:[{...choice,message:{role:'assistant',content:JSON.stringify({reviewer:'review-1',verdict:'pass',issues:[]})}}]};
  const actions=await tick(root,{reviewModel:reviewer});
  assert.equal(calls.length,1);
  const msg=JSON.parse(calls[0].body).messages[1].content;
  assert(!msg.includes('WROTE')&&!msg.includes('覆盖上面的写文件要求'));
  assert.match(msg,/直接在回复里给那一个 JSON 对象/);
  assert(actions.some(a=>a.event==='E3'&&!a.failed));
  assert(!fs.existsSync(path.join(run,'final')));
});

test('NC07 本机盲答拒绝未结束、模型不匹配、工具调用和伪造回复',async()=>{
  const name='mini:fixed',id='ollama/'+name;
  set({[id]:{baseUrl:'http://127.0.0.1:11434/v1'}});
  for(const change of [
    {model:'other'}, {choices:[{...choice,finish_reason:'length'}]},
    {choices:[{...choice,message:{...message,tool_calls:[{}]}}]}, {fake:true}
  ]){
    response={...ok,model:name,...change};
    await assert.rejects(callModel({providerModel:id,system:'合成场次',user:'模拟盲答'}));
  }
  assert.equal(calls.length,4);
});

test('NC08 未指定宿主供应商配置时，不访问用户目录中的自动发现配置', async () => {
  const prior = process.env.COUNCIL_PROVIDER_CONFIG;
  try {
    delete process.env.COUNCIL_PROVIDER_CONFIG;
    const {loadProviders}=await import('./lib/providers.mjs');
    const value=loadProviders();
    assert.equal(value.cfgFile,null);
    assert.deepEqual(value.rules,[]);
    assert.equal(loadProviders(other).cfgFile,other);
  } finally { process.env.COUNCIL_PROVIDER_CONFIG=prior; }
});


test('NC09 本机答复截断不当成正文，不加倍重发，不进入下一轮',async t=>{
  const {freeze}=await import('./lib/roster.mjs');
  const {tick}=await import('./lib/trigger.mjs');
  const {fileURLToPath}=await import('node:url');
  const sample=fileURLToPath(new URL('./examples/first/',import.meta.url));
  const root=fs.mkdtempSync(path.join(dir,'truncated-'));
  const src=path.join(root,'test.md');
  fs.copyFileSync(path.join(sample,'packet.md'),src);
  const old=process.env.COUNCIL_DROP_ROOT;
  process.env.COUNCIL_DROP_ROOT=path.join(root,'drop');
  t.after(()=>{if(old===undefined)delete process.env.COUNCIL_DROP_ROOT;else process.env.COUNCIL_DROP_ROOT=old});
  const addr='http://127.0.0.1:11434/v1';
  set({'ollama/aa':{baseUrl:addr},'ollama/bb':{baseUrl:addr}});
  const {councilDir}=freeze(src,{rosterFile:path.join(sample,'seat-map.json')});
  response=init=>({ok:true,json:async()=>({ ...ok,model:JSON.parse(init.body).model,
    choices:[{ ...choice,finish_reason:'length',message:{role:'assistant',content:'这是一段被截断的本机样例，必须阻止系统自动把它收为意见和继续向下计票。'.repeat(3)} }] })});
  const actions=await tick(root,{maxCallsPerCouncil:2});
  assert.equal(actions.filter(x=>x.event==='E1'&&x.failed).length,2);
  assert.equal(calls.length,2);
  assert(!fs.existsSync(path.join(councilDir,'raw/aa.r1.txt')));
  assert(!fs.existsSync(path.join(councilDir,'raw/bb.r1.txt')));
  await tick(root,{maxCallsPerCouncil:2});
  const ledger = JSON.parse(fs.readFileSync(path.join(councilDir,'.trigger/spend.json'),'utf8'));
  assert.equal(ledger.length, 2);
  assert(ledger.every(x => x.rejected === true && x.attempts === 1 && x.finish === 'length' &&
    x.usage.total_tokens === used.total_tokens && x.fake === false));
  assert(!JSON.stringify(ledger).includes('样例'));
  const err = JSON.parse(fs.readFileSync(path.join(councilDir,'raw/aa.error.txt'),'utf8').trim());
  assert.equal(err.error_class, 'no_vote');

  assert.equal(calls.length,2);
});

const localAnswer = (fields, question = '核对当前记录。') => {
  const key = 'ollama/mini:fixed';
  const plan = prepareRequest({ id: 'Q02', question, materials: [],
    seat: { name: 'writer', provider: 'local', provider_model: key },
    budget: { max_tokens: 4000, max_cny: 1 }, execution: { mode: 'live' } },
  [], { [key]: { baseUrl: 'http://127.0.0.1:11434/v1' } });
  return classifyReply(plan, { provider: 'ollama', model: 'mini:fixed',
    text: JSON.stringify({ ...value, ...fields }), finish: 'stop', usage: used });
};

test('NC10 本机回件明确表示仍待确认且未列未决项时留存原文，不以格式通过替代核实', () => {
  for (const conclusion of ['本版已经修订，待确认事项为印刷日期。', '尺寸尚未确定。','开馆日期待确认。']) {
    const r = localAnswer({ conclusion, unknowns: [] });
    assert.equal(r.state, 'failed');
    assert.match(r.unknowns[0], /未决项/);
    assert(r.partial.includes(conclusion));
    assert.equal(r.usage.tokens, used.total_tokens);
    assert.equal(localAnswer({ conclusion, unknowns: ['尚需核实'] }).state, 'ready');
  }
  for (const conclusion of ['无待确认事项。', '没有待确认事项。', '日期已核实。','从前尚未确定，现已确认。']) {
    assert.equal(localAnswer({ conclusion, unknowns: [] }).state, 'ready');
  }
  const official = classifyReply(planFor(), { provider: 'deepseek', model, text: JSON.stringify({
    ...value, conclusion: '尺寸尚未确定。', unknowns: [] }), finish: 'stop', usage: used });
  assert.equal(official.state, 'ready');
});

test('NC11 本机回件正文混入其他字段或建议整段照抄长任务时拒收，正常摘要仍可用', () => {
  const question = '核对一份新到的手册，分开说明已具备的证据与还需要核实的内容。下一步必须包含一个清楚的核实办法。';
  for (const conclusion of ['蓝色手册共十二册。unknowns : 其他。next : 核实。','记录一条。\n"unknowns": []']) {
    const r = localAnswer({ conclusion });
    assert.equal(r.state, 'failed');
    assert.match(r.unknowns[0], /字段/);
  }
  const r = localAnswer({ next: '请落实。'+question }, question);
  assert.equal(r.state, 'failed');
  assert.match(r.unknowns[0], /照抄/);
  assert.equal(localAnswer({ conclusion: '记录一条。', next: '请与保管人核对台账。' }, question).state, 'ready');
  assert.equal(localAnswer({ next: '核对当前记录。' }).state, 'ready');
});



test('NC12 本机盲答照搬议题索引或写入回执时不计有效票，不重发，不把原文写进日志', async t => {
  const { freeze } = await import('./lib/roster.mjs');
  const { tick } = await import('./lib/trigger.mjs');
  const { fileURLToPath } = await import('node:url');
  const sample = fileURLToPath(new URL('./examples/first/', import.meta.url));
  const root = fs.mkdtempSync(path.join(dir,'index-')), src = path.join(root,'test.md');
  fs.copyFileSync(path.join(sample,'packet.md'),src);
  const old = process.env.COUNCIL_DROP_ROOT;
  process.env.COUNCIL_DROP_ROOT = path.join(root,'drop');
  t.after(() => { if (old === undefined) delete process.env.COUNCIL_DROP_ROOT; else process.env.COUNCIL_DROP_ROOT = old; });
  const addr = 'http://127.0.0.1:11434/v1';
  set({ 'ollama/aa': { baseUrl:addr }, 'ollama/bb': { baseUrl:addr } });
  const {councilDir} = freeze(src,{rosterFile:path.join(sample,'seat-map.json')});
  response = init => ({ok:true,json:async() => {
    const { model } = JSON.parse(init.body);
    const content = model === 'aa' ? '抄写段落。'+marker+'\n行号索引\n1: ---\n2: id: demo\n3: mode: evaluate\n4: privacy: 本机\n5: question: 核对\n'
      : 'WROTE '+marker;
    return {...ok,model,choices:[{...choice,message:{role:'assistant',content}}]};
  }});
  const actions = await tick(root,{maxCallsPerCouncil:2});
  assert.equal(actions.filter(x=>x.event==='E1'&&x.failed).length,2);
  assert.equal(calls.length,2);
  assert(!JSON.stringify(actions).includes(marker));
  const ledger=JSON.parse(fs.readFileSync(path.join(councilDir,'.trigger/spend.json'),'utf8'));
  assert.equal(ledger.length,2);
  assert(ledger.every(x=>x.rejected && x.attempts===1 && x.usage.total_tokens===used.total_tokens));
  for (const seat of ['aa','bb']) {
    assert(!fs.existsSync(path.join(councilDir,'raw',seat+'.r1.txt')));
    assert(!fs.readFileSync(path.join(councilDir,'raw',seat+'.error.txt'),'utf8').includes(marker));
  }
  await tick(root,{maxCallsPerCouncil:2});
  assert.equal(calls.length,2);
});



const clearIssue = { severity:'high', location:'conclusion.md:3', problem:'结论漏掉了反对意见', evidence:'packet.md:6' };
async function localReviewCase(obj) {
  const { tick } = await import('./lib/trigger.mjs');
  const { fileURLToPath } = await import('node:url');
  const root = fs.mkdtempSync(path.join(dir,'review-check-')), run = path.join(root,'scene');
  fs.cpSync(fileURLToPath(new URL('./examples/demo-council/',import.meta.url)), run, {recursive:true});
  const key='ollama/mini:fixed';
  const local={baseUrl:'http://127.0.0.1:11434/v1'};
  set({_routePrefixes:{direct:['vendor-a/'],relay:['vendor-b/']},[key]:local});
  const content = typeof obj === 'string' ? obj : JSON.stringify(obj);
  response = { ...ok, model:'mini:fixed', usage:{...used, extra:marker},
    choices:[{...choice, message:{role:'assistant',content}}] };
  const before=calls.length;
  const actions=await tick(root,{reviewModel:key});
  await tick(root,{reviewModel:key});
  assert.equal(calls.length-before,1);
  const file = rel => path.join(run,rel);
  assert(!fs.existsSync(file('final')));
  const get = rel => fs.existsSync(file(rel)) ? JSON.parse(fs.readFileSync(file(rel),'utf8')) : null;
  const report = { action:actions.find(a=>a.event==='E3'), ledger:get('.trigger/spend.json'),
    issues:get('issues.json'), review:get('reviews/review-1.json'), request:JSON.parse(calls[before].body) };
  return report;
}

test('NC13 直调审核无写文件冲突，不提供互相矛盾的示范，只收本席单一答卷',async()=>{
  const good=await localReviewCase({reviewer:'review-1',verdict:'pass',issues:[]});
  const input=good.request.messages[1].content;
  assert(!input.includes('你只有「写文件」')&&!input.includes('一句话说清问题'));
  assert.equal(good.request.response_format?.json_schema?.strict,true);
  assert.equal(good.review.verdict,'pass');
  assert.equal(good.ledger.length,1);
  assert(!JSON.stringify(good.ledger).includes(marker));
  const fail=await localReviewCase({reviewer:'review-1',verdict:'fail',issues:[clearIssue]});
  assert.equal(fail.review.verdict,'fail');
  assert.equal(fail.action.issues.length,1);
});

test('NC14 本机审核拒收占位证据、错席、混合答卷及通过与高严重度并存，拒收也须登记实际调用',async()=>{
  const base={reviewer:'review-1',verdict:'fail',issues:[clearIssue]};
  for(const obj of [
    {...base,issues:[{...clearIssue,evidence:'材料里的原文或行号'}]},
    {...base,verdict:'pass'}, {...base,verdict:'pass',issues:[{...clearIssue,severity:'medium'}]},
    {...base,issues:[clearIssue,{...clearIssue,problem:'一句话说清问题'}]},
    {...base,issues:[{...clearIssue,location:''}]},
    {...base,issues:[{...clearIssue,evidence:' '}]},
    {...base,reviewer:'other'}, {...base,sign:'yes'},
    JSON.stringify(base)+'\n'+JSON.stringify(base)
  ]){
    const r=await localReviewCase(obj);
    assert(r.action.failed);
    assert.equal(r.review,null);
    assert.equal(r.issues,null);
    assert.equal(r.ledger.length,1);
    assert(r.ledger[0].rejected);
    assert.equal(r.ledger[0].usage.total_tokens,used.total_tokens);
    assert(!JSON.stringify(r.ledger).includes(marker));
  }
});

test('NC15 本机盲答不能把整段题包回显当作意见提交，引用段落仍能回复',async()=>{
  const key='ollama/mini:fixed';
  set({[key]:{baseUrl:'http://127.0.0.1:11434/v1'}});
  const call=content=>{
    response={...ok,model:'mini:fixed',choices:[{...choice,message:{role:'assistant',content}}]};
    return callModel({providerModel:key,system:'测试',user:'只依据给定材料核对'});
  };
  await reject('E_STATE',()=>call('登记表正文。'.repeat(14)+'\n<<<PACKET_END>>>'));
  const good=await call('参见 packet.md:23，建议查阅原件。'.repeat(3));
  assert(good.text.includes('packet.md:23'));
  const question='核对一份新到的手册，分开说明已具备的证据与还需要核实的内容。下一步必须包含一个清楚的核实办法。材料中的信息逐一摘录为短句。';
  assert.equal(localAnswer({next:'请核实。'+question.slice(-42)},question).state,'failed');
});



test('NC16 本机审核固定出发时的结论与计票摘要，返回前材料有变则不登记结论',async()=>{
  const { tick } = await import('./lib/trigger.mjs');
  const { fileURLToPath } = await import('node:url');
  const sample = fileURLToPath(new URL('./examples/demo-council/',import.meta.url));
  const key='ollama/mini:fixed';
  set({_routePrefixes:{direct:['vendor-a/'],relay:['vendor-b/']},[key]:{baseUrl:'http://127.0.0.1:11434/v1'}});
  const answer=JSON.stringify({reviewer:'review-1',verdict:'pass',issues:[]});
  for (const changed of ['tally.json','conclusion.json','conclusion.md',null]) {
    const root = fs.mkdtempSync(path.join(dir,'binding-')), run = path.join(root,'scene');
    fs.cpSync(sample,run,{recursive:true});
    response = () => {
      if(changed) fs.appendFileSync(path.join(run,changed),'\n');
      return {ok:true,json:async()=>({...ok,model:'mini:fixed',choices:[{...choice,message:{role:'assistant',content:answer}}]})};
    };
    const action=(await tick(root,{reviewModel:key})).find(a=>a.event==='E3');
    const written=path.join(run,'reviews/review-1.json');
    if(changed){
      assert(action.failed);
      assert(!fs.existsSync(written));
      assert(!fs.existsSync(path.join(run,'issues.json')));
    } else {
      assert.equal(action.verdict,'pass');
      const rec=JSON.parse(fs.readFileSync(written,'utf8'));
      const digest=f=>createHash('sha256').update(fs.readFileSync(path.join(run,f))).digest('hex');
      assert.equal(rec.tally_sha256,digest('tally.json'));
      assert.equal(rec.conclusion_sha256,digest('conclusion.json'));
    }
  }
});



test('NC17 本机直调识别残缺的议题标记与整段复写，引用后给出独立意见可收', async () => {
  const key='ollama/mini:fixed';
  set({[key]:{baseUrl:'http://127.0.0.1:11434/v1'}});
  const original='登记表写明封面有两种颜色，印刷日期尚未确认。领取新手册时要说明选择依据和哪些信息仍需核对。';
  const user='请独立提出意见。\n<<<PACKET_BEGIN>>>\n# 手册\n\n'+original+'\n<<<PACKET_END>>>\n请勿复述题包。';
  const call=answer=>{
    response={...ok,model:'mini:fixed',choices:[{...choice,message:{role:'assistant',content:answer}}]};
    return callModel({providerModel:key,system:'盲答',user});
  };
  for(const reply of ['## 手册\n\n'+original+'\n<<<PACKET_END>>','一段回答。\n<<<PACKET_BEGIN','## 手册\n'+original,original]){
    await assert.rejects(call(reply),e=>e.code==='E_STATE' && e.detail?.finish==='echo');
  }
  const good=await call('## 手册\n'+original+'\n据此不能单凭印刷日期区分新旧，应先对照登记表和样书标签。');
  assert(good.text.includes('据此不能'));
});

