const fs = require('fs');
const key = fs.readFileSync('./module-60-40720-firebase-secret.json', 'utf8')
const base64 = Buffer.from(key).toString('base64')
console.log(base64)