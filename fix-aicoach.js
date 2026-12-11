const fs = require('fs');
const path = 'artifacts/iconic-app/components/AICoachCard.tsx';
let content = fs.readFileSync(path, 'utf8');

// Replace static CARD_SHADOW with a dynamic one based on colors, or just a generic one
// Wait, we can just use the colors inside the component.

content = content.replace(
  /embedded\n\s*\? \{ borderRadius: 30, backgroundColor: "#0A0C08" \}\n\s*: \{ marginTop: 20, marginBottom: 4, borderRadius: 30, backgroundColor: "#0A0C08" \}/,
  `embedded
            ? { borderRadius: 30, backgroundColor: colors.card }
            : { marginTop: 20, marginBottom: 4, borderRadius: 30, backgroundColor: colors.card }`
);

content = content.replace(
  /tint="dark"/g,
  `tint={colors.background === "#000000" || colors.background === "#121212" ? "dark" : "light"}`
);

// AppText colors
content = content.replace(
  /<AppText weight="700" size=\{18\} color="#FFFFFF">/,
  `<AppText weight="700" size={18} color={colors.foreground}>`
);
content = content.replace(
  /<AppText size=\{13\} color="rgba\(255,255,255,0.7\)"/,
  `<AppText size={13} color={colors.mutedForeground}`
);
content = content.replace(
  /<Feather name="arrow-right" size=\{16\} color="#FFFFFF" \/>/,
  `<Feather name="arrow-right" size={16} color={colors.foreground} />`
);
content = content.replace(
  /backgroundColor: "rgba\(255,255,255,0.06\)"/,
  `backgroundColor: colors.muted`
);

// We need to inject `colors` into FloatIcon since it now uses it for tint?
// FloatIcon takes tint as a prop. 

fs.writeFileSync(path, content);
console.log('AI coach fixed');
