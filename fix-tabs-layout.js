const fs = require('fs');
const path = 'artifacts/iconic-app/app/(tabs)/_layout.tsx';
let content = fs.readFileSync(path, 'utf8');

content = content.replace(
  /backgroundColor: colors\.background, \/\/ Match premium dark theme seamlessly/g,
  `backgroundColor: colors.card,`
);
content = content.replace(
  /borderTopColor: "transparent",/,
  `borderTopColor: colors.background === "#000000" || colors.background === "#121212" ? "transparent" : colors.border,`
);
content = content.replace(
  /borderTopWidth: 0,/,
  `borderTopWidth: colors.background === "#000000" || colors.background === "#121212" ? 0 : StyleSheet.hairlineWidth,`
);

fs.writeFileSync(path, content);
console.log('Tabs layout fixed');
