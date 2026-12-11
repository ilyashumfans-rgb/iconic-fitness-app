const fs = require('fs');
const path = 'artifacts/iconic-app/app/(tabs)/index.tsx';
let content = fs.readFileSync(path, 'utf8');

// The noPlanCard has hardcoded backgrounds, let's fix them
content = content.replace(
  /styles\.noPlanCard,/,
  `styles.noPlanCard, { borderColor: PREMIUM.hairline, backgroundColor: PREMIUM.bgBottom },`
);

content = content.replace(
  /style=\{styles\.noPlanHairline\}/,
  `style={[styles.noPlanHairline, { backgroundColor: PREMIUM.hairline }]}`
);

// MembershipStatusCard
content = content.replace(
  /style=\{styles\.premiumCard\}/,
  `style={[styles.premiumCard, { borderColor: PREMIUM.hairline }]}`
);

content = content.replace(
  /style=\{styles\.premiumDivider\}/,
  `style={[styles.premiumDivider, { backgroundColor: PREMIUM.hairline }]}`
);

// We need to fix the colors array in NoMembershipCard / MembershipStatusCard for the sweeping sheen
content = content.replace(
  /colors=\{\["transparent", PREMIUM.gold \+ "2E", "transparent"\]\}/g,
  `colors={["transparent", PREMIUM.gold + (colors.background === "#000000" || colors.background === "#121212" ? "2E" : "15"), "transparent"]}`
);
content = content.replace(
  /colors=\{\["transparent", PREMIUM.gold \+ "14"\]\}/g,
  `colors={["transparent", PREMIUM.gold + (colors.background === "#000000" || colors.background === "#121212" ? "14" : "0A")]}`
);

// In NoMembershipCard
content = content.replace(
  /backgroundColor: "rgba\(255,255,255,0.06\)"/,
  `backgroundColor: PREMIUM.hairline`
);

// In MembershipStatusCard
content = content.replace(
  /backgroundColor: "rgba\(255,255,255,0.08\)"/,
  `backgroundColor: PREMIUM.hairline`
);

fs.writeFileSync(path, content);
console.log('Index premium styles fixed');
