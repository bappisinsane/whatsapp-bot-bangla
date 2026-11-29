/*
 * Pure logic for the auto-reply bot: knowledge retrieval + lead extraction.
 * Deliberately free of whatsapp-web.js imports so it can be unit-tested.
 *
 * Design rules that the tests pin down:
 *  - The KB preamble (comment block before the first ## heading) is dropped:
 *    it must never be retrievable as an "answer".
 *  - Tokenizing must be Unicode-aware AND aware that Bangla vowel signs are
 *    \p{M} combining marks, not \p{L}. Ignoring \p{M} shreds "দাঁতের" into
 *    single letters and makes every Bangla query look empty.
 *  - Bengali patterns avoid \b, which does not behave around combining marks
 *    and the Bangla nukta (U+09BC).
 *  - Name detection must reject whole sentences, not just things with digits.
 *  - Time extraction must combine weekday + clock time into one value.
 */

// A token = one base letter/digit followed by any combining marks.
// \p{M} is what keeps Bengali words intact.
const TOKEN_RE = /[\p{L}\p{N}][\p{L}\p{N}\p{M}]*/gu;

function words(text) {
  return (text || '').toLowerCase().match(TOKEN_RE) || [];
}

// Function words carry no topical signal — "what is the price of braces"
// should be scored on braces/price, not on what/is/the.
const COMMON_WORDS = new Set([
  'the', 'and', 'for', 'you', 'are', 'was', 'with', 'that', 'this', 'have', 'has',
  'not', 'but', 'all', 'can', 'will', 'your', 'our', 'its', 'from', 'what', 'how',
  'why', 'when', 'where', 'which', 'who', 'did', 'does', 'do',
  'আমি', 'আপনি', 'আপনার', 'আমার', 'এই', 'সেই', 'আর', 'কি', 'কোন', 'কিভাবে',
  'কবে', 'কোথায়', 'চাই', 'চায়', 'হবে', 'না', 'এবং', 'জন্য', 'সাথে', 'এর', 'ও',
  'কি', 'হয়', 'আছে', 'দিয়ে', 'তো', 'যদি',
]);

