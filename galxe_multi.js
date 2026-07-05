#!/usr/bin/env node

/**
 * Galxe Multi-Account Quest Claimer
 * ==================================
 * 
 * Fitur:
 * - Verify semua task (Twitter, Telegram, visit link, dll)
 * - Claim reward dengan tx signing
 * - Multi-account dengan opsi (1 akun / semua / range)
 * - Auto join Telegram sebelum claim
 * 
 * Setup:
 * npm install ethers node-fetch readline
 * 
 * Format accounts.txt:
 * auth_token
 * ct0
 * 
 * auth_token
 * ct0
 * (dst...)
 * 
 * Run:
 * node galxe_multi.js
 */

import fetch from 'node-fetch';
import { ethers } from 'ethers';
import fs from 'fs';
import readline from 'readline';

const CONFIG = {
  GQL_ENDPOINT: 'https://graphigo.prd.galaxy.eco/query',
  CAMPAIGN_ID: 'GCLKytZQve',
  CAMPAIGN_URL: 'https://app.galxe.com/quest/nBSzEFRUtQkvSDecTmV8ss/GCLKytZQve',
  TELE_GROUP: 'https://t.me/StarPhoneCC',
  TELE_GROUP_ID: '@StarPhoneCC',
  RPC_URL: 'https://bsc-dataseed.binance.org',  // RPC untuk TX signing
  ACCOUNTS_FILE: './accounts.txt',
  PRIVATE_KEYS_FILE: './private_keys.txt',
  DELAY_MS: 1500,
};

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// ─── UTILS ────────────────────────────────────────────────────────────────────
function log(tag, msg) {
  console.log(`[${tag}] ${msg}`);
}

async function askQuestion(query) {
  const rl = readline.createInterface({
    input: process.stdin,
    output: process.stdout,
  });

  return new Promise((resolve) => {
    rl.question(query, (answer) => {
      rl.close();
      resolve(answer.trim());
    });
  });
}

function parseAccounts(filePath) {
  const content = fs.readFileSync(filePath, 'utf-8');
  const lines = content.split('\n').filter((l) => l.trim() && !l.trim().startsWith('#'));
  
  const accounts = [];
  for (let i = 0; i < lines.length; i += 2) {
    if (i + 1 < lines.length) {
      accounts.push({
        auth_token: lines[i].trim(),
        ct0: lines[i + 1].trim(),
      });
    }
  }
  return accounts;
}

function parsePrivateKeys(filePath) {
  if (!fs.existsSync(filePath)) {
    return [];
  }
  
  const content = fs.readFileSync(filePath, 'utf-8');
  const lines = content.split('\n')
    .map((l) => l.trim())
    .filter((l) => l && !l.startsWith('#'));
  
  return lines;
}

async function selectAccounts(accounts) {
  console.log(`\n╔════════════════════════════════════════════════════════════╗`);
  console.log(`║            PILIH AKUN YANG MAU DIPROSES                   ║`);
  console.log(`╚════════════════════════════════════════════════════════════╝`);
  console.log(`Total akun di file: ${accounts.length}\n`);
  console.log(`1. 1 akun (pilih mana)`);
  console.log(`2. Semua akun (${accounts.length})`);
  console.log(`3. Range (misal: 1-5 atau 2-4)`);
  
  const choice = await askQuestion('\nPilih opsi (1/2/3): ');

  if (choice === '1') {
    const akun = await askQuestion(`Masukkan nomor akun (1-${accounts.length}): `);
    const idx = parseInt(akun);
    if (isNaN(idx) || idx < 1 || idx > accounts.length) {
      console.log(`❌ Nomor tidak valid. Gunakan 1-${accounts.length}`);
      return [accounts[0]];
    }
    console.log(`✓ Pilihan: Akun ${idx}\n`);
    return [accounts[idx - 1]];
  } else if (choice === '2') {
    console.log(`✓ Pilihan: Semua ${accounts.length} akun\n`);
    return accounts;
  } else if (choice === '3') {
    const range = await askQuestion('Masukkan range (misal: 1-5 atau 2-4): ');
    const [start, end] = range.split('-').map(Number);
    if (isNaN(start) || isNaN(end) || start < 1 || end > accounts.length) {
      console.log(`❌ Range tidak valid. Gunakan 1-${accounts.length}`);
      return [accounts[0]];
    }
    console.log(`✓ Pilihan: Akun ${start}-${end}\n`);
    return accounts.slice(start - 1, end);
  }
  
  console.log(`❌ Opsi tidak dikenal, pakai akun 1`);
  return [accounts[0]];
}
// ──────────────────────────────────────────────────────────────────────────────

