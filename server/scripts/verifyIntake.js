import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import Database from 'better-sqlite3';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const serverRoot = path.resolve(__dirname, '..');
const projectRoot = path.resolve(serverRoot, '..');
const BASE = 'http://localhost:5000';

const results = [];

function record(check, passed, notes, actualResponse = null) {
  results.push({ check, status: passed ? 'PASS' : 'FAIL', notes });
  const prefix = passed ? 'PASS' : 'FAIL';
  console.log(`[${prefix}] ${check}: ${notes}`);
  if (!passed && actualResponse !== null) {
    console.log('  Actual response:', typeof actualResponse === 'string' ? actualResponse : JSON.stringify(actualResponse));
  }
}

async function run() {
  // Check a: GET /api/health
  try {
    const res = await fetch(`${BASE}/api/health`);
    const body = await res.json();
    const ok = res.status === 200 && body && body.ok === true;
    record('a. Health check', ok, ok ? 'GET /api/health returned {ok:true}' : `Unexpected status ${res.status}`, ok ? null : body);
  } catch (err) {
    record('a. Health check', false, `Request failed: ${err.message}`);
  }

  // Check b & c: Existing reports in DB
  let lostReports = [];
  let foundReports = [];
  try {
    const [lostRes, foundRes] = await Promise.all([
      fetch(`${BASE}/api/reports?type=lost`, { headers: { 'x-role': 'Owner' } }),
      fetch(`${BASE}/api/reports?type=found`, { headers: { 'x-role': 'Owner' } }),
    ]);
    const lostData = await lostRes.json();
    const foundData = await foundRes.json();
    lostReports = Array.isArray(lostData.reports) ? lostData.reports : [];
    foundReports = Array.isArray(foundData.reports) ? foundData.reports : [];

    console.log(`\nExisting reports: ${lostReports.length} lost, ${foundReports.length} found`);
    const allExisting = [...lostReports, ...foundReports];
    for (const r of allExisting) {
      console.log(`  - [${r.type}] id=${r.id}, category=${r.category}, public_attrs=${JSON.stringify(r.public_attrs)}`);
    }
    console.log('');

    record(
      'b. List existing reports',
      lostRes.ok && foundRes.ok,
      `Found ${lostReports.length} lost and ${foundReports.length} found reports`,
      lostRes.ok && foundRes.ok ? null : { lostData, foundData }
    );

    const flagged = [];
    for (const r of allExisting) {
      const attrs = r.public_attrs || {};
      const hasNonEmptyAttr = Object.values(attrs).some((v) => v !== null && v !== undefined && String(v).trim() !== '');
      if (!r.category || r.category === 'other' || !hasNonEmptyAttr) {
        flagged.push({ id: r.id, category: r.category, hasNonEmptyAttr });
      }
    }
    const cOk = allExisting.every((r) => Boolean(r.category) && Object.values(r.public_attrs || {}).some((v) => v !== null && v !== undefined && String(v).trim() !== ''));
    record(
      'c. Existing report attributes',
      cOk,
      flagged.length === 0
        ? `All ${allExisting.length} existing reports have non-null category (not "other") and non-empty public_attrs`
        : `Flagged reports: ${JSON.stringify(flagged)}`,
      cOk ? null : flagged
    );
  } catch (err) {
    record('b. List existing reports', false, err.message);
    record('c. Existing report attributes', false, err.message);
  }

  // Check d: PRIVACY for found items
  try {
    const resFinder = await fetch(`${BASE}/api/reports?type=found`, { headers: { 'x-role': 'Finder' } });
    const textFinder = await resFinder.text();
    const resOwner = await fetch(`${BASE}/api/reports?type=found`, { headers: { 'x-role': 'Owner' } });
    const textOwner = await resOwner.text();

    let singleFoundLeak = false;
    let singleFoundBody = null;
    if (foundReports.length > 0) {
      const singleRes = await fetch(`${BASE}/api/reports/${foundReports[0].id}`, { headers: { 'x-role': 'Owner' } });
      singleFoundBody = await singleRes.text();
      singleFoundLeak = singleFoundBody.includes('private_attrs');
    }

    const leaked = textFinder.includes('private_attrs') || textOwner.includes('private_attrs') || singleFoundLeak;
    record(
      'd. Privacy (found items)',
      !leaked,
      leaked
        ? 'PRIVACY VIOLATION: "private_attrs" appeared in found report response!'
        : `Verified no "private_attrs" in found list (Finder & Owner) or single found item`,
      leaked ? { textFinder, textOwner, singleFoundBody } : null
    );
  } catch (err) {
    record('d. Privacy (found items)', false, err.message);
  }

  // Check e: PRIVACY for lost items
  try {
    const resFinder = await fetch(`${BASE}/api/reports?type=lost`, { headers: { 'x-role': 'Finder' } });
    const dataFinder = await resFinder.json();
    const finderLeaked = (dataFinder.reports || []).some((r) => 'private_attrs' in r);

    const resAdmin = await fetch(`${BASE}/api/reports?type=lost`, { headers: { 'x-role': 'Admin' } });
    const dataAdmin = await resAdmin.json();
    const adminHas = (dataAdmin.reports || []).every((r) => 'private_attrs' in r);

    let ownerHas = true;
    if (lostReports.length > 0) {
      const sample = lostReports[0];
      const resOwner = await fetch(`${BASE}/api/reports?type=lost`, {
        headers: { 'x-role': 'Owner', 'x-user': sample.user_name },
      });
      const dataOwner = await resOwner.json();
      const target = (dataOwner.reports || []).find((r) => r.id === sample.id);
      ownerHas = Boolean(target && 'private_attrs' in target);
    }

    const eOk = !finderLeaked && adminHas && ownerHas;
    record(
      'e. Privacy (lost items)',
      eOk,
      `finderLeaked=${finderLeaked}, adminHas=${adminHas}, ownerHas=${ownerHas}`,
      eOk ? null : { dataFinder, dataAdmin }
    );
  } catch (err) {
    record('e. Privacy (lost items)', false, err.message);
  }

  // Check f: VALIDATION (.txt image, empty description, missing required fields)
  try {
    // f1: .txt file as image
    const f1Form = new FormData();
    f1Form.append('type', 'lost');
    f1Form.append('user_name', 'Tester');
    f1Form.append('title', '[TEST] Bad file type');
    f1Form.append('description', 'Testing invalid file upload');
    f1Form.append('image', new Blob(['hello'], { type: 'text/plain' }), 'bad.txt');
    const f1Res = await fetch(`${BASE}/api/reports`, { method: 'POST', body: f1Form });
    const f1Body = await f1Res.json().catch(() => ({}));

    // f2: empty description
    const f2Form = new FormData();
    f2Form.append('type', 'lost');
    f2Form.append('user_name', 'Tester');
    f2Form.append('title', '[TEST] Empty description');
    f2Form.append('description', '   ');
    const f2Res = await fetch(`${BASE}/api/reports`, { method: 'POST', body: f2Form });
    const f2Body = await f2Res.json().catch(() => ({}));

    // f3: missing required fields (no title)
    const f3Form = new FormData();
    f3Form.append('type', 'lost');
    f3Form.append('user_name', 'Tester');
    f3Form.append('description', 'Missing title');
    const f3Res = await fetch(`${BASE}/api/reports`, { method: 'POST', body: f3Form });
    const f3Body = await f3Res.json().catch(() => ({}));

    const f1Ok = f1Res.status >= 400 && f1Res.status < 500 && Boolean(f1Body.error);
    const f2Ok = f2Res.status >= 400 && f2Res.status < 500 && Boolean(f2Body.error);
    const f3Ok = f3Res.status >= 400 && f3Res.status < 500 && Boolean(f3Body.error);
    const fOk = f1Ok && f2Ok && f3Ok;

    record(
      'f. Validation (bad file / empty desc / missing fields)',
      fOk,
      `txt=${f1Res.status} (${f1Body.error || ''}), emptyDesc=${f2Res.status} (${f2Body.error || ''}), missingTitle=${f3Res.status} (${f3Body.error || ''})`,
      fOk ? null : { f1: { status: f1Res.status, f1Body }, f2: { status: f2Res.status, f2Body }, f3: { status: f3Res.status, f3Body } }
    );
  } catch (err) {
    record('f. Validation (bad file / empty desc / missing fields)', false, err.message);
  }

  // Check g: TEXT-ONLY found report
  let testReportId = null;
  try {
    const gForm = new FormData();
    gForm.append('type', 'found');
    gForm.append('user_name', 'Verifier');
    gForm.append('title', '[TEST] Silver keychain');
    gForm.append('description', 'Found a set of three silver house keys on a blue lanyard near the gym.');
    gForm.append('location', 'Campus Gym');
    const gRes = await fetch(`${BASE}/api/reports`, { method: 'POST', body: gForm });
    const gBody = await gRes.json().catch(() => ({}));
    testReportId = gBody?.report?.id || null;
    const gOk = gRes.status === 201 && Boolean(gBody?.report?.category);
    record(
      'g. Text-only found report',
      gOk,
      gOk ? `Created report id=${testReportId} with category="${gBody.report.category}"` : `Status ${gRes.status}`,
      gOk ? null : gBody
    );
  } catch (err) {
    record('g. Text-only found report', false, err.message);
  }

  // Check h: LOGS (at least 3 entries per existing report id)
  try {
    const logsRes = await fetch(`${BASE}/api/logs`);
    const logsData = await logsRes.json();
    const logs = Array.isArray(logsData.logs) ? logsData.logs : [];
    const allReportIds = [...lostReports, ...foundReports].map((r) => r.id);
    if (testReportId) allReportIds.push(testReportId);

    const underLogged = [];
    for (const id of allReportIds) {
      const count = logs.filter((l) => l.report_id === id).length;
      if (count < 3) {
        underLogged.push({ report_id: id, count });
      }
    }
    const hOk = logsRes.ok && underLogged.length === 0;
    record(
      'h. Agent logs completeness',
      hOk,
      hOk
        ? `All ${allReportIds.length} reports have >= 3 agent_logs entries`
        : `Reports with < 3 logs: ${JSON.stringify(underLogged)}`,
      hOk ? null : underLogged
    );
  } catch (err) {
    record('h. Agent logs completeness', false, err.message);
  }

  // Check i: Client has no GEMINI or AIza references
  try {
    const clientSrcDir = path.join(projectRoot, 'client');
    const matches = [];
    function scanDir(dir) {
      for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
        if (entry.name === 'node_modules' || entry.name === 'dist') continue;
        const full = path.join(dir, entry.name);
        if (entry.isDirectory()) {
          scanDir(full);
        } else {
          const content = fs.readFileSync(full, 'utf8');
          if (content.includes('GEMINI') || content.includes('AIza')) {
            matches.push(path.relative(projectRoot, full));
          }
        }
      }
    }
    scanDir(clientSrcDir);
    record(
      'i. No Gemini key in client',
      matches.length === 0,
      matches.length === 0 ? 'No "GEMINI" or "AIza" found in /client' : `Found in: ${matches.join(', ')}`,
      matches.length === 0 ? null : matches
    );
  } catch (err) {
    record('i. No Gemini key in client', false, err.message);
  }

  // Check j: server/.env in .gitignore
  try {
    const gitignorePath = path.join(projectRoot, '.gitignore');
    const gitignore = fs.readFileSync(gitignorePath, 'utf8');
    const lines = gitignore.split(/\r?\n/).map((l) => l.trim());
    const hasEnv = lines.includes('server/.env') || lines.includes('.env');
    record(
      'j. server/.env in .gitignore',
      hasEnv,
      hasEnv ? '.gitignore ignores server/.env and .env' : 'server/.env missing from .gitignore'
    );
  } catch (err) {
    record('j. server/.env in .gitignore', false, err.message);
  }

  // Cleanup [TEST] reports and their logs
  try {
    const db = new Database(path.join(serverRoot, 'lost_and_found.db'));
    const testRows = db.prepare("SELECT id, title FROM reports WHERE title LIKE '%[TEST]%'").all();
    if (testRows.length > 0) {
      const delLogs = db.prepare('DELETE FROM agent_logs WHERE report_id = ?');
      const delReport = db.prepare('DELETE FROM reports WHERE id = ?');
      const cleanupTx = db.transaction(() => {
        for (const row of testRows) {
          delLogs.run(row.id);
          delReport.run(row.id);
        }
      });
      cleanupTx();
      console.log(`\nCleaned up ${testRows.length} [TEST] report(s): ${testRows.map((r) => `#${r.id}`).join(', ')}`);
    } else {
      console.log('\nNo [TEST] reports to clean up.');
    }
    db.close();
  } catch (err) {
    console.error('Cleanup error:', err.message);
  }

  const failedCount = results.filter((r) => r.status === 'FAIL').length;
  console.log(`\nSummary: ${results.length - failedCount}/${results.length} checks passed.`);
  if (failedCount > 0) {
    process.exitCode = 1;
  }
}

run();
