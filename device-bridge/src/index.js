const readline = require('readline');
const { DEFAULT_PORT, BIND_HOST, readConfig, issueNewPairingCode } = require('./config');
const { startBridgeServer } = require('./server');

function printBanner(port, cfg, pairingInfo = null) {
  console.log('\n==============================================================');
  console.log('  RULAX DEVICE BRIDGE  |  Local Windows Companion v1.0.0');
  console.log('==============================================================');
  console.log(`  Device Name : ${cfg.deviceName}`);
  console.log(`  Device ID   : ${cfg.deviceId}`);
  console.log(`  Bind Addr   : http://${BIND_HOST}:${port} (Loopback Only)`);
  console.log(`  Status      : ${cfg.pairing?.tokenHash ? 'PAIRED & READY' : 'WAITING FOR PAIRING'}`);
  if (pairingInfo) {
    console.log('--------------------------------------------------------------');
    console.log(`  ONE-TIME PAIRING CODE : ${pairingInfo.pairingCode}`);
    console.log(`  Expires At            : ${new Date(pairingInfo.expiresAt).toLocaleTimeString()}`);
    console.log('  Enter this code in Rulax AI -> Device Bridge -> Pair Device.');
  }
  console.log('--------------------------------------------------------------');
  console.log('  Commands: [R] New Pairing Code  |  [S] Status  |  [Q] Quit');
  console.log('==============================================================\n');
}

async function main() {
  const port = Number(process.env.RULAX_BRIDGE_PORT) || DEFAULT_PORT;
  let cfg = readConfig();
  let pairingInfo = null;
  if (!cfg.pairing?.tokenHash) {
    pairingInfo = issueNewPairingCode();
    cfg = readConfig();
  }

  await startBridgeServer({
    port,
    onPairingChanged: (paired, updatedCfg) => {
      console.log(
        paired
          ? `\n[Bridge] Paired securely with Rulax user (${updatedCfg.pairing?.userId || 'local'}) at ${new Date().toLocaleTimeString()}.`
          : '\n[Bridge] Device was unpaired. Press [R] to generate a new pairing code.'
      );
    }
  });

  printBanner(port, cfg, pairingInfo);

  if (process.stdin.isTTY) {
    const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
    rl.on('line', (line) => {
      const cmd = String(line || '').trim().toLowerCase();
      if (cmd === 'r') {
        const nextCode = issueNewPairingCode();
        console.log(`\n[Bridge] New One-Time Pairing Code: ${nextCode.pairingCode} (expires ${new Date(nextCode.expiresAt).toLocaleTimeString()})`);
      } else if (cmd === 's') {
        const latest = readConfig();
        console.log(`\n[Bridge] Status: ${latest.pairing?.tokenHash ? 'PAIRED' : 'UNPAIRED'} | Last seen: ${latest.pairing?.lastSeenAt || 'N/A'} | Authorized folders: ${(latest.authorizedFolders || []).length}`);
      } else if (cmd === 'q') {
        console.log('[Bridge] Shutting down Rulax Device Bridge...');
        rl.close();
        process.exit(0);
      }
    });
  }
}

main().catch((err) => {
  console.error('[Bridge] Failed to start:', err.message);
  process.exit(1);
});
