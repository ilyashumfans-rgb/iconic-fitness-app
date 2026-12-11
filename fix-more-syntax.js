const fs = require('fs');
const path = 'artifacts/iconic-app/app/(tabs)/more.tsx';
let content = fs.readFileSync(path, 'utf8');

content = content.replace(/,\n  , \.\.\.SOFT_SHADOW\}/g, ',\n  ...SOFT_SHADOW\n}');

fs.writeFileSync(path, content);
