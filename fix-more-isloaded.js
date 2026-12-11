const fs = require('fs');
const path = 'artifacts/iconic-app/app/(tabs)/more.tsx';
let content = fs.readFileSync(path, 'utf8');

content = content.replace(
  /const \{ isSignedIn \} = useAuth\(\);/,
  `const { isLoaded, isSignedIn } = useAuth();`
);

// I also need to fix `PREMIUM.gold` since PREMIUM is not imported.
// In colors.ts, primary is the logo green. We can just use `colors.primary`.
content = content.replace(/PREMIUM\.gold/g, `colors.primary`);

// I also need to make sure SOFT_SHADOW works for the pressables.
// We have SOFT_SHADOW defined at the bottom. But maybe it's not defined? Let's check.

fs.writeFileSync(path, content);