// ─── GRAPHQL ──────────────────────────────────────────────────────────────────
async function gql(query, variables = {}, token = null) {
  const headers = { 'Content-Type': 'application/json' };
  if (token) headers['authorization'] = token;

  const res = await fetch(CONFIG.GQL_ENDPOINT, {
    method: 'POST',
    headers,
    body: JSON.stringify({ query, variables }),
  });

  const json = await res.json();
  if (json.errors) throw new Error(`GQL: ${JSON.stringify(json.errors)}`);
  return json.data;
}
// ──────────────────────────────────────────────────────────────────────────────

// ─── TELEGRAM ─────────────────────────────────────────────────────────────────
/**
 * Join Telegram group via API (no Pyrogram needed)
 * 
 * NOTE: Untuk join group perlu:
 * - Telegram session/authorization (manual login di Telegram dulu)
 * - Atau skip Telegram dan manual join di app
 * 
 * Opsi: Comment out function ini kalau Telegram skip
 */
async function joinTelegramGroup(accountIdx) {
  log(`TELE[${accountIdx}]`, `⚠️  Telegram join requires manual setup`);
  log(`TELE[${accountIdx}]`, `  Instructions:`);
  log(`TELE[${accountIdx}]`, `  1. Open Telegram app`);
  log(`TELE[${accountIdx}]`, `  2. Join: ${CONFIG.TELE_GROUP}`);
  log(`TELE[${accountIdx}]`, `  3. Or use Pyrogram (see README)`);
  log(`TELE[${accountIdx}]`, `  Skipping Telegram for now...`);
  
  return true; // Skip tapi jangan error
}
// ──────────────────────────────────────────────────────────────────────────────

// ─── GALXE: CAMPAIGN ──────────────────────────────────────────────────────────
async function getCampaignInfo(token) {
  const data = await gql(`
    query QuestClaimSection($id: ID!, $address: String!, $isParent: Boolean = false) {
      campaign(id: $id) {
        id name status rewardType
        taskConfig {
          rewardConfigs {
            id conditions { cred { id name credType credSource eligible } }
          }
        }
        credentialGroups { credentials { id name credType eligible } }
      }
    }
  `, { id: CONFIG.CAMPAIGN_ID, address: '', isParent: false }, token);

  return data.campaign;
}
// ──────────────────────────────────────────────────────────────────────────────

// ─── GALXE: VERIFY TASK ───────────────────────────────────────────────────────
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
  } catch (err) {
    return false;
  }
}

async function addTypedCredentialItems(credentialId, token) {
  try {
    const data = await gql(`
      mutation AddTypedCredentialItems($input: MutateTypedCredItemInput!) {
        typedCredentialItems(input: $input) { id }
      }
    `, {
      input: {
        credId: credentialId,
        campaignId: CONFIG.CAMPAIGN_ID,
        operation: 'APPEND',
      }
    }, token);

    return true;
  } catch (err) {
    return false;
  }
}

async function verifyAllTasks(campaign, token, accountIdx) {
  log(`GALXE[${accountIdx}]`, `Verifying tasks...`);
  
  const rewardConfigs = campaign?.taskConfig?.rewardConfigs || [];
  let verified = 0;

  for (const rewardConfig of rewardConfigs) {
    const conditions = rewardConfig.conditions || [];
    for (const cond of conditions) {
      const cred = cond.cred;
      if (!cred) continue;

      const { id: credId, name, credType, eligible } = cred;
      if (eligible) {
        log(`GALXE[${accountIdx}]`, `  "${name}" → already eligible ✅`);
        continue;
      }

      log(`GALXE[${accountIdx}]`, `  Verifying "${name}" (${credType})...`);

      let ok = false;
      if (['TELEGRAM', 'FORM'].includes(credType)) {
        ok = await addTypedCredentialItems(credId, token);
      } else {
        ok = await syncCredentialValue(credId, token);
      }

      if (ok) {
        verified++;
        log(`GALXE[${accountIdx}]`, `    ✅`);
      }

      await sleep(CONFIG.DELAY_MS);
    }
  }

  log(`GALXE[${accountIdx}]`, `Verified ${verified} tasks`);
  return verified > 0;
}
// ──────────────────────────────────────────────────────────────────────────────

