import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { resetDemoData } from './resetDemo.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const demoAssetsDir = path.resolve(__dirname, '../demo-assets');
const BASE = process.env.API_URL || 'http://localhost:5000';

function findAsset(prefix) {
  if (!fs.existsSync(demoAssetsDir)) return null;
  const files = fs.readdirSync(demoAssetsDir);
  const match = files.find((f) => f.toLowerCase().startsWith(prefix.toLowerCase()));
  return match ? path.join(demoAssetsDir, match) : null;
}

async function postDemoReport({ type, user_name, title, description, hidden_details, location, assetPath }) {
  const form = new FormData();
  form.append('type', type);
  form.append('user_name', user_name);
  form.append('title', title);
  form.append('description', description);
  if (hidden_details) form.append('hidden_details', hidden_details);
  form.append('location', location);
  form.append('event_time', new Date().toISOString().slice(0, 16));
  form.append('is_demo', '1');

  if (assetPath) {
    const ext = path.extname(assetPath).toLowerCase();
    const mime = ext === '.png' ? 'image/png' : ext === '.webp' ? 'image/webp' : 'image/jpeg';
    const blob = new Blob([fs.readFileSync(assetPath)], { type: mime });
    form.append('image', blob, path.basename(assetPath));
  }

  const res = await fetch(`${BASE}/api/reports`, {
    method: 'POST',
    headers: { 'x-role': type === 'lost' ? 'Owner' : 'Finder', 'x-user': user_name },
    body: form,
  });
  const data = await res.json();
  if (!res.ok) {
    throw new Error(`Failed to create ${type} demo report: ${data.error || res.status}`);
  }
  return data.report;
}

async function run() {
  console.log('1. Clearing previous demo data (is_demo=1)...');
  resetDemoData();

  const lostAsset = findAsset('lost');
  const foundAsset = findAsset('found');
  if (!lostAsset && !foundAsset) {
    console.log('Note: No images found in /server/demo-assets; running demo seed in text-only mode.');
  }

  console.log('2. Submitting demo LOST report via POST /api/reports (real Intake Agent)...');
  const lostReport = await postDemoReport({
    type: 'lost',
    user_name: 'Demo Owner',
    title: 'Black leather wallet',
    description: 'Black bifold leather wallet lost near the main library.',
    location: 'Library',
    assetPath: lostAsset,
  });
  console.log(`   Created Lost Report #${lostReport.id} (category=${lostReport.category})`);

  console.log('3. Submitting demo FOUND report via POST /api/reports (real Intake Agent)...');
  const foundReport = await postDemoReport({
    type: 'found',
    user_name: 'Demo Finder',
    title: 'Black leather wallet',
    description: 'Found a black bifold leather wallet at the library desk.',
    hidden_details: 'silver scratch on the bottom-right corner, library card inside',
    location: 'Library desk',
    assetPath: foundAsset,
  });
  console.log(`   Created Found Report #${foundReport.id} (category=${foundReport.category})`);

  console.log('4. Running Detective Agent matching...');
  const rematchRes = await fetch(`${BASE}/api/reports/${lostReport.id}/rematch`, { method: 'POST' });
  const rematchData = await rematchRes.json();
  const match = rematchData.matches?.[0];

  console.log('\n=== DEMO READY ===');
  console.log(`Lost Report ID:  #${lostReport.id} (user: "Demo Owner")`);
  console.log(`Found Report ID: #${foundReport.id} (user: "Demo Finder")`);
  if (match) {
    console.log(`Match ID:        #${match.id} (score=${match.score}, label=${match.confidence_label})`);
  }
  console.log('\nWalkthrough Steps:');
  console.log('1. Set Role = "Owner", User = "Demo Owner", go to Matches -> click "Verify ownership".');
  console.log('2. Answer with hidden details: "silver scratch on the bottom-right corner, library card inside".');
  console.log('3. Set Role = "Admin", go to Admin -> click "Approve" to generate the handover plan.');
  console.log('4. Open Recovery on the match: confirm as "Demo Owner" (Owner) and "Demo Finder" (Finder).');
}

run().catch((err) => {
  console.error('Seed failed:', err.message);
  process.exit(1);
});
