const fs = require('fs');
const content = fs.readFileSync('artifacts/iconic-app/constants/colors.ts', 'utf8');
console.log(content);
