/*
 * Unit tests for the bot's decision logic. No WhatsApp, no network.
 * Run:  node test/kb.test.js
 */
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const kb = require('../lib/kb');

const KB_TEXT = fs.readFileSync(
  path.join(__dirname, '..', 'client-template', 'knowledge.md'), 'utf8');

let passed = 0, failed = 0;
function test(name, fn) {
  try { fn(); passed++; console.log(`  ok   ${name}`); }
  catch (e) { failed++; console.log(`  FAIL ${name}\n       ${e.message}`); }
}

console.log('\nkbSections');
test('splits the dental KB into 16 topics (11 English + 5 Bangla)', () => {
  const s = kb.kbSections(KB_TEXT);
  assert.strictEqual(s.length, 16);
  assert.ok(s.some((x) => x.title === 'Cleaning and scaling'));
  assert.ok(s.some((x) => x.title === 'ফিলিং দাম'));
});
test('drops the leading comment block', () => {
  const first = kb.kbSections(KB_TEXT)[0].title;
  assert.strictEqual(first, 'Clinic hours');
});
test('preamble text is never retrievable as an answer', () => {
  const all = kb.kbSections(KB_TEXT).map((s) => s.body).join('\n');
  assert.ok(!/Markdown tables/.test(all), 'preamble leaked into sections');
});
test('empty KB yields no sections', () => {
  assert.deepStrictEqual(kb.kbSections(''), []);
  assert.deepStrictEqual(kb.kbSections('   \n\n '), []);
});

console.log('\nanswerFromKB');
test('answers a scaling-price question from the right section', () => {
  const a = kb.answerFromKB(KB_TEXT, 'how much is scaling and polishing?');
  assert.ok(a, 'expected an answer');
  assert.ok(/2,500/.test(a), 'should quote the fee');
});
test('answers opening-hours question', () => {
  const a = kb.answerFromKB(KB_TEXT, 'are you open on friday?');
  assert.ok(a && /closed/i.test(a));
});
test('answers parking question', () => {
  const a = kb.answerFromKB(KB_TEXT, 'is there parking available?');
  assert.ok(a && /parking/i.test(a));
});
test('returns null for an off-topic question (no hallucination)', () => {
  assert.strictEqual(kb.answerFromKB(KB_TEXT, 'what is the airspeed velocity of an unladen swallow'), null);
});
test('returns null for a totally empty KB rather than crashing', () => {
  assert.strictEqual(kb.answerFromKB('', 'hello?'), null);
});
test('tokenizer keeps Bengali words whole despite vowel signs', () => {
  // Regression: Bangla vowel signs are \p{M} combining marks. A \p{L}-only
  // pattern shredded "দাঁতের" into single letters and broke all Bangla search.
  const toks = 'দাঁতের ফিলিং দাম কত'.match(/[\p{L}\p{N}][\p{L}\p{N}\p{M}]*/gu);
  assert.strictEqual(toks.length, 4, 'expected 4 whole words, got ' + JSON.stringify(toks));
  assert.ok(toks.includes('দাঁতের'), 'দাঁতের must survive as one token');
});
test('Bangla question about filling price hits the Bangla filling section', () => {
  const a = kb.answerFromKB(KB_TEXT, 'ফিলিং দাম কত');
  assert.ok(a, 'expected a Bangla price question to match');
  assert.ok(/ফিলিং/.test(a));
});
test('Bangla opening-hours question is detected as a question', () => {
  assert.ok(kb.isQuestion('আপনারা কি খোলা?'));
});

console.log('\nisQuestion');
for (const q of ['how much is scaling?', 'are you open sunday', 'what is the price', 'do you accept bkash', 'ফিস কত?'])
  test(`  "${q}" is a question`, () => assert.ok(kb.isQuestion(q)));
for (const t of ['hi', 'ok thanks', 'হ্যালো'])
  test(`"${t}" is NOT a question`, () => assert.ok(!kb.isQuestion(t)));
test('empty string is not a question', () => assert.ok(!kb.isQuestion('')));
test('null is not a question', () => assert.ok(!kb.isQuestion(null)));

