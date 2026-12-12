const { issueNewPairingCode } = require('./config');

const info = issueNewPairingCode();
console.log(`One-Time Pairing Code : ${info.pairingCode}`);
console.log(`Device Name           : ${info.deviceName}`);
console.log(`Expires At            : ${new Date(info.expiresAt).toLocaleTimeString()}`);
