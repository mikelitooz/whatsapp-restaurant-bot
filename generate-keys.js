const crypto = require('crypto');
const fs = require('fs');
const path = require('path');

const { privateKey, publicKey } = crypto.generateKeyPairSync('rsa', {
    modulusLength: 2048,
    publicKeyEncoding: {
        type: 'spki',
        format: 'pem'
    },
    privateKeyEncoding: {
        type: 'pkcs8',
        format: 'pem'
    }
});

const privateKeyPath = path.join(__dirname, 'client.pem');
const publicKeyPath = path.join(__dirname, 'client.pub');

fs.writeFileSync(privateKeyPath, privateKey);
fs.writeFileSync(publicKeyPath, publicKey);

console.log('✅ Keypair generated successfully!');
console.log(`Private Key saved to: ${privateKeyPath}`);
console.log(`Public Key saved to:  ${publicKeyPath}`);
console.log('\n--- PUBLIC KEY (Upload this to Glovo) ---');
console.log(publicKey);
