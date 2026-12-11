const fs = require('fs');
const path = 'artifacts/iconic-app/app/(tabs)/more.tsx';
let content = fs.readFileSync(path, 'utf8');

content = content.replace(
  /\{isGuest \? "Guest" : member\?\.first_name \|\| "Member"\}/g,
  `{profileName}`
);

fs.writeFileSync(path, content);
