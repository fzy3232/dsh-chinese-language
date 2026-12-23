import test from 'node:test';
import assert from 'node:assert/strict';
import { apply, createReminderMessage, resolveConfig } from '../lib/index.js';

function fixture(config = {}) {
  const hooks = {};
  apply({ on: (key, fn) => { hooks[key] = fn; } }, {
    section: false, context: false, reminderEvery: 'adaptive', ...config
  });
  const agent = {};
  return {
    result: (text, owner = agent, type = 'text') => hooks['tools/result']({agent: owner}, {content: [{type, text}]}),
    step: (step, messages = [], extra = {}) => hooks['agent/pre-step']({agent, step, ...extra},
      async () => ({kind: 'enter', messages, startsRequestSeries: true}))
  };
}

test('adaptive cadence, user steering and invalid intervals', async () => {
  const f = fixture();
  const hits = [];
  for (let i = 1; i <= 20; i++) if ((await f.step(i)).messages.length) hits.push(i);
  assert.deepEqual(hits, [1,9,17]);
  assert.equal((await f.step(4, [{source:{kind:'user'}}])).messages.length, 2);
  assert.equal(resolveConfig({reminderInterval:0}).reminderInterval, 8);
  assert.equal((await fixture({reminderInterval:3}).step(4)).messages.length, 1);
});

test('parallel results coalesce, stay scoped, survive abort and never echo input', async () => {
  const f = fixture();
  const text = 'The source repository contains metadata and multiple branches. '.repeat(5);
  f.result(text, {});
  f.result(text, undefined, 'image');
  f.result('中文'.repeat(2100) + text);
  assert.equal((await f.step(2)).messages.length, 0);
  f.result(text); f.result('中文'); f.result(text);
  assert.equal((await f.step(3, [], {signal:{aborted:true}})).messages.length, 0);
  const out = await f.step(3);
  assert.equal(out.messages.length, 1);
  assert.equal(out.startsRequestSeries, true);
  assert.match(out.messages[0].content[0].text, /英文资料/);
  assert.ok(!JSON.stringify(out).includes('repository'));
  assert.equal((await f.step(4)).messages.length, 0);
});

test('deduplication respects contribution names and custom text', async () => {
  const f = fixture({reminderText:'用户自定义'});
  f.result('English '.repeat(30));
  const out = await f.step(2, [createReminderMessage('other','separate')]);
  assert.equal(out.messages.length, 2);
  assert.match(out.messages[1].content[0].text,/用户自定义/);
  for (const reminderEvery of ['adaptive','step','turn']) {
    const input = [{source:{kind:'user'}}, ...out.messages];
    assert.equal((await fixture({reminderEvery}).step(1,input)).messages, input);
  }
});
