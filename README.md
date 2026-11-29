# WhatsApp Auto-Reply Bot — Product Kit

**What you sell:** a bot on the client's own WhatsApp number that answers their
repeat questions, captures leads, and books appointments — even at 11pm when
they're closed.

**Status:** code is built and tested. 66 unit tests + end-to-end conversation
simulation pass. Run them yourself:

```
node test/kb.test.js              # 66 assertions
node test/conversation.demo.js    # watch 6 simulated conversations
```

---

## 1. What it does (say this on the call)

1. Replies instantly to common questions — prices, timings, services
2. Answers in Bangla or English, matching what the customer writes in
3. Captures the customer's name and what they need into a lead list
4. Takes appointment requests with the day and time
5. Passes anything it doesn't know to a human, and says so
6. Logs every single conversation so the owner can read it later

**Cost to the client: zero.** Runs on their phone, no monthly API bill unless
they want the smarter AI mode.

---

## 2. Run it yourself

```
cd C:/Users/Bappi/Desktop/hermes-storage/money-kits/whatsapp-bot
node auto-reply-bot.js client-template
```

It prints a QR code. Scan it from the client's phone:
WhatsApp → Linked Devices → Link a Device. Done.

The session is saved, so it reconnects on its own after a restart.

**First run needs:** `npm install whatsapp-web.js qrcode-terminal qrcode`

---

## 3. Onboarding a new client

```
cp -r client-template clients/zahir-dental
```

Then edit two files in `clients/zahir-dental/`:

**`config.json`** — business name, greeting, menu, escalation message,
and optionally an LLM key under `llm.apiKey` (leave `""` for free
keyword mode).

**`knowledge.md`** — their actual prices, timings and services. One `## Heading`
per topic. Write it in both Bangla and English; that's what customers ask in.

That's the whole onboarding. No code changes.

---

## 4. Two modes

| Mode | Setup | Cost | Use when |
|---|---|---|---|
| **Keyword** (default) | `llm.apiKey` = `""` | Free forever | Client has 10-20 FAQs. This is 90% of cases. |
| **LLM** | paste any OpenAI-compatible key | Pennies | Client gets messy, varied questions. Uses Groq free tier for near-zero cost. |

In LLM mode the model is told to answer *only* from knowledge.md and to reply
`__NO_ANSWER__` if it doesn't know — so it escalates instead of inventing a
price. The keyword threshold is tuned the same way: if nothing scores above
0.34 the bot says "let me get someone to help" instead of guessing.

---

## 5. Pricing

| Tier | Price | What they get |
|---|---|---|
| **Starter** | ৳5,000 setup + ৳2,000/mo | Up to 15 FAQs, lead capture, booking requests, 1 language |
| **Pro** | ৳12,000 setup + ৳4,000/mo | Unlimited FAQs, AI mode, Bangla + English, monthly report, priority changes |
| **Multi-number** | +৳3,000/mo each | Same bot on their shop / support / personal number |

First client: do it for ৳3,000 setup + ৳1,500/mo in exchange for a **video
testimonial and permission to use their logo**. That single testimonial is
worth more than three months of cold messaging.

**Why they say yes:** one missed enquiry on a WhatsApp business number is a
lost customer. Most owners can't reply at 11pm and have no idea how many
messages they miss.

---

## 6. Files

```
auto-reply-bot.js          the sellable bot — one folder per client
lib/kb.js                  decision logic (tested in isolation)
client-template/
  config.json              per-client settings — edit this
  knowledge.md             per-client FAQ content — edit this
test/
  kb.test.js               66 unit assertions
  conversation.demo.js     6 simulated customer conversations
```

Client data lands in `<client>/data/`:
`leads.json` · `appointments.json` · `conversation-log.jsonl` (full transcript)

---

## 7. Language handling (this is the differentiator)

Both Bangla and English work. Getting there required fixing real bugs that
would have shipped broken:

- Bangla vowel signs are Unicode **combining marks**, not letters. A
  `\p{L}`-only tokenizer shredded `দাঁতের` into single letters and made every
  Bangla search silently fail. The tokenizer now includes `\p{M}`.
- Bangla digits (`৪`) are **not** matched by `\d`. Booking detection now uses
  an explicit digit range.
- `কাল` ("tomorrow") is a substring of `বিকাল` ("afternoon"), and `শনিবার`
  ("Saturday") was missing from the weekday list. Together these recorded
  Saturday-afternoon bookings as "tomorrow" — the clinic would have called
  patients on the wrong day. Now pinned by regression tests.

A competitor whose bot answers Bangla customers in English loses them. This is
the thing to demo.

---

## 8. Demo script (for the sales call)

Show, don't describe:

1. Message the bot "ফিলিং দাম কত" → it replies in Bangla with the real price
2. Message "is there parking?" → it answers from their FAQ, in English
3. Message "book appointment saturday 4pm" → it confirms and logs the time
4. Message something it doesn't know ("do you sell dentures?") → it says it
   will get someone, and asks the customer's name
5. Open `data/leads.json` on screen — there's the name, captured automatically
6. Message "let me talk to a manager" → immediate human handoff

Then: *"That's every message you get while you're closed, at 2am. What time do
you close?"*

---

## 9. Known limits (be honest, it builds trust)

- One number per client folder. Multi-number is priced as an add-on.
- Booking requests are **captured, not written to a real calendar** — the
  client confirms by phone. Wiring Google Calendar is your upsell.
- Runs on a computer, not the cloud. If their PC is off, the bot is off. For a
  clinic that open 10 hours a day that's fine; be explicit about it.
- WhatsApp's unofficial client can break when they update. Say so upfront.