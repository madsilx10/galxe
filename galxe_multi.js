#!/usr/bin/env node

import fetch from 'node-fetch';
import { ethers } from 'ethers';
import fs from 'fs';
import readline from 'readline';

const CONFIG = {
  GQL_ENDPOINT: 'https://graphigo.prd.galaxy.eco/query',
  CAMPAIGN_ID: 'GCLKytZQve',
  RPC_URL: 'https://bsc-dataseed.binance.org',
  PRIVATE_KEYS_FILE: './private_keys.txt',
  DELAY_MS: 1500,
};

// ─── ISI JWT DI SINI (urutan sama dengan private_keys.txt) ───────────────────
const JWTS = [
  'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJEZXZpY2VJRCI6ImdhLXVzZXItMjEyMzAwMzUwOC4xNzgzMjY1MDI4IiwiR2FseGVJRCI6IlpRZlNQQmtoY0dZckxxWkVaTG5ibjYiLCJleHAiOjE3ODM4MTIzMDM4MSwiaXQiOjE3ODMwNzgzMDM4LCJpYXQiOjE3ODMwNzgzMDM4fQ.MTc4ZGZmNzFkYzliLCJCZGRyZXNzIjoiMHhFNDc0NzJGMjczODUyMkVDMzc1N0E2RTc0NjcxYjQyNmVCY0UwIiwiUWFseGVJRCI6IlpRZlNQQmtoY0dZckxxWkVaTG5ibjYiLCJleHAiOjE3ODM4MTIzMDM4MSwidXNlcklEIjoiMjEyMzAwMzUwOCIsImlhdCI6MTc4MzA3ODMwMzh9.OUyFoppmzSpZq170BFQ',
  // 'JWT_AKUN_2',
  // 'JWT_AKUN_3',
];
// ─────────────────────────────────────────────────────────────────────────────

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function log(tag, msg) {
  console.log(`[${tag}] ${msg}`);
}

async function askQuestion(query) {
  const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
  return new Promise((resolve) => {
    rl.question(query, (answer) => { rl.close(); resolve(answer.trim()); });
  });
}

function loadAccounts() {
  let privateKeys = [];
  if (fs.existsSync(CONFIG.PRIVATE_KEYS_FILE)) {
    privateKeys = fs.readFileSync(CONFIG.PRIVATE_KEYS_FILE, 'utf-8')
      .split('\n')
      .map((l) => l.trim())
      .filter((l) => l && !l.startsWith('#'));
    log('LOAD', `${privateKeys.length} private keys loaded`);
  } else {
    log('WARN', 'private_keys.txt tidak ditemukan — TX akan manual');
  }

  return JWTS.map((jwt, i) => ({
    jwt,
    privateKey: privateKeys[i] || null,
  }));
}

async function selectAccounts(accounts) {
  console.log(`\n╔══════════════════════════════════════════╗`);
  console.log(`║      PILIH AKUN YANG MAU DIPROSES        ║`);
  console.log(`╚══════════════════════════════════════════╝`);
  console.log(`Total akun: ${accounts.length}\n`);
  console.log(`1. 1 akun (pilih mana)`);
  console.log(`2. Semua akun (${accounts.length})`);
  console.log(`3. Range (misal: 1-5)`);

  const choice = await askQuestion('\nPilih opsi (1/2/3): ');

  if (choice === '1') {
    const akun = await askQuestion(`Masukkan nomor akun (1-${accounts.length}): `);
    const idx = parseInt(akun);
    if (isNaN(idx) || idx < 1 || idx > accounts.length) {
      console.log(`❌ Tidak valid, pakai akun 1`);
      return { accounts: [accounts[0]], indices: [0] };
    }
    return { accounts: [accounts[idx - 1]], indices: [idx - 1] };
  } else if (choice === '2') {
    return { accounts, indices: accounts.map((_, i) => i) };
  } else if (choice === '3') {
    const range = await askQuestion('Masukkan range (misal: 1-5): ');
    const [start, end] = range.split('-').map(Number);
    if (isNaN(start) || isNaN(end) || start < 1 || end > accounts.length) {
      console.log(`❌ Range tidak valid`);
      return { accounts: [accounts[0]], indices: [0] };
    }
    const selected = accounts.slice(start - 1, end);
    const indices = Array.from({ length: selected.length }, (_, i) => start - 1 + i);
    return { accounts: selected, indices };
  }

  return { accounts: [accounts[0]], indices: [0] };
}