/** Split a KB into topic sections. Drops the leading comment/preamble block. */
function splitKB(kbText) {
  if (!kbText || !kbText.trim()) return [];
  const raw = kbText.split(/\n(?=##\s)/).map((s) => s.trim()).filter(Boolean);
  // Everything before the first "## " heading is preamble — drop it.
  const firstHeading = raw.findIndex((s) => /^##\s/m.test(s));
  return firstHeading === -1 ? [] : raw.slice(firstHeading);
}

function kbSections(kbText) {
  return splitKB(kbText).map((s) => ({
    title: (s.match(/^##\s+(.+)$/m) || [, s.split('\n')[0]])[1].trim(),
    body: s,
  }));
}

// Minimum token length for scoring. Two-letter function words ("is", "an",
// "of", "to", "am") appear in nearly every section and otherwise give every
// unrelated question a non-zero score — which made the bot answer "the
// airspeed velocity of an unladen swallow" with the clinic hours.
const MIN_SCORE_TOKEN = 3;

function contentTokens(text) {
  return words(text).filter((w) => w.length >= MIN_SCORE_TOKEN && !COMMON_WORDS.has(w));
}

function keywordScore(section, q) {
  const uniq = [...new Set(contentTokens(section.body))];
  const qw = contentTokens(q);
  if (qw.length === 0 || uniq.length === 0) return 0;
  let hits = 0;
  for (const w of qw) if (uniq.includes(w)) hits++;
  return hits / Math.sqrt(qw.length);
}

const ANSWER_THRESHOLD = 0.34;

/** Best-matching section body, or null when nothing clears the threshold. */
function answerFromKB(kbText, question, threshold = ANSWER_THRESHOLD) {
  const sections = kbSections(kbText);
  if (!sections.length) return null;
  let best = null, bestScore = 0;
  for (const s of sections) {
    const sc = keywordScore(s, question);
    if (sc > bestScore) { bestScore = sc; best = s; }
  }
  return bestScore >= threshold ? best.body : null;
}

const QUESTION_EN = /^(how|what|when|where|which|why|price|cost|do|does|is|can|are)\b/i;
const QUESTION_EN_SUB = /(price|cost|fee|charge|rate|available|open|closed|hours?|address|location|parking|payment|installment|discount|appointment)/i;
// Bengali interrogatives and topic words, matched by substring (no \b: it is
// unreliable next to combining marks / the Bangla nukta).
const QUESTION_BN = /(কি|কী|কোন|কিভাবে|কবে|কোথায়|দাম|ফিস|খরচ|চিকিৎসা|উপস্থিত|খোলা|ঠিক আছে|ঠিকানা|পার্কিং|পেমেন্ট|অ্যাপয়েন্টমেন্ট)/;

function isQuestion(text) {
  if (!text) return false;
  const t = text.trim();
  if (/[?؟]/.test(t)) return true;
  if (QUESTION_EN.test(t) || QUESTION_EN_SUB.test(t)) return true;
  return QUESTION_BN.test(t);
}

const HUMAN_EN = /\b(human|agent|representative|manager|owner|real person)\b/i;
const HUMAN_BN = /(সরাসরি|ম্যানেজার|অপারেটর|কেউ আছে)/;

function wantsHuman(text) {
  if (!text) return false;
  return HUMAN_EN.test(text) || HUMAN_BN.test(text);
}

const BOOKING_EN = /\b(appointment|book|booking|reserve|slot)\b/i;
const BOOKING_BN = /(বুক|অ্যাপয়েন্টমেন্ট|সময় নিশ্চিত)/;

// Any digit, in any script. Bengali numerals (০-৯) are NOT matched by \d, so a
// Bangla booking like "শনিবার বিকাল ৪টায় অ্যাপয়েন্টমেন্ট" would otherwise fall
// through to the FAQ branch instead of being booked.
const ANY_DIGIT = /[0-9\u09E6-\u09EF]/;

function hasDigit(text) {
  return ANY_DIGIT.test(text || '');
}

function isBookingRequest(text) {
  if (!text) return false;
  if (!hasDigit(text)) return false;         // a booking always names a time
  return BOOKING_EN.test(text) || BOOKING_BN.test(text);
}

// Bengali days: শনিবার (Sat), রবিবার (Sun), সোমবার, মঙ্গলবার, বুধবার,
// বৃহস্পতিবার, শুক্রবার, আজ (today), কাল (tomorrow), পরশু (day after).
//
// Two traps here, both of which silently mis-book patients on the wrong day:
//  1. কাল ("tomorrow") is a SUBSTRING of বিকাল ("afternoon") — so
//     "শনিবার বিকাল ৪টায়" used to extract the day as "কাল" = tomorrow.
//  2. The long weekday names must be tried BEFORE the short ones, and
//     শনিবার must be in the list at all.
const DAY_EN = /\b(today|tomorrow|monday|tuesday|wednesday|thursday|friday|saturday|sunday)\b/i;
const DAY_BN_LONG = /(সপ্তাহবার|রবিবার|সোমবার|মঙ্গলবার|বুধবার|বৃহস্পতিবার|শুক্রবার|শনিবার)/;
// (?<!বি) keeps বিকাল (afternoon) from reading as কাল (tomorrow).
const DAY_BN_SHORT = /(?<!বি)কাল|(?<!বু)আজ|পরশু/;
const CLOCK_RE = /\b\d{1,2}\s*[:.]\s*\d{2}\s*(am|pm)?\b|\b\d{1,2}\s*(am|pm)\b/i;
// Bengali numerals + the Bangla o'clock markers (৪টা, ৪টায়, ৪টার).
// Ordered longest-suffix-first so "৪টায়" is not truncated to "৪টা".
const CLOCK_BN = /[০-৯]{1,2}\s*(টায়|টার|টা)/;

/** Extract a day word: English weekdays, or Bengali days, longest first. */
function extractDay(text) {
  if (!text) return null;
  const t = text.toLowerCase();
  return t.match(DAY_EN)?.[0]
    || t.match(DAY_BN_LONG)?.[0]
    || t.match(DAY_BN_SHORT)?.[0]
    || null;
}

/** Combine an adjacent weekday and clock time into a single value. */
function extractTime(text) {
  if (!text) return null;
  const t = text.toLowerCase();
  const day = extractDay(t);
  const clock = t.match(CLOCK_RE)?.[0] || t.match(CLOCK_BN)?.[0];
  if (day && clock) return `${day} ${clock}`.trim();
  return clock || day || null;
}

const NAME_RE = /^[\p{L}][\p{L}\p{M} .'-]{1,40}$/u;

// Words that prove the input is a sentence, not a name. English only: for
// Bangla we compare the raw token against a Bangla list below.
const SENTENCE_WORDS_EN = new Set([
  'i', 'me', 'my', 'im', 'need', 'want', 'call', 'please', 'is', 'am',
  'are', 'do', 'you', 'we', 'he', 'she', 'they', 'it', 'can', 'could', 'would',
  'will', 'have', 'has', 'get', 'got', 'know', 'think', 'help', 'send',
  'book', 'appointment', 'tomorrow', 'today', 'tonight', 'morning', 'evening',
  'question', 'price', 'cost', 'how', 'what', 'when', 'where', 'which', 'who',
  'why', 'no', 'yes', 'ok', 'okay', 'hi', 'hello', 'thanks', 'thank', 'bye',
  'here', 'there', 'and', 'but', 'for', 'with', 'from', 'this', 'that',
]);

const SENTENCE_WORDS_BN = new Set([
  'আমি', 'আমার', 'আপনি', 'আপনার', 'চাই', 'চায়', 'দরকার', 'থেকে', 'কোথায়',
  'কবে', 'কিভাবে', 'কত', 'বলুন', 'জানতে', 'চাইলে', 'একটু',
]);

/**
 * A name is 1-3 words, letters/marks only, and contains no word that signals
 * it's really a sentence ("I need braces" and "call me tomorrow" are rejected).
 */
function looksLikeName(text) {
  if (!text) return false;
  const t = text.trim();
  if (!t || /\d/.test(t)) return false;
  const parts = t.split(/\s+/);
  if (parts.length > 3) return false;
  if (!NAME_RE.test(t)) return false;

  for (const p of parts) {
    const raw = p.toLowerCase();
    if (SENTENCE_WORDS_BN.has(raw)) return false;
    const latin = raw.replace(/[^a-z]/g, '');
    if (latin && SENTENCE_WORDS_EN.has(latin)) return false;
  }
  return true;
}

/** Advance a qualification state machine. Returns a NEW state object. */
function advanceQualification(st, text) {
  const s = { ...st };
  if (s.step === 'qualify_name') {
    if (!text || !text.trim()) return s;         // nothing typed, re-ask
    if (!looksLikeName(text)) return s;          // not a name, re-ask
    s.name = text.trim();
    s.step = 'qualify_need';
    return s;
  }
  if (s.step === 'qualify_need' && text && text.trim()) {
    s.need = text.trim();
    s.step = 'done';
    return s;
  }
  return s;
}

function makeLead({ chatId, pushName, st }) {
  return {
    chatId,
    pushName,
    name: st.name || pushName,
    need: st.need || '',
    qualified: st.step === 'done',
    createdAt: new Date().toISOString(),
    status: 'new',
  };
}

/**
 * Insert or UPDATE the lead for a chatId.
 *
 * Upsert, not insert: a lead is first recorded the moment the bot decides the
 * visitor might be a lead (often *before* we know their name or need). When
 * qualification later finishes we must upgrade that same row, or the captured
 * name/need is thrown away and the client sees an empty lead.
 */
function upsertLead(leads, { chatId, pushName, st }) {
  const fresh = makeLead({ chatId, pushName, st });
  const i = leads.findIndex((l) => l.chatId === chatId);
  if (i === -1) {
    leads.push(fresh);
    return leads;
  }
  // Preserve the original createdAt and any fields the client has edited.
  leads[i] = {
    ...leads[i],
    ...fresh,
    createdAt: leads[i].createdAt,
    status: leads[i].status || fresh.status,
  };
  return leads;
}

function makeAppointment({ chatId, pushName, st, text }) {
  return {
    chatId,
    pushName,
    name: st.name || pushName,
    requested: text,
    when: extractTime(text),
    createdAt: new Date().toISOString(),
    status: 'pending',
  };
}

const STOP_RE = /^\s*(stop|বন্ধ|end)\s*$/i;

function isStop(text) {
  return STOP_RE.test((text || '').trim());
}

module.exports = {
  splitKB, kbSections, keywordScore, answerFromKB, ANSWER_THRESHOLD,
  isQuestion, wantsHuman, isBookingRequest, extractTime,
  looksLikeName, advanceQualification, makeLead, upsertLead, makeAppointment, isStop,
  hasDigit, extractDay,
};