/*
 * PRODUCTIZED WhatsApp Auto-Reply Bot  —  v1.1
 * ==========================================
 * This is the version you sell. It runs unattended: no Hermes in the loop,
 * no screenshot polling, no human needed. Each client gets their own folder
 * with config.json + knowledge.md.
 *
 * WHAT IT DOES
 *   1. Answers FAQ questions from the client's knowledge.md
 *   2. Qualifies leads (captures name / need into data/leads.json)
 *   3. Books appointments into data/appointments.json
 *   4. Escalates to a human when it doesn't know, or when asked
 *   5. Writes a full audit log to data/conversation-log.jsonl
 *
 * Runs FREE in keyword mode (no API key). Add any OpenAI-compatible key in
 * config.json → llm.apiKey for smarter answers.
 *
 * RUN:  node auto-reply-bot.js <client-folder>
 * TEST: node test/kb.test.js
 */

const { Client, LocalAuth } = require('whatsapp-web.js');
const qrcode = require('qrcode-terminal');
const fs = require('fs');
const path = require('path');
const kb = require('./lib/kb');

// ---------------------------------------------------------------------------
// Config
// ---------------------------------------------------------------------------
const clientDir = process.argv[2];
if (!clientDir) {
  console.error('Usage: node auto-reply-bot.js <client-folder>');
  console.error('Example: node auto-reply-bot.js clients/zahir-dental');
  process.exit(1);
}
const cfgPath = path.join(clientDir, 'config.json');
if (!fs.existsSync(cfgPath)) {
  console.error(`No config.json in ${clientDir}`);
  process.exit(1);
}
const cfg = JSON.parse(fs.readFileSync(cfgPath, 'utf8'));

const dataDir = path.join(clientDir, 'data');
fs.mkdirSync(dataDir, { recursive: true });

const kbPath = path.join(clientDir, 'knowledge.md');
const KB_TEXT = fs.existsSync(kbPath) ? fs.readFileSync(kbPath, 'utf8') : '';

function load(name, fallback) {
  const p = path.join(dataDir, name);
  return fs.existsSync(p) ? JSON.parse(fs.readFileSync(p, 'utf8')) : fallback;
}
const state = load('state.json', {});
const leads = load('leads.json', []);
const appointments = load('appointments.json', []);
const writeJson = (name, obj) => fs.writeFileSync(path.join(dataDir, name), JSON.stringify(obj, null, 2));

const logPath = path.join(dataDir, 'conversation-log.jsonl');
function logLine(chatId, direction, text, extra = {}) {
  fs.appendFileSync(logPath, JSON.stringify({
    ts: new Date().toISOString(), chatId, direction, text, ...extra,
  }) + '\n');
}