async function gql(query, variables = {}, token = null) {
  const headers = {
    'Content-Type': 'application/json',
    'Accept': 'application/json',
    'Origin': 'https://app.galxe.com',
    'Referer': 'https://app.galxe.com/',
    'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36',
  };
  if (token) headers['authorization'] = token;

  const res = await fetch(CONFIG.GQL_ENDPOINT, {
    method: 'POST',
    headers,
    body: JSON.stringify({ query, variables }),
  });

  const text = await res.text();
  let json;
  try {
    json = JSON.parse(text);
  } catch {
    throw new Error(`Non-JSON response (HTTP ${res.status}): ${text.slice(0, 200)}`);
  }

  if (json.errors) {
    throw new Error(`GQL Error: ${json.errors[0]?.message || JSON.stringify(json.errors)}`);
  }
  return json.data;
}

async function getCampaignInfo(token) {
  const data = await gql(`
    query CampaignInfo($id: ID!) {
      campaign(id: $id) {
        id name status rewardType
        taskConfig {
          rewardConfigs {
            id conditions { cred { id name credType credSource eligible } }
          }
        }
      }
    }
  `, { id: CONFIG.CAMPAIGN_ID }, token);
  return data.campaign;
}

async function syncCredentialValue(credentialId, token) {
  try {
    const data = await gql(`
      mutation SyncCredentialValue($input: SyncCredentialValueInput!) {
        syncCredentialValue(input: $input) {
          value { address allow }
          message
        }
      }
    `, { input: { credId: credentialId } }, token);
    return data.syncCredentialValue?.value?.allow || false;
  } catch { return false; }
}

async function addTypedCredentialItems(credentialId, token) {
  try {
    await gql(`
      mutation AddTypedCredentialItems($input: MutateTypedCredItemInput!) {
        typedCredentialItems(input: $input) { id }
      }
    `, {
      input: { credId: credentialId, campaignId: CONFIG.CAMPAIGN_ID, operation: 'APPEND' }
    }, token);
    return true;
  } catch { return false; }
}

async function verifyAllTasks(campaign, token, accountNum) {
  log(`GALXE[${accountNum}]`, `Verifying tasks...`);
  const rewardConfigs = campaign?.taskConfig?.rewardConfigs || [];
  let verified = 0;

  for (const rewardConfig of rewardConfigs) {
    for (const cond of (rewardConfig.conditions || [])) {
      const cred = cond.cred;
      if (!cred) continue;
      const { id: credId, name, credType, eligible } = cred;

      if (eligible) {
        log(`GALXE[${accountNum}]`, `  "${name}" → already eligible ✅`);
        continue;
      }

      log(`GALXE[${accountNum}]`, `  Verifying "${name}" (${credType})...`);
      let ok = false;
      if (['TELEGRAM', 'FORM'].includes(credType)) {
        ok = await addTypedCredentialItems(credId, token);
      } else {
        ok = await syncCredentialValue(credId, token);
      }

      if (ok) { verified++; log(`GALXE[${accountNum}]`, `    ✅`); }
      await sleep(CONFIG.DELAY_MS);
    }
  }

  log(`GALXE[${accountNum}]`, `Verified ${verified} tasks`);
  return verified > 0;
}

async function prepareParticipate(token, accountNum) {
  log(`GALXE[${accountNum}]`, `Preparing participation...`);
  try {
    const data = await gql(`
      mutation PrepareParticipate($input: PrepareParticipateInput!) {
        prepareParticipate(input: $input) {
          signature nftCoreAddress nftContractChain funcName powahId message
        }
      }
    `, { input: { campaignID: CONFIG.CAMPAIGN_ID, chain: 'BSC' } }, token);

    const result = data.prepareParticipate;
    if (!result?.signature) {
      log(`GALXE[${accountNum}]`, `❌ No signature returned`);
      return null;
    }

    log(`GALXE[${accountNum}]`, `✅ Got signature`);
    log(`GALXE[${accountNum}]`, `  Contract: ${result.nftCoreAddress}`);
    log(`GALXE[${accountNum}]`, `  Function: ${result.funcName}`);
    log(`GALXE[${accountNum}]`, `  Chain: ${result.nftContractChain}`);
    log(`GALXE[${accountNum}]`, `  PowahId: ${result.powahId}`);
    return result;
  } catch (err) {
    log(`GALXE[${accountNum}]`, `❌ ${err.message}`);
    return null;
  }
}