console.log('\nwantsHuman');
for (const t of ['let me talk to a human', 'is the manager there', 'আমি ম্যানেজারের সাথে কথা বলতে চাই'])
  test(`"${t}" escalates`, () => assert.ok(kb.wantsHuman(t)));
for (const t of ['how much is scaling?', 'ok'])
  test(`"${t}" does not escalate`, () => assert.ok(!kb.wantsHuman(t)));

console.log('\nisBookingRequest / extractTime');
test('"book appointment saturday 4pm" is a booking', () => {
  assert.ok(kb.isBookingRequest('book appointment saturday 4pm'));
});
test('Bangla booking request detected', () => {
  assert.ok(kb.isBookingRequest('সময় বুক করতে চাই 4pm'));
});
test('"what are your hours" is not a booking', () => {
  assert.ok(!kb.isBookingRequest('what are your hours'));
});
test('booking word without a number is not a booking', () => {
  assert.ok(!kb.isBookingRequest('I want to book an appointment'));
});
test('extracts "saturday 4pm"', () => {
  assert.strictEqual(kb.extractTime('appointment saturday 4pm'), 'saturday 4pm');
});
test('extracts "4:30 pm"', () => {
  assert.ok(/4:30\s*pm/i.test(kb.extractTime('can we do 4:30 pm')));
});
test('extractTime returns null when absent', () => {
  assert.strictEqual(kb.extractTime('hello there'), null);
});

console.log('\nlooksLikeName');
for (const n of ['Rahim', 'Dr. Ahmed', 'নুরুজ্জামান', 'A B'])
  test(`"${n}" accepted as a name`, () => assert.ok(kb.looksLikeName(n)));
for (const n of ['I need braces', 'call me tomorrow', '123456', 'a', ''])
  test(`"${n}" rejected as a name`, () => assert.ok(!kb.looksLikeName(n)));

console.log('\nadvanceQualification (name → need → done)');
test('advances name → need on a good name', () => {
  const s = kb.advanceQualification({ step: 'qualify_name' }, 'Rahim');
  assert.strictEqual(s.name, 'Rahim');
  assert.strictEqual(s.step, 'qualify_need');
});
test('stays put and re-asks when input is not a name', () => {
  const s = kb.advanceQualification({ step: 'qualify_name' }, 'I need braces');
  assert.strictEqual(s.step, 'qualify_name');
  assert.strictEqual(s.name, undefined);
});
test('need → done', () => {
  const s = kb.advanceQualification({ step: 'qualify_need', name: 'Rahim' }, 'I want braces');
  assert.strictEqual(s.need, 'I want braces');
  assert.strictEqual(s.step, 'done');
});
test('empty need does not complete the flow', () => {
  const s = kb.advanceQualification({ step: 'qualify_need' }, '   ');
  assert.strictEqual(s.step, 'qualify_need');
});
test('does not mutate the input state object', () => {
  const orig = { step: 'qualify_name' };
  kb.advanceQualification(orig, 'Rahim');
  assert.deepStrictEqual(orig, { step: 'qualify_name' });
});

console.log('\nmakeLead / makeAppointment');
test('qualified lead is flagged', () => {
  const l = kb.makeLead({ chatId: 'c1', pushName: 'Rahim', st: { name: 'Rahim', need: 'braces', step: 'done' } });
  assert.strictEqual(l.qualified, true);
  assert.strictEqual(l.status, 'new');
  assert.ok(l.createdAt);
});
test('unqualified lead falls back to pushname', () => {
  const l = kb.makeLead({ chatId: 'c1', pushName: 'Rahim', st: { step: 'qualify_name' } });
  assert.strictEqual(l.name, 'Rahim');
  assert.strictEqual(l.qualified, false);
});
test('appointment carries the time', () => {
  const a = kb.makeAppointment({ chatId: 'c1', pushName: 'R', st: {}, text: 'book saturday 4pm' });
  assert.ok(/saturday 4pm/i.test(a.when));
  assert.strictEqual(a.status, 'pending');
});

