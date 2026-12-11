const fs = require('fs');
const path = 'artifacts/iconic-app/app/(tabs)/index.tsx';
let content = fs.readFileSync(path, 'utf8');

// The JoinMembershipBar uses hardcoded colors
content = content.replace(
  /<AppText weight="700" size=\{14\} color="#0A0C08">/g,
  `<AppText weight="700" size={14} color={colors.foreground}>`
);
content = content.replace(
  /<AppText size=\{11\} color="rgba\(10,12,8,0.7\)">/g,
  `<AppText size={11} color={colors.mutedForeground}>`
);
content = content.replace(
  /<Feather name="arrow-right" size=\{18\} color="#0A0C08" \/>/g,
  `<Feather name="arrow-right" size={18} color={colors.foreground} />`
);
content = content.replace(
  /<Feather name="credit-card" size=\{15\} color="#0A0C08" \/>/g,
  `<Feather name="credit-card" size={15} color={PREMIUM.text} />`
);
content = content.replace(
  /<Feather name="arrow-right" size=\{15\} color="#0A0C08" \/>/g,
  `<Feather name="arrow-right" size={15} color={PREMIUM.text} />`
);

fs.writeFileSync(path, content);
console.log('JoinMembershipBar fixed');