// ─── GALXE: CLAIM ────────────────────────────────────────────────────────────
async function prepareParticipate(token, accountIdx) {
  log(`GALXE[${accountIdx}]`, `Preparing participation...`);
  
  try {
    const data = await gql(`
      mutation PrepareParticipate($input: PrepareParticipateInput!) {
        prepareParticipate(input: $input) {
          signature
          nftCoreAddress
          nftContractChain
          funcName
          message
        }
      }
    `, { input: { campaignID: CONFIG.CAMPAIGN_ID } }, token);

    const result = data.prepareParticipate;
    if (!result?.signature) {
      log(`GALXE[${accountIdx}]`, `❌ No signature returned`);
      return null;
    }

    log(`GALXE[${accountIdx}]`, `✅ Got signature`);
    log(`GALXE[${accountIdx}]`, `  Contract: ${result.nftCoreAddress}`);
    log(`GALXE[${accountIdx}]`, `  Function: ${result.funcName}`);
    log(`GALXE[${accountIdx}]`, `  Chain: ${result.nftContractChain}`);

    return result;
  } catch (err) {
    log(`GALXE[${accountIdx}]`, `❌ ${err.message}`);
    return null;
  }
}
// ──────────────────────────────────────────────────────────────────────────────

// ─── TX SIGN ──────────────────────────────────────────────────────────────────
async function submitTx(participateData, privateKey, accountIdx) {
  log(`TX[${accountIdx}]`, `Submitting transaction...`);

  // Check if private key available
  if (!privateKey) {
    log(`TX[${accountIdx}]`, `⚠️  Manual TX required (no private key)`);
    log(`TX[${accountIdx}]`, `  Signature: ${participateData.signature.slice(0, 50)}...`);
    log(`TX[${accountIdx}]`, `  Contract: ${participateData.nftCoreAddress}`);
    log(`TX[${accountIdx}]`, `  Function: ${participateData.funcName}`);
    log(`TX[${accountIdx}]`, `  Chain: ${participateData.nftContractChain}`);
    return false;
  }

  try {
    const provider = new ethers.JsonRpcProvider(CONFIG.RPC_URL);
    const wallet = new ethers.Wallet(privateKey, provider);
    
    log(`TX[${accountIdx}]`, `  Wallet: ${wallet.address}`);
    log(`TX[${accountIdx}]`, `  Contract: ${participateData.nftCoreAddress}`);
    log(`TX[${accountIdx}]`, `  Function: ${participateData.funcName}`);

    // Verify network match
    const network = await provider.getNetwork();
    log(`TX[${accountIdx}]`, `  Chain ID: ${network.chainId}`);

    // Basic ABI untuk Galxe claim
    const CLAIM_ABI = [
      'function claim(uint256 powahId, address receiver, bytes signature) external',
      'function claimBatch(uint256[] powahIds, address receiver, bytes signature) external',
      'function participate(uint256 id, address receiver, bytes calldata signature) external',
    ];

    const contract = new ethers.Contract(
      participateData.nftCoreAddress,
      CLAIM_ABI,
      wallet
    );

    // Try different function names
    let tx;
    const funcName = participateData.funcName || 'claim';

    log(`TX[${accountIdx}]`, `  Attempting: ${funcName}...`);

    if (funcName === 'claim' || funcName === 'participate') {
      // Most common pattern
      tx = await contract[funcName](0, wallet.address, participateData.signature, {
        gasLimit: 500000,
      });
    } else {
      log(`TX[${accountIdx}]`, `❌ Unknown function: ${funcName}`);
      log(`TX[${accountIdx}]`, `⚠️  Need manual TX submission`);
      return false;
    }

    log(`TX[${accountIdx}]`, `✅ TX submitted: ${tx.hash}`);
    log(`TX[${accountIdx}]`, `  Waiting for confirmation...`);

    const receipt = await tx.wait(1);
    if (receipt.status === 1) {
      log(`TX[${accountIdx}]`, `✅ Confirmed! Block: ${receipt.blockNumber}`);
      return true;
    } else {
      log(`TX[${accountIdx}]`, `❌ TX failed`);
      return false;
    }
  } catch (err) {
    log(`TX[${accountIdx}]`, `❌ Error: ${err.message}`);
    return false;
  }
}
// ──────────────────────────────────────────────────────────────────────────────