console.log('\nupsertLead (regression: lead row must be upgraded, not duplicated)');
test('inserts when absent', () => {
  const arr = [];
  kb.upsertLead(arr, { chatId: 'c1', pushName: 'R', st: { step: 'qualify_name' } });
  assert.strictEqual(arr.length, 1);
  assert.strictEqual(arr[0].qualified, false);
});
test('upgrades the existing row when qualification completes', () => {
  const arr = [];
  // First contact: identified as a lead, name/need still unknown.
  kb.upsertLead(arr, { chatId: 'c1', pushName: 'Sumaiya', st: { step: 'qualify_name' } });
  const createdAt = arr[0].createdAt;
  // Later: name and need captured.
  kb.upsertLead(arr, { chatId: 'c1', pushName: 'Sumaiya', st: { name: 'Sumaiya Begum', need: 'needs denture', step: 'done' } });
  assert.strictEqual(arr.length, 1, 'must NOT create a duplicate row');
  assert.strictEqual(arr[0].name, 'Sumaiya Begum');
  assert.strictEqual(arr[0].need, 'needs denture');
  assert.strictEqual(arr[0].qualified, true);
  assert.strictEqual(arr[0].createdAt, createdAt, 'createdAt must be preserved');
});
test('does not clobber a client-edited status', () => {
  const arr = [{ chatId: 'c1', name: 'X', status: 'contacted', createdAt: 'ORIG' }];
  kb.upsertLead(arr, { chatId: 'c1', pushName: 'X', st: { name: 'X', need: 'y', step: 'done' } });
  assert.strictEqual(arr[0].status, 'contacted');
  assert.strictEqual(arr[0].createdAt, 'ORIG');
  assert.strictEqual(arr[0].need, 'y');
});
test('many upserts stay at one row', () => {
  const arr = [];
  for (let i = 0; i < 5; i++) kb.upsertLead(arr, { chatId: 'c1', pushName: 'R', st: { msgCount: i } });
  assert.strictEqual(arr.length, 1);
});

console.log('\nBengali numerals in bookings');
test('hasDigit sees Bengali digits but \\d does not', () => {
  assert.ok(kb.hasDigit('বিকাল ৪টায়'), 'should detect Bengali ৪');
  assert.ok(!/\d/.test('বিকাল ৪টায়'), 'guards why \\d alone was not enough');
  assert.ok(kb.hasDigit('4pm'));
  assert.ok(!kb.hasDigit('no digits here'));
});
test('Bangla booking with Bengali numeral is a booking request', () => {
  assert.ok(kb.isBookingRequest('শনিবার বিকাল ৪টায় অ্যাপয়েন্টমেন্ট'));
});
test('extracts the Bangla time', () => {
  const w = kb.extractTime('শনিবার বিকাল ৪টায় অ্যাপয়েন্টমেন্ট');
  assert.ok(w, 'expected a Bangla time value');
  // Regression: কাল ("tomorrow") is a substring of শনিবার ("Saturday"), which
  // silently booked every Saturday patient for the wrong day.
  assert.ok(/^শনিবার/.test(w), 'Saturday must win over the কাল substring, got: ' + w);
  assert.ok(/৪টায়/.test(w), 'should keep the Bengali time, got: ' + w);
  assert.ok(!/কাল/.test(w), 'must not read Saturday as "tomorrow", got: ' + w);
});
test('standalone Bangla "কাল" is still tomorrow', () => {
  assert.strictEqual(kb.extractDay('কাল সন্ধ্যা ৬টায়'), 'কাল');
});
test('Bangla weekday names are recognised', () => {
  assert.strictEqual(kb.extractDay('রবিবার'), 'রবিবার');
  assert.strictEqual(kb.extractDay('বৃহস্পতিবার'), 'বৃহস্পতিবার');
  assert.strictEqual(kb.extractDay('সোমবার সকাল'), 'সোমবার');
});
test('English booking still extracts clock time', () => {
  assert.ok(/4pm/.test(kb.extractTime('book saturday 4pm')));
});

console.log('\nisStop');
for (const t of ['stop', ' STOP ', 'বন্ধ', 'end']) test(`"${t}" stops`, () => assert.ok(kb.isStop(t)));
test('"stop payment" does not stop', () => assert.ok(!kb.isStop('stop payment')));

console.log(`\n${passed} passed, ${failed} failed\n`);
process.exit(failed ? 1 : 0);