// ---------------------------------------------------------------------------
// Optional LLM answer
// ---------------------------------------------------------------------------
async function answerWithLLM(question, chatId) {
  if (!cfg.llm || !cfg.llm.apiKey) return null;
  const sys =
    `You are the WhatsApp assistant for "${cfg.businessName}". ` +
    `Answer ONLY from the knowledge below. If the answer is not in it, reply with exactly: __NO_ANSWER__\n` +
    `Keep replies under 60 words, plain text, no markdown.\n\nKNOWLEDGE:\n${KB_TEXT}`;

  const messages = [{ role: 'system', content: sys }];
  if (cfg.llm.history && state[chatId]?.history) {
    for (const h of state[chatId].history.slice(-4)) messages.push({ role: h.role, content: h.content });
  }
  messages.push({ role: 'user', content: question });

  try {
    const res = await fetch(cfg.llm.endpoint, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${cfg.llm.apiKey}` },
      body: JSON.stringify({ model: cfg.llm.model, messages, max_tokens: 200, temperature: 0.2 }),
    });
    const data = await res.json();
    const text = data?.choices?.[0]?.message?.content?.trim()
      || data?.message?.content?.trim()
      || data?.response?.trim();
    if (!text || text.includes('__NO_ANSWER__')) return null;
    return text;
  } catch (e) {
    console.error('   LLM error → keyword fallback:', e.message);
    return null;
  }
}

// ---------------------------------------------------------------------------
// Conversation flow
// ---------------------------------------------------------------------------
const GREETING = cfg.greeting || `Hi! Thanks for messaging ${cfg.businessName}. How can I help you today?`;

function getState(chatId) {
  if (!state[chatId]) state[chatId] = { step: 'greet', history: [], msgCount: 0 };
  return state[chatId];
}

function fill(msg, vars = {}) {
  return (msg || '').replace(/\{(\w+)\}/g, (_, k) => vars[k] ?? '');
}

/** Upsert a lead row for a chatId (never creates duplicates). */
function recordLead(chatId, pushName, st) {
  kb.upsertLead(leads, { chatId, pushName, st });
  writeJson('leads.json', leads);
}

async function handleMessage(msg, chatId, pushName) {
  const text = (msg.body || '').trim();
  if (!text) return;

  const st = getState(chatId);
  st.msgCount += 1;
  logLine(chatId, 'in', text, { from: pushName });

  if (kb.isStop(text)) {
    st.step = 'greet'; st.name = null; st.need = null;
    writeJson('state.json', state);
    return reply(chatId, 'Okay, paused. Send "hi" whenever you want to continue.');
  }

  if (kb.wantsHuman(text)) {
    logLine(chatId, 'out', '[escalated]', { reason: 'customer asked for human' });
    return reply(chatId, cfg.escalationMessage ||
      `Of course — I'm passing this to the team now. They usually reply during working hours.`);
  }

  if (st.step === 'greet') {
    // Advance to 'idle' so the next message is handled as a real question.
    // (Leaving this as 'greet' makes the bot re-send the greeting forever.)
    st.step = 'idle';
    writeJson('state.json', state);
    return reply(chatId, [GREETING, cfg.quickMenu].filter(Boolean).join('\n\n'));
  }

  if (st.step.startsWith('qualify')) {
    const before = st.step;
    Object.assign(st, kb.advanceQualification(st, text));
    if (before === 'qualify_name' && st.step === 'qualify_name') {
      // Input wasn't a usable name — re-ask.
      writeJson('state.json', state);
      return reply(chatId, cfg.askName || 'Sure — may I take your name?');
    }
    // Always upsert: qualification may have completed, which must upgrade the
    // lead row written earlier when the visitor was first identified.
    recordLead(chatId, pushName, st);
    if (st.step === 'done') {
      writeJson('state.json', state);
      return reply(chatId, fill(cfg.bookedMessage || 'Thank you {name}! Noted: {need}. The team will contact you shortly.', st));
    }
    writeJson('state.json', state);
    return reply(chatId, cfg.askNeed || 'Thanks! What would you like help with?');
  }

  if (kb.isBookingRequest(text)) {
    const entry = kb.makeAppointment({ chatId, pushName, st, text });
    appointments.push(entry);
    writeJson('appointments.json', appointments);
    logLine(chatId, 'out', '[appointment requested]', entry);
    return reply(chatId, fill(cfg.confirmBookingMessage || `Booked${entry.when ? ` for ${entry.when}` : ''}. We'll confirm by phone shortly.`, entry));
  }

  if (kb.isQuestion(text)) {
    const viaLLM = await answerWithLLM(text, chatId);
    const answer = viaLLM || kb.answerFromKB(KB_TEXT, text);
    st.history.push({ role: 'user', content: text });
    if (answer) {
      if (viaLLM) st.history.push({ role: 'assistant', content: answer });
      writeJson('state.json', state);
      return reply(chatId, answer);
    }
    logLine(chatId, 'out', '[no answer found]', { q: text });
    st.step = 'qualify_name';
    writeJson('state.json', state);
    recordLead(chatId, pushName, st);
    return reply(chatId, cfg.noAnswerMessage ||
      `I'm not sure about that one — let me get someone from the team to help. Can I take your name?`);
  }

  // Short non-question opening message → treat as a potential lead.
  if (st.msgCount <= 2) {
    st.step = 'qualify_name';
    writeJson('state.json', state);
    recordLead(chatId, pushName, st);
    return reply(chatId, cfg.askName || 'Sure — may I take your name?');
  }

  return reply(chatId, cfg.fallbackMessage ||
    'Could you rephrase that, or ask a question about our services?');
}

function reply(chatId, text) {
  logLine(chatId, 'out', text);
  return client.sendMessage(chatId, text);
}

// ---------------------------------------------------------------------------
// Wiring
// ---------------------------------------------------------------------------
const client = new Client({
  authStrategy: new LocalAuth({ dataPath: path.join(clientDir, 'session') }),
  puppeteer: {
    headless: true,
    executablePath: process.env.CHROME_PATH || 'C:/Program Files/Google/Chrome/Application/chrome.exe',
    args: ['--no-sandbox', '--disable-setuid-sandbox'],
  },
});

client.on('qr', (qr) => {
  console.log(`\n📱 Scan this QR in WhatsApp → Linked Devices (${cfg.businessName}):`);
  qrcode.generate(qr, { small: true });
});

client.on('ready', () => {
  console.log(`\n✅ Auto-reply bot LIVE for "${cfg.businessName}"`);
  console.log(`   KB sections: ${kb.kbSections(KB_TEXT).length}`);
  console.log(`   Mode: ${cfg.llm?.apiKey ? cfg.llm.model : 'free keyword mode'}`);
  console.log(`   Log: ${logPath}\n`);
});

client.on('disconnected', (reason) => {
  console.log('🔌 Disconnected:', reason);
  setTimeout(() => client.initialize(), 5000);
});

client.on('message', async (msg) => {
  if (msg.fromMe) return;
  const chatId = msg.from;
  let pushName = chatId;
  try {
    const contact = await msg.getContact();
    pushName = contact?.pushname || contact?.name || chatId;
  } catch (e) { /* keep id */ }

  console.log(`📨 ${pushName}: ${msg.body}`);
  try {
    await handleMessage(msg, chatId, pushName);
  } catch (e) {
    console.error('   handler error:', e.message);
    try { await reply(chatId, 'Sorry — something went wrong on my end. Please try again.'); }
    catch (_) { /* dead */ }
  }
});

client.initialize();

console.log(`🚀 WhatsApp auto-reply bot for ${cfg.businessName}`);
console.log(`   Config: ${cfgPath}\n`);