const fs = require('fs');
const path = 'artifacts/iconic-app/components/AICoachCard.tsx';
let content = fs.readFileSync(path, 'utf8');

content = content.replace(
  /color: "#FFFFFF"/g,
  `color: colors.foreground`
);
content = content.replace(
  /color: "rgba\(255,255,255,0.7\)"/g,
  `color: colors.mutedForeground`
);
content = content.replace(
  /backgroundColor: "#FFFFFF"/g,
  `backgroundColor: colors.foreground`
);
content = content.replace(
  /colors=\{\["rgba\(255,255,255,0.15\)", "rgba\(255,255,255,0\)"\]\}/g,
  `colors={[colors.background === "#000000" || colors.background === "#121212" ? "rgba(255,255,255,0.15)" : "rgba(0,0,0,0.08)", "transparent"]}`
);
content = content.replace(
  /backgroundColor: "rgba\(255,255,255,0.03\)"/g,
  `backgroundColor: colors.background === "#000000" || colors.background === "#121212" ? "rgba(255,255,255,0.03)" : "rgba(0,0,0,0.03)"`
);
content = content.replace(
  /backgroundColor: "rgba\(10,12,8,0.4\)"/g,
  `backgroundColor: colors.background === "#000000" || colors.background === "#121212" ? "rgba(10,12,8,0.4)" : "rgba(255,255,255,0.4)"`
);

fs.writeFileSync(path, content);
console.log('AI coach pass 2 fixed');