// ─── MAIN: PER AKUN ───────────────────────────────────────────────────────────
async function processAccount(accountNum, account, privateKey) {
  const tag = `ACC[${accountNum}]`;
  log(tag, `Processing account...`);

  const token = account.auth_token;
  const ct0 = account.ct0;

  // 1. Join Telegram
  await joinTelegramGroup(accountIdx, ct0);
  await sleep(CONFIG.DELAY_MS);

  // 2. Campaign info
  let campaign;
  try {
    campaign = await getCampaignInfo(token);
    if (!campaign) throw new Error('Campaign not found');
    log(tag, `Campaign: ${campaign.name}`);
  } catch (err) {
    log(tag, `❌ ${err.message}`);
    return false;
  }

  await sleep(CONFIG.DELAY_MS);

  // 3. Verify tasks
  try {
    await verifyAllTasks(campaign, token, accountNum);
  } catch (err) {
    log(tag, `⚠️  Verify error: ${err.message}`);
  }

  await sleep(CONFIG.DELAY_MS);

  // 4. Prepare participate
  const participateData = await prepareParticipate(token, accountNum);
  if (!participateData) {
    log(tag, `❌ Failed to prepare participation`);
    return false;
  }

  await sleep(CONFIG.DELAY_MS);

  // 5. Submit TX
  const txOk = await submitTx(participateData, privateKey, accountNum);
  if (txOk) {
    log(tag, `✅ Account done!`);
  } else {
    log(tag, `⚠️  TX submission skipped or failed`);
  }

  return true;
}
// ──────────────────────────────────────────────────────────────────────────────

// ─── MAIN ─────────────────────────────────────────────────────────────────────
async function main() {
  console.log(`
╔════════════════════════════════════════════════════════════╗
║         Galxe Multi-Account Quest Claimer v2               ║
║                                                            ║
║  Campaign: ${CONFIG.CAMPAIGN_URL.substring(0, 50)}... ║
╚════════════════════════════════════════════════════════════╝
  `);

  // Load accounts
  if (!fs.existsSync(CONFIG.ACCOUNTS_FILE)) {
    log('ERROR', `${CONFIG.ACCOUNTS_FILE} not found!`);
    log('ERROR', 'Create file with format:');
    log('ERROR', '  auth_token');
    log('ERROR', '  ct0');
    log('ERROR', '  (repeat...)');
    process.exit(1);
  }

  let accounts;
  try {
    accounts = parseAccounts(CONFIG.ACCOUNTS_FILE);
    log('LOAD', `Loaded ${accounts.length} accounts`);
  } catch (err) {
    log('ERROR', `Failed to parse accounts: ${err.message}`);
    process.exit(1);
  }

  if (accounts.length === 0) {
    log('ERROR', 'No accounts found');
    process.exit(1);
  }

  // Load private keys (opsional)
  let privateKeys = [];
  try {
    privateKeys = parsePrivateKeys(CONFIG.PRIVATE_KEYS_FILE);
    if (privateKeys.length > 0) {
      log('LOAD', `Loaded ${privateKeys.length} private keys`);
    } else {
      log('LOAD', `No private keys found (will use manual TX)`);
    }
  } catch (err) {
    log('WARN', `Failed to parse private keys: ${err.message}`);
  }

  // Select accounts
  const selectedAccounts = await selectAccounts(accounts);
  console.log(`\n▶ Processing ${selectedAccounts.length} account(s)\n`);

  // Process each account
  let success = 0;
  for (let i = 0; i < selectedAccounts.length; i++) {
    const account = selectedAccounts[i];
    // Find original index di accounts array
    const originalIdx = accounts.indexOf(account);
    const privateKey = privateKeys[originalIdx] || null;
    const accountNum = i + 1; // Display 1-based
    
    const ok = await processAccount(accountNum, account, privateKey);
    if (ok) success++;
    
    if (i < selectedAccounts.length - 1) {
      log('WAIT', `Cooldown 5s...`);
      await sleep(5000);
    }
  }

  console.log(`\n╔════════════════════════════════════════════════════════════╗`);
  console.log(`║  Done! ${success}/${selectedAccounts.length} accounts processed        ║`);
  console.log(`╚════════════════════════════════════════════════════════════╝`);
}

main().catch(console.error);
