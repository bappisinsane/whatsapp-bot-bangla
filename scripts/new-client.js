/* Zero-dependency onboarding helper.
 * Creates a new client folder from the template.
 *
 *   node scripts/new-client.js "Zahir Dental Care" zahir-dental
 *   node scripts/new-client.js "Blue Square Boutique" blue-square
 */
const fs = require('fs');
const path = require('path');
const readline = require('readline');

const root = path.join(__dirname, '..');
const tplDir = path.join(root, 'client-template');

const businessName = process.argv[2];
const slug = process.argv[3] ||
  (businessName || '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');

if (!businessName || !slug) {
  console.error('Usage: node scripts/new-client.js "Business Name" [folder-slug]');
  process.exit(1);
}

const dest = path.join(root, 'clients', slug);
if (fs.existsSync(dest)) {
  console.error(`Already exists: ${dest}`);
  process.exit(1);
}

fs.mkdirSync(dest, { recursive: true });
for (const f of ['config.json', 'knowledge.md']) {
  fs.copyFileSync(path.join(tplDir, f), path.join(dest, f));
}
fs.mkdirSync(path.join(dest, 'data'), { recursive: true });

// Apply the business name to config.json.
const cfgPath = path.join(dest, 'config.json');
const cfg = JSON.parse(fs.readFileSync(cfgPath, 'utf8'));
cfg.businessName = businessName;
fs.writeFileSync(cfgPath, JSON.stringify(cfg, null, 2));

// Scaffold knowledge.md so the client never starts from an empty file.
const kbPath = path.join(dest, 'knowledge.md');
const scaffold = `# ${businessName} — Knowledge Base
# The bot answers ONLY from this file.
# Rules: one "## Heading" per topic. Short paragraphs. Plain text.
# Write each topic in Bangla AND English — customers ask in both.

## Opening hours

## Main services and prices

## Booking an appointment

## Location and parking

## Payment methods

## খোলার সময়

## সেবা ও ফি

## অ্যাপয়েন্টমেন্ট

## ঠিকানা
`;
fs.writeFileSync(kbPath, scaffold);

console.log(`
Created client: ${dest}

Next steps:
  1. Edit the FAQ content:   ${kbPath}
  2. Tune messages/settings: ${cfgPath}
  3. Start the bot:          node auto-reply-bot.js clients/${slug}
  4. Scan the QR with the client's phone (Linked Devices)
`);