async function submitTx(participateData, privateKey, accountNum) {
  log(`TX[${accountNum}]`, `Submitting transaction...`);

  if (!privateKey) {
    log(`TX[${accountNum}]`, `⚠️  No private key — data untuk manual TX:`);
    log(`TX[${accountNum}]`, `  Signature: ${participateData.signature.slice(0, 50)}...`);
    log(`TX[${accountNum}]`, `  Contract: ${participateData.nftCoreAddress}`);
    log(`TX[${accountNum}]`, `  Function: ${participateData.funcName}`);
    return false;
  }

  try {
    const provider = new ethers.JsonRpcProvider(CONFIG.RPC_URL);
    const wallet = new ethers.Wallet(privateKey, provider);
    const network = await provider.getNetwork();
    log(`TX[${accountNum}]`, `  Wallet: ${wallet.address} | Chain: ${network.chainId}`);

    const CLAIM_ABI = [
      'function claim(uint256 powahId, address receiver, bytes signature) external',
      'function participate(uint256 id, address receiver, bytes calldata signature) external',
    ];

    const contract = new ethers.Contract(participateData.nftCoreAddress, CLAIM_ABI, wallet);
    const funcName = participateData.funcName || 'claim';
    const powahId = participateData.powahId ?? 0;

    if (!['claim', 'participate'].includes(funcName)) {
      log(`TX[${accountNum}]`, `❌ Unknown function: ${funcName}`);
      return false;
    }

    log(`TX[${accountNum}]`, `  Calling ${funcName}(${powahId}, ${wallet.address}, sig)...`);
    const tx = await contract[funcName](powahId, wallet.address, participateData.signature, {
      gasLimit: 500000,
    });

    log(`TX[${accountNum}]`, `✅ TX: ${tx.hash}`);
    const receipt = await tx.wait(1);
    if (receipt.status === 1) {
      log(`TX[${accountNum}]`, `✅ Confirmed! Block: ${receipt.blockNumber}`);
      return true;
    } else {
      log(`TX[${accountNum}]`, `❌ TX reverted`);
      return false;
    }
  } catch (err) {
    log(`TX[${accountNum}]`, `❌ ${err.message}`);
    return false;
  }
}

async function processAccount(accountNum, account) {
  const tag = `ACC[${accountNum}]`;
  log(tag, `Processing...`);

  const { jwt, privateKey } = account;

  let campaign;
  try {
    campaign = await getCampaignInfo(jwt);
    if (!campaign) throw new Error('Campaign not found');
    log(tag, `Campaign: ${campaign.name}`);
  } catch (err) {
    log(tag, `❌ ${err.message}`);
    return false;
  }

  await sleep(CONFIG.DELAY_MS);

  try {
    await verifyAllTasks(campaign, jwt, accountNum);
  } catch (err) {
    log(tag, `⚠️  Verify error: ${err.message}`);
  }

  await sleep(CONFIG.DELAY_MS);

  const participateData = await prepareParticipate(jwt, accountNum);
  if (!participateData) {
    log(tag, `❌ Failed to prepare participation`);
    return false;
  }

  await sleep(CONFIG.DELAY_MS);

  const txOk = await submitTx(participateData, privateKey, accountNum);
  log(tag, txOk ? `✅ Done!` : `⚠️  TX skipped/failed`);
  return true;
}

async function main() {
  console.log(`
╔══════════════════════════════════════════╗
║    Galxe Multi-Account Quest Claimer     ║
╚══════════════════════════════════════════╝`);

  if (JWTS.length === 0 || JWTS[0] === 'JWT_AKUN_1') {
    log('ERROR', 'Isi JWT di array JWTS dulu!');
    process.exit(1);
  }

  const accounts = loadAccounts();
  log('LOAD', `${accounts.length} akun siap`);

  const selection = await selectAccounts(accounts);
  console.log(`\n▶ Processing ${selection.accounts.length} akun\n`);

  let success = 0;
  for (let i = 0; i < selection.accounts.length; i++) {
    const account = selection.accounts[i];
    const accountNum = selection.indices[i] + 1;
    const ok = await processAccount(accountNum, account);
    if (ok) success++;
    if (i < selection.accounts.length - 1) {
      log('WAIT', `Cooldown 5s...`);
      await sleep(5000);
    }
  }

  console.log(`\n╔══════════════════════════════════════════╗`);
  console.log(`║  Done! ${success}/${selection.accounts.length} akun processed`.padEnd(43) + `║`);
  console.log(`╚══════════════════════════════════════════╝`);
}

main().catch(console.error);
