// Usage: curl ... | node scripts/json.js riders.0.token
let input = '';
for await (const chunk of process.stdin) input += chunk;
let value = JSON.parse(input);
for (const key of (process.argv[2] ?? '').split('.').filter(Boolean)) {
 value = value?.[key];
}
console.log(typeof value === 'object' ? JSON.stringify(value) : value);
