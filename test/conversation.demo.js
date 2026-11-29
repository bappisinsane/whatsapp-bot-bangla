/*
 * End-to-end conversation simulation. Exercises the same state machine the
 * live bot uses, but with a stubbed sendMessage — so you can watch the whole
 * flow (greeting -> FAQ -> booking -> lead capture -> escalation) without a
 * phone or a WhatsApp login.
 *
 * Run:  node test/conversation.demo.js
 */
const fs = require('fs');
const path = require('path');
const os = require('os');
const kb = require('../lib/kb');

const clientDir = path.join(__dirname, '..', 'client-template');
const cfg = JSON.parse(fs.readFileSync(path.join(clientDir, 'config.json'), 'utf8'));
const KB_TEXT = fs.readFileSync(path.join(clientDir, 'knowledge.md'), 'utf8');

// Fresh temp data dir per run.
const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'wabot-demo-'));
const statePath = path.join(dataDir, 'state.json');
const leadsPath = path.join(dataDir, 'leads.json');
const apptPath = path.join(dataDir, 'appointments.json');

const state = {};
const leads = [];
const appointments = [];
const writeJson = (p, o) => fs.writeFileSync(p, JSON.stringify(o, null, 2));

function fill(msg, vars = {}) {
  return (msg || '').replace(/\{(\w+)\}/g, (_, k) => vars[k] ?? '');
}

// Mirrors handleMessage() in auto-reply-bot.js exactly.
async function handle(chatId, pushName, text) {
  const st = state[chatId] || (state[chatId] = { step: 'greet', history: [], msgCount: 0 });
  st.msgCount += 1;

  if (kb.isStop(text)) {
    Object.assign(st, { step: 'greet', name: null, need: null });
    writeJson(statePath, state);
    return 'Okay, paused. Send "hi" whenever you want to continue.';
  }
  if (kb.wantsHuman(text)) {
    return cfg.escalationMessage;
  }
  if (st.step === 'greet') {
    st.step = 'idle';
    writeJson(statePath, state);
    return [cfg.greeting, cfg.quickMenu].filter(Boolean).join('\n\n');
  }
  if (st.step.startsWith('qualify')) {
    const before = st.step;
    Object.assign(st, kb.advanceQualification(st, text));
    if (before === 'qualify_name' && st.step === 'qualify_name') {
      writeJson(statePath, state);
      return cfg.askName;
    }
    kb.upsertLead(leads, { chatId, pushName, st });
    writeJson(leadsPath, leads);
    if (st.step === 'done') {
      writeJson(statePath, state);
      return fill(cfg.bookedMessage, st);
    }
    writeJson(statePath, state);
    return cfg.askNeed;
  }
  if (kb.isBookingRequest(text)) {
    const entry = kb.makeAppointment({ chatId, pushName, st, text });
    appointments.push(entry);
    writeJson(apptPath, appointments);
    return fill(cfg.confirmBookingMessage, entry);
  }
  if (kb.isQuestion(text)) {
    // No API key configured -> pure keyword mode, exactly like the free tier.
    const answer = kb.answerFromKB(KB_TEXT, text);
    if (answer) return answer;
    st.step = 'qualify_name';
    writeJson(statePath, state);
    if (!leads.some((l) => l.chatId === chatId)) {
      kb.upsertLead(leads, { chatId, pushName, st });
      writeJson(leadsPath, leads);
    }
    return cfg.noAnswerMessage;
  }
  if (st.msgCount <= 2) {
    st.step = 'qualify_name';
    writeJson(statePath, state);
    kb.upsertLead(leads, { chatId, pushName, st });
    writeJson(leadsPath, leads);
    return cfg.askName;
  }
  return cfg.fallbackMessage;
}

// ---------------------------------------------------------------------------
const SCENARIOS = [
  {
    title: 'New patient asks about a price (English)',
    chatId: 'patient1@c.us', pushName: 'Rakib',
    script: [
      'hi',
      'how much is scaling and polishing?',
      'are you open on friday?',
      'is there parking available?',
    ],
  },
  {
    title: 'Bangla patient asks for a price',
    chatId: 'patient2@c.us', pushName: 'নুরুজ্জামান',
    script: ['হাই', 'ফিলিং দাম কত', 'শনিবার বিকাল ৪টায় অ্যাপয়েন্টমেন্ট'],
  },
  {
    title: 'Book by booking keyword',
    chatId: 'patient3@c.us', pushName: 'Tanvir',
    script: ['hello', 'book appointment saturday 4pm'],
  },
  {
    title: 'Unknown question escalates, then captures the name',
    chatId: 'patient4@c.us', pushName: 'Sumaiya',
    script: ['hi', 'do you sell dentures?', 'Sumaiya Begum', 'I lost a tooth and need a replacement'],
  },
  {
    title: 'Asks for a human directly',
    chatId: 'patient5@c.us', pushName: 'Javed',
    script: ['hi', 'can I talk to the manager please'],
  },
  {
    title: 'Visitor sends a bare message, bot qualifies',
    chatId: 'patient6@c.us', pushName: 'Farhan',
    script: ['hi', 'I want to fix my teeth'],
  },
];

(async () => {
  for (const sc of SCENARIOS) {
    console.log('\n' + '='.repeat(68));
    console.log('  ' + sc.title);
    console.log('='.repeat(68));
    for (const line of sc.script) {
      const out = await handle(sc.chatId, sc.pushName, line);
      console.log(`\n  ${sc.pushName}: ${line}`);
      console.log(`  BOT: ${String(out).replace(/\n/g, '\n       ')}`);
    }
  }

  console.log('\n' + '='.repeat(68));
  console.log('  CAPTURED DATA');
  console.log('='.repeat(68));
  console.log(`\nLEADS (${leads.length}):`);
  console.log(JSON.stringify(leads, null, 2));
  console.log(`\nAPPOINTMENTS (${appointments.length}):`);
  console.log(JSON.stringify(appointments, null, 2));

  // Assertions on the end-to-end result.
  const fails = [];
  // Regression: the bot used to stay in 'greet' forever and re-send the
  // greeting for every message. A greeting must appear exactly once/chat.
  for (const sc of SCENARIOS) {
    const msgs = [];
    for (const line of sc.script) msgs.push(await handle(sc.chatId, sc.pushName, line));
    const greetings = msgs.filter((m) => m.startsWith(cfg.greeting)).length;
    if (greetings > 1) fails.push(`${sc.title}: greeting sent ${greetings}x (should be 1)`);
  }
  if (!leads.some((l) => l.name === 'Sumaiya Begum' && l.qualified))
    fails.push('lead qualification did not complete for Sumaiya');
  if (appointments.length < 2)
    fails.push(`expected >=2 appointments, got ${appointments.length}`);
  if (!appointments.some((a) => /saturday/i.test(a.when || '')))
    fails.push('saturday appointment time not extracted');
  // The gibberish-question visitor must not be recorded as a qualified lead.
  if (leads.some((l) => l.qualified && !l.need))
    fails.push('a lead was marked qualified without a captured need');

  if (fails.length) {
    console.log('\nE2E FAILURES:');
    for (const f of fails) console.log('  - ' + f);
    process.exit(1);
  }
  console.log('\nE2E OK\n');
